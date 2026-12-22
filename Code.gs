const INVENTORY_SHEET_NAME = 'Room Inventory';
const INVENTORY_LIST_SHEET_NAME = 'Inventory List';
const ROOM_LIST_SHEET_NAME = 'Room List';
const PHOTO_FOLDER_NAME = 'Hotel Room Asset Photos';
const MAX_ASSETS = 1000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 400 * 1024 * 1024;
const INVENTORY_HEADERS = [
  'Submitted at', 'Room number', 'Room type', 'Asset name', 'Quantity', 'Description',
  'Picture URL', 'QR Code ID', 'QR Code URL'
];
const CATALOG_CACHE_SECONDS = 300;
const QR_VERSION = 6;
const QR_SIZE = QR_VERSION * 4 + 17;
const QR_DATA_CODEWORDS = 108;
const QR_BLOCK_COUNT = 4;
const QR_BLOCK_DATA_CODEWORDS = 27;
const QR_EC_CODEWORDS_PER_BLOCK = 16;

function doGet(e) {
  const page = e && e.parameter && e.parameter.page === 'single'
    ? 'single'
    : 'Index';
  const template = HtmlService.createTemplateFromFile(page);
  template.appUrl = ScriptApp.getService().getUrl();
  return template.evaluate()
    .setTitle(page === 'single' ? 'Single Photo Inventory' : 'Hotel Room Inventory')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function setup() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Open this script from the Google Sheet using Extensions → Apps Script, then run setup again.');
  }
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', spreadsheet.getId());
  CacheService.getScriptCache().removeAll([
    'inventoryChecklistV1',
    'roomListV1'
  ]);
  const sheet = spreadsheet.getSheetByName(INVENTORY_SHEET_NAME)
    || spreadsheet.insertSheet(INVENTORY_SHEET_NAME);
  ensureInventoryHeaders(sheet);
  formatSubmissionTimestamps(sheet);
  getPhotoFolder();
}

function submitInventory(payload) {
  return submitInventoryPayload_(payload, MAX_IMAGE_BYTES);
}

function submitSingleInventory(payload) {
  if (!payload || !Array.isArray(payload.assets) || payload.assets.length !== 1) {
    throw new Error('The single-photo form must submit exactly one asset at a time.');
  }
  return submitInventoryPayload_(payload, MAX_SINGLE_IMAGE_BYTES);
}

function submitInventoryPayload_(payload, maxImageBytes) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('The inventory form data is missing.');
  }

  const roomNumber = cleanText(payload.roomNumber, 40, 'Room number');
  const submittedRoomType = cleanText(payload.roomType, 80, 'Room type');
  const roomType = getRoomTypeForNumber(roomNumber);
  if (roomType.toLowerCase() !== submittedRoomType.toLowerCase()) {
    throw new Error('The room type has changed in the Room List sheet. Reload the form and try again.');
  }
  const assets = payload.assets;

  if (!Array.isArray(assets) || assets.length < 1 || assets.length > MAX_ASSETS) {
    throw new Error('Add between 1 and ' + MAX_ASSETS + ' asset entries.');
  }

  const completedAssets = assets.filter(function(asset) {
    return asset && (String(asset.name || '').trim() || String(asset.dataUrl || '').trim());
  });

  if (completedAssets.length === 0) {
    throw new Error('Enter at least one asset name and upload its picture.');
  }

  let totalImageBytes = 0;
  const decodedAssets = completedAssets.map(function(asset) {
    const name = cleanText(asset.name, 120, 'Asset name');
    const description = cleanOptionalText(asset.description, 500, 'Description');
    const quantity = asset.quantity == null || String(asset.quantity).trim() === ''
      ? 1
      : Number(asset.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new Error('Each submitted item quantity must be a whole number from 1 to 999.');
    }
    const image = decodeImage(asset.dataUrl);
    totalImageBytes += image.bytes.length;

    if (image.bytes.length > maxImageBytes) {
      throw new Error(
        'Each picture must be ' + (maxImageBytes / (1024 * 1024)) + ' MB or smaller.'
      );
    }
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new Error('The pictures in one submission must total 120 MB or less.');
    }

    return { name: name, description: description, quantity: quantity, image: image };
  });

  const spreadsheet = getInventorySpreadsheet();
  const folder = getRoomPhotoFolder(roomNumber);
  const qrFolder = getRoomQrFolder(roomNumber);
  const barcodeSequences = reserveBarcodeSequences(decodedAssets.length);
  const rows = decodedAssets.map(function(asset, index) {
    const safeRoom = roomNumber.replace(/[^\w-]/g, '_');
    const safeName = asset.name.replace(/[^\w-]/g, '_').substring(0, 60);
    const barcodeId = createBarcodeId(roomNumber, asset.name, barcodeSequences[index]);
    const blob = Utilities.newBlob(
      asset.image.bytes,
      asset.image.mimeType,
      safeRoom + '-' + safeName + '-' + new Date().getTime() + '.' + asset.image.extension
    );
    const photoFile = folder.createFile(blob);
    const qrCodeFile = qrFolder.createFile(Utilities.newBlob(
      createQrCodeSvg(barcodeId),
      'image/svg+xml',
      barcodeId + '-qr.svg'
    ));

    return [
      new Date(), roomNumber, roomType, asset.name, asset.quantity, asset.description,
      photoFile.getUrl(), barcodeId, qrCodeFile.getUrl()
    ];
  });

  const sheet = spreadsheet.getSheetByName(INVENTORY_SHEET_NAME)
    || spreadsheet.insertSheet(INVENTORY_SHEET_NAME);
  ensureInventoryHeaders(sheet);
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  formatSubmissionTimestamps(sheet);

  return { saved: rows.length };
}

function getInventoryChecklist() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('inventoryChecklistV1');
  if (cached) {
    const parsed = JSON.parse(cached);
    if (parsed && Array.isArray(parsed.roomTypes) && Array.isArray(parsed.sections)) {
      return parsed;
    }
  }

  const sheet = getInventorySpreadsheet().getSheetByName(INVENTORY_LIST_SHEET_NAME);
  if (!sheet) {
    throw new Error(
      'The required "' + INVENTORY_LIST_SHEET_NAME + '" sheet was not found in the connected spreadsheet.'
    );
  }

  const rows = sheet.getDataRange().getDisplayValues();
  function normalizeHeader(value) {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ');
  }

  let headerRowIndex = -1;
  let numberColumn = -1;
  let itemColumn = -1;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const numberIndex = row.findIndex(function(value) {
      return ['NO', 'NO ', 'S NO', 'SR NO'].indexOf(normalizeHeader(value)) >= 0;
    });
    const descriptionIndex = row.findIndex(function(value) {
      const header = normalizeHeader(value);
      return header.indexOf('ITEM DESCRIP') === 0 || header.indexOf('ITEM DISCRIP') === 0;
    });
    if (numberIndex >= 0 && descriptionIndex >= 0) {
      headerRowIndex = rowIndex;
      numberColumn = numberIndex;
      itemColumn = descriptionIndex;
      break;
    }
  }
  if (headerRowIndex < 0) {
    throw new Error(
      'The "' + INVENTORY_LIST_SHEET_NAME
        + '" sheet must have a NO column and an ITEM DESCRIPTION column.'
    );
  }

  let roomHeaderRowIndex = -1;
  let roomColumns = [];
  const lastHeaderCandidate = Math.min(rows.length, headerRowIndex + 6);
  for (let rowIndex = headerRowIndex + 1; rowIndex < lastHeaderCandidate; rowIndex += 1) {
    const columns = [];
    for (let column = itemColumn + 1; column < rows[rowIndex].length; column += 1) {
      const label = String(rows[rowIndex][column] || '').trim();
      if (!label || normalizeHeader(label) === 'QTY' || !isNaN(Number(label))) continue;
      columns.push({ index: column, label: label });
    }
    if (columns.length >= 2) {
      roomHeaderRowIndex = rowIndex;
      roomColumns = columns;
      break;
    }
  }
  if (roomHeaderRowIndex < 0) {
    throw new Error(
      'Could not find room-type quantity headings below the item-description header in "'
        + INVENTORY_LIST_SHEET_NAME + '".'
    );
  }

  const roomTypes = roomColumns.map(function(column) {
    return column.label.toLowerCase().replace(/\b[a-z]/g, function(letter) {
      return letter.toUpperCase();
    });
  });
  const sections = [];
  let currentSection = 'ROOM ITEMS';
  let nextId = 1;
  for (let rowIndex = roomHeaderRowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const numberText = String(row[numberColumn] || '').trim();
    const name = String(row[itemColumn] || '').trim();
    if (!name) {
      if (numberText && isNaN(Number(numberText))) currentSection = numberText;
      continue;
    }

    const suppliedId = Number(numberText);
    const id = Number.isSafeInteger(suppliedId) && suppliedId > 0 ? suppliedId : nextId;
    nextId = Math.max(nextId, id + 1);
    const quantities = roomColumns.map(function(column) {
      const value = String(row[column.index] || '').trim();
      if (!value) return null;
      const quantity = Number(value);
      if (!Number.isSafeInteger(quantity) || quantity < 0) {
        throw new Error(
          'Invalid expected quantity on row ' + (rowIndex + 1) + ' of "'
            + INVENTORY_LIST_SHEET_NAME + '".'
        );
      }
      return quantity;
    });

    let section = sections.length ? sections[sections.length - 1] : null;
    if (!section || section.name !== currentSection) {
      section = { name: currentSection, items: [] };
      sections.push(section);
    }
    section.items.push({ id: id, name: name, quantities: quantities });
  }
  if (sections.length === 0 || sections.every(function(section) {
    return section.items.length === 0;
  })) {
    throw new Error('No inventory items were found below the room-type headings.');
  }

  const catalog = { roomTypes: roomTypes, sections: sections };
  cache.put('inventoryChecklistV1', JSON.stringify(catalog), CATALOG_CACHE_SECONDS);
  return catalog;
}

function getRoomList() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('roomListV1');
  if (cached) {
    const parsed = JSON.parse(cached);
    if (Array.isArray(parsed)) return parsed;
  }

  const sheet = getInventorySpreadsheet().getSheetByName(ROOM_LIST_SHEET_NAME);
  if (!sheet) {
    throw new Error(
      'The required "' + ROOM_LIST_SHEET_NAME + '" sheet was not found in the connected spreadsheet.'
    );
  }

  const rows = sheet.getDataRange().getDisplayValues();
  function normalizeHeader(value) {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  }
  function isRoomNumberHeader(value) {
    return ['ROOM NUMBER', 'ROOM NO', 'ROOM NUM', 'ROOM'].indexOf(normalizeHeader(value)) >= 0;
  }
  function isRoomTypeHeader(value) {
    return ['ROOM TYPE', 'ROOM CATEGORY', 'TYPE OF ROOM'].indexOf(normalizeHeader(value)) >= 0;
  }

  let headerRowIndex = -1;
  let roomNumberColumn = -1;
  let roomTypeColumn = -1;
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const numberIndex = row.findIndex(isRoomNumberHeader);
    const typeIndex = row.findIndex(isRoomTypeHeader);
    if (numberIndex >= 0 && typeIndex >= 0 && numberIndex !== typeIndex) {
      headerRowIndex = rowIndex;
      roomNumberColumn = numberIndex;
      roomTypeColumn = typeIndex;
      break;
    }
  }
  if (headerRowIndex < 0) {
    throw new Error(
      'The "' + ROOM_LIST_SHEET_NAME
        + '" sheet must have Room Number and Room Type columns.'
    );
  }

  const rooms = [];
  const roomTypesByNumber = new Map();
  for (let rowIndex = headerRowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const roomNumber = String(rows[rowIndex][roomNumberColumn] || '').trim();
    if (!roomNumber) continue;

    const roomType = String(rows[rowIndex][roomTypeColumn] || '').trim();
    if (!roomType) {
      throw new Error(
        'Room number "' + roomNumber + '" has no room type on row '
          + (rowIndex + 1) + ' of "' + ROOM_LIST_SHEET_NAME + '".'
      );
    }

    const key = roomNumber.toLowerCase();
    const existingRoomType = roomTypesByNumber.get(key);
    if (existingRoomType && existingRoomType.toLowerCase() !== roomType.toLowerCase()) {
      throw new Error(
        'Room number "' + roomNumber + '" has conflicting room types in "'
          + ROOM_LIST_SHEET_NAME + '".'
      );
    }
    if (!existingRoomType) {
      roomTypesByNumber.set(key, roomType);
      rooms.push({ roomNumber: roomNumber, roomType: roomType });
    }
  }
  if (rooms.length === 0) {
    throw new Error('No room numbers were found in "' + ROOM_LIST_SHEET_NAME + '".');
  }

  cache.put('roomListV1', JSON.stringify(rooms), CATALOG_CACHE_SECONDS);
  return rooms;
}

function getRoomTypeForNumber(roomNumber) {
  const normalizedRoomNumber = String(roomNumber || '').trim().toLowerCase();
  const room = getRoomList().find(function(entry) {
    return entry.roomNumber.toLowerCase() === normalizedRoomNumber;
  });
  if (!room) {
    throw new Error('Room number "' + roomNumber + '" was not found in "' + ROOM_LIST_SHEET_NAME + '".');
  }
  return room.roomType;
}

function getRoomQrCodes(roomNumberValue) {
  const roomNumber = cleanText(roomNumberValue, 40, 'Room number');
  const spreadsheet = getInventorySpreadsheet();
  const sheet = spreadsheet.getSheetByName(INVENTORY_SHEET_NAME)
    || spreadsheet.insertSheet(INVENTORY_SHEET_NAME);
  ensureInventoryHeaders(sheet);

  const rows = sheet.getDataRange().getValues();
  const headers = rows[0].map(String);
  const roomColumn = headers.indexOf('Room number');
  const nameColumn = headers.indexOf('Asset name');
  const descriptionColumn = headers.indexOf('Description');
  const qrIdColumn = headers.indexOf('QR Code ID');
  if ([roomColumn, nameColumn, descriptionColumn, qrIdColumn].some(function(column) {
    return column < 0;
  })) {
    throw new Error('The inventory sheet is missing a required description or QR code column.');
  }

  const items = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (String(row[roomColumn]).trim() !== roomNumber) continue;
    const id = String(row[qrIdColumn] || '').trim();
    if (!id) continue;
    items.push({
      name: String(row[nameColumn] || ''),
      description: String(row[descriptionColumn] || ''),
      id: id,
      svg: createQrCodeSvg(id)
    });
  }
  items.sort(function(a, b) { return a.name.localeCompare(b.name); });
  return items;
}

function ensureInventoryHeaders(sheet) {
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(INVENTORY_HEADERS);
    return;
  }
  const headers = sheet.getRange(
    1,
    1,
    1,
    Math.max(sheet.getLastColumn(), INVENTORY_HEADERS.length)
  ).getValues()[0];
  const hasDescriptionHeader = headers.some(function(header) {
    return String(header || '').trim().toUpperCase() === 'DESCRIPTION';
  });
  if (!hasDescriptionHeader) {
    sheet.insertColumnAfter(5);
  }
  sheet.getRange(1, 1, 1, INVENTORY_HEADERS.length).setValues([INVENTORY_HEADERS]);
}

function formatSubmissionTimestamps(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  }
}

function getInventorySpreadsheet() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!spreadsheetId) {
    throw new Error('Run setup once from the Apps Script editor before deploying the web app.');
  }
  return SpreadsheetApp.openById(spreadsheetId);
}

function cleanText(value, maxLength, label) {
  const text = String(value || '').trim();
  if (!text) {
    throw new Error(label + ' is required.');
  }
  if (text.length > maxLength) {
    throw new Error(label + ' must be ' + maxLength + ' characters or fewer.');
  }
  return text;
}

function cleanOptionalText(value, maxLength, label) {
  const text = String(value || '').trim();
  if (text.length > maxLength) {
    throw new Error(label + ' must be ' + maxLength + ' characters or fewer.');
  }
  return text;
}

function decodeImage(dataUrl) {
  if (typeof dataUrl !== 'string') {
    throw new Error('Every entered asset needs a picture.');
  }

  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Upload a JPG, PNG, GIF, or WEBP picture for each entered asset.');
  }

  const mimeType = match[1];
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.substring(6);
  return {
    mimeType: mimeType,
    extension: extension,
    bytes: Utilities.base64Decode(match[2])
  };
}

function getPhotoFolder() {
  const properties = PropertiesService.getScriptProperties();
  const savedFolderId = properties.getProperty('PHOTO_FOLDER_ID');
  if (savedFolderId) {
    return DriveApp.getFolderById(savedFolderId);
  }

  const folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(PHOTO_FOLDER_NAME);
  properties.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function getRoomPhotoFolder(roomNumber) {
  const parentFolder = getPhotoFolder();
  const propertyName = 'ROOM_FOLDER_ID:' + roomNumber;
  const properties = PropertiesService.getScriptProperties();
  const savedFolderId = properties.getProperty(propertyName);
  if (savedFolderId) {
    try {
      return DriveApp.getFolderById(savedFolderId);
    } catch (error) {
      properties.deleteProperty(propertyName);
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const folders = parentFolder.getFoldersByName(roomNumber);
    const folder = folders.hasNext() ? folders.next() : parentFolder.createFolder(roomNumber);
    properties.setProperty(propertyName, folder.getId());
    return folder;
  } finally {
    lock.releaseLock();
  }
}

function getRoomQrFolder(roomNumber) {
  const roomFolder = getRoomPhotoFolder(roomNumber);
  const propertyName = 'ROOM_QR_FOLDER_ID:' + roomNumber;
  const properties = PropertiesService.getScriptProperties();
  const savedFolderId = properties.getProperty(propertyName);
  if (savedFolderId) {
    try {
      return DriveApp.getFolderById(savedFolderId);
    } catch (error) {
      properties.deleteProperty(propertyName);
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const folders = roomFolder.getFoldersByName('qr');
    const qrFolder = folders.hasNext() ? folders.next() : roomFolder.createFolder('qr');
    const existingQrFiles = roomFolder.getFiles();
    while (existingQrFiles.hasNext()) {
      const file = existingQrFiles.next();
      if (/-qr\.svg$/i.test(file.getName())) {
        file.moveTo(qrFolder);
      }
    }
    properties.setProperty(propertyName, qrFolder.getId());
    return qrFolder;
  } finally {
    lock.releaseLock();
  }
}

function reserveBarcodeSequences(count) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const properties = PropertiesService.getScriptProperties();
    const first = Number(properties.getProperty('NEXT_BARCODE_SEQUENCE') || 1);
    if (!Number.isSafeInteger(first) || first < 1) {
      throw new Error('The barcode sequence is invalid. Check the script properties.');
    }

    const sequences = [];
    for (let i = 0; i < count; i += 1) {
      sequences.push(first + i);
    }
    properties.setProperty('NEXT_BARCODE_SEQUENCE', String(first + count));
    return sequences;
  } finally {
    lock.releaseLock();
  }
}

function createBarcodeId(roomNumber, assetName, sequence) {
  function normalizePart(value) {
    return String(value).toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'ITEM';
  }

  return normalizePart(roomNumber) + '-'
    + normalizePart(assetName).substring(0, 32) + '-'
    + String(sequence).padStart(6, '0');
}

function createQrCodeSvg(value) {
  const matrix = createQrMatrix(value);
  const quietZone = 4;
  const svgSize = QR_SIZE + quietZone * 2;
  const path = [];
  for (let y = 0; y < QR_SIZE; y += 1) {
    for (let x = 0; x < QR_SIZE; x += 1) {
      if (matrix[y][x]) {
        path.push('M' + (x + quietZone) + ' ' + (y + quietZone) + 'h1v1h-1z');
      }
    }
  }

  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '
    + svgSize + ' ' + svgSize + '" width="490" height="490" shape-rendering="crispEdges">'
    + '<path fill="#fff" d="M0 0h' + svgSize + 'v' + svgSize + 'H0z"/>'
    + '<path fill="#000" d="' + path.join('') + '"/></svg>';
}

function createQrMatrix(value) {
  const bytes = [];
  for (let i = 0; i < value.length; i += 1) {
    const byte = value.charCodeAt(i);
    if (byte > 127) throw new Error('QR code text must contain ASCII characters only.');
    bytes.push(byte);
  }
  if (bytes.length > 106) throw new Error('The asset ID is too long to encode as a QR code.');

  const data = [];
  appendQrBits(data, 4, 4);
  appendQrBits(data, bytes.length, 8);
  bytes.forEach(function(byte) { appendQrBits(data, byte, 8); });
  const capacity = QR_DATA_CODEWORDS * 8;
  appendQrBits(data, 0, Math.min(4, capacity - data.length));
  while (data.length % 8 !== 0) data.push(0);

  const dataCodewords = [];
  for (let i = 0; i < data.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | data[i + j];
    dataCodewords.push(byte);
  }
  for (let pad = 0; dataCodewords.length < QR_DATA_CODEWORDS; pad += 1) {
    dataCodewords.push(pad % 2 === 0 ? 0xEC : 0x11);
  }

  const blocks = [];
  for (let block = 0; block < QR_BLOCK_COUNT; block += 1) {
    const blockData = dataCodewords.slice(
      block * QR_BLOCK_DATA_CODEWORDS,
      (block + 1) * QR_BLOCK_DATA_CODEWORDS
    );
    blocks.push({
      data: blockData,
      error: qrReedSolomonRemainder(blockData, QR_EC_CODEWORDS_PER_BLOCK)
    });
  }

  const codewords = [];
  for (let i = 0; i < QR_BLOCK_DATA_CODEWORDS; i += 1) {
    blocks.forEach(function(block) { codewords.push(block.data[i]); });
  }
  for (let i = 0; i < QR_EC_CODEWORDS_PER_BLOCK; i += 1) {
    blocks.forEach(function(block) { codewords.push(block.error[i]); });
  }

  let bestMatrix = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const qr = createQrFunctionMatrix(mask);
    mapQrData(qr.matrix, qr.functions, codewords, mask);
    const penalty = getQrPenalty(qr.matrix);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMatrix = qr.matrix;
    }
  }
  return bestMatrix;
}

function appendQrBits(target, value, count) {
  for (let bit = count - 1; bit >= 0; bit -= 1) {
    target.push((value >>> bit) & 1);
  }
}

function qrMultiply(x, y) {
  let result = 0;
  for (let i = 7; i >= 0; i -= 1) {
    result = (result << 1) ^ ((result >>> 7) * 0x11D);
    result ^= ((y >>> i) & 1) * x;
  }
  return result;
}

function qrReedSolomonRemainder(data, degree) {
  const divisor = new Array(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      divisor[j] = qrMultiply(divisor[j], root);
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1];
    }
    root = qrMultiply(root, 2);
  }

  const remainder = new Array(degree).fill(0);
  data.forEach(function(byte) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    for (let i = 0; i < degree; i += 1) {
      remainder[i] ^= qrMultiply(divisor[i], factor);
    }
  });
  return remainder;
}

function createQrFunctionMatrix(mask) {
  const matrix = new Array(QR_SIZE);
  const functions = new Array(QR_SIZE);
  for (let y = 0; y < QR_SIZE; y += 1) {
    matrix[y] = new Array(QR_SIZE).fill(false);
    functions[y] = new Array(QR_SIZE).fill(false);
  }

  function setFunction(x, y, dark) {
    matrix[y][x] = dark;
    functions[y][x] = true;
  }

  function drawFinder(cx, cy) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < QR_SIZE && y >= 0 && y < QR_SIZE) {
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          setFunction(x, y, distance !== 2 && distance !== 4);
        }
      }
    }
  }

  drawFinder(3, 3);
  drawFinder(QR_SIZE - 4, 3);
  drawFinder(3, QR_SIZE - 4);
  [6, 34].forEach(function(y) {
    [6, 34].forEach(function(x) {
      if (!functions[y][x]) {
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            setFunction(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    });
  });

  for (let i = 0; i < QR_SIZE; i += 1) {
    if (!functions[6][i]) setFunction(i, 6, i % 2 === 0);
    if (!functions[i][6]) setFunction(6, i, i % 2 === 0);
  }
  drawQrFormatBits(matrix, functions, mask);
  return { matrix: matrix, functions: functions };
}

function drawQrFormatBits(matrix, functions, mask) {
  const data = mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ (((remainder >>> 9) & 1) * 0x537);
  }
  const bits = ((data << 10) | remainder) ^ 0x5412;
  function set(x, y, index) {
    matrix[y][x] = ((bits >>> index) & 1) !== 0;
    functions[y][x] = true;
  }

  for (let i = 0; i <= 5; i += 1) set(8, i, i);
  set(8, 7, 6);
  set(8, 8, 7);
  set(7, 8, 8);
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, i);
  for (let i = 0; i < 8; i += 1) set(QR_SIZE - 1 - i, 8, i);
  for (let i = 8; i < 15; i += 1) set(8, QR_SIZE - 15 + i, i);
  matrix[QR_SIZE - 8][8] = true;
  functions[QR_SIZE - 8][8] = true;
}

function mapQrData(matrix, functionModules, codewords, mask) {
  let bitIndex = 0;
  for (let right = QR_SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right -= 1;
    for (let vertical = 0; vertical < QR_SIZE; vertical += 1) {
      const y = ((right + 1) & 2) === 0 ? QR_SIZE - 1 - vertical : vertical;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = right - offset;
        if (functionModules[y][x]) continue;
        const bit = bitIndex < codewords.length * 8
          ? ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0
          : false;
        matrix[y][x] = bit !== qrMaskBit(mask, x, y);
        bitIndex += 1;
      }
    }
  }
  drawQrFormatBits(matrix, functionModules, mask);
}

function qrMaskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return (x * y) % 2 + (x * y) % 3 === 0;
    case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
    case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    default: throw new Error('Invalid QR mask.');
  }
}

function getQrPenalty(matrix) {
  let penalty = 0;
  const size = matrix.length;
  function scoreLine(getCell) {
    let score = 0;
    let runColor = getCell(0);
    let runLength = 1;
    let history = [];
    for (let i = 1; i <= size; i += 1) {
      const color = i < size ? getCell(i) : !runColor;
      if (color === runColor) {
        runLength += 1;
      } else {
        if (runLength >= 5) score += 3 + runLength - 5;
        history.push({ color: runColor, length: runLength });
        if (history.length > 5) history.shift();
        if (i < size && history.length >= 5) {
          const tail = history.slice(-5);
          if (tail[0].color && !tail[1].color && tail[2].color
              && tail[3].color && tail[4].color
              && tail[0].length === 1 && tail[1].length === 1
              && tail[2].length === 3 && tail[3].length === 1
              && tail[4].length === 1) {
            score += 40;
          }
        }
        runColor = color;
        runLength = 1;
      }
    }
    return score;
  }

  for (let i = 0; i < size; i += 1) {
    penalty += scoreLine(function(x) { return matrix[i][x]; });
    penalty += scoreLine(function(y) { return matrix[y][i]; });
  }
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const color = matrix[y][x];
      if (matrix[y][x + 1] === color && matrix[y + 1][x] === color
          && matrix[y + 1][x + 1] === color) penalty += 3;
    }
  }
  let dark = 0;
  matrix.forEach(function(row) {
    row.forEach(function(module) { if (module) dark += 1; });
  });
  penalty += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10;
  return penalty;
}
