const INVENTORY_SHEET_NAME = 'Room Inventory';
const PHOTO_FOLDER_NAME = 'Hotel Room Asset Photos';
const MAX_ASSETS = 40;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 10 * 1024 * 1024;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Hotel Room Inventory');
}

function setup() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Open this script from the Google Sheet using Extensions → Apps Script, then run setup again.');
  }
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', spreadsheet.getId());
  const sheet = spreadsheet.getSheetByName(INVENTORY_SHEET_NAME)
    || spreadsheet.insertSheet(INVENTORY_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Submitted at', 'Room number', 'Room type', 'Asset name', 'Picture URL']);
  }
  getPhotoFolder();
}

function submitInventory(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('The inventory form data is missing.');
  }

  const roomNumber = cleanText(payload.roomNumber, 40, 'Room number');
  const roomType = cleanText(payload.roomType, 80, 'Room type');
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
    const image = decodeImage(asset.dataUrl);
    totalImageBytes += image.bytes.length;

    if (image.bytes.length > MAX_IMAGE_BYTES) {
      throw new Error('Each picture must be 2 MB or smaller.');
    }
    if (totalImageBytes > MAX_TOTAL_IMAGE_BYTES) {
      throw new Error('The pictures in one submission must total 10 MB or less.');
    }

    return { name: name, image: image };
  });

  const spreadsheet = getInventorySpreadsheet();
  const folder = getPhotoFolder();
  const rows = decodedAssets.map(function(asset) {
    const safeRoom = roomNumber.replace(/[^\w-]/g, '_');
    const safeName = asset.name.replace(/[^\w-]/g, '_').substring(0, 60);
    const blob = Utilities.newBlob(
      asset.image.bytes,
      asset.image.mimeType,
      safeRoom + '-' + safeName + '-' + new Date().getTime() + '.' + asset.image.extension
    );
    const file = folder.createFile(blob);

    return [new Date(), roomNumber, roomType, asset.name, file.getUrl()];
  });

  const sheet = spreadsheet.getSheetByName(INVENTORY_SHEET_NAME)
    || spreadsheet.insertSheet(INVENTORY_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['Submitted at', 'Room number', 'Room type', 'Asset name', 'Picture URL']);
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);

  return { saved: rows.length };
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
