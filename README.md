# Hotel room inventory form

This is a Google Apps Script web app. It records room number, room type, asset names, actual quantities, optional descriptions, and picture links in a Google Sheet. The user enters a room number; the app looks up its room type in the `Room List` tab and uses that type to select the checklist. The `Room List` tab needs `Room Number` and `Room Type` columns. The checklist is loaded from the `Inventory List` tab, so edits to its items, room types, or expected quantities appear in the form without changing the app code. The source tab needs a `NO` column and an `ITEM DESCRIPTION` (or `ITEM DISCRIPTION`) column, followed by a row of room-type headings and their quantity columns. Section headings can be placed in the `NO` column; these become the categories in the form's dropdown. The form only shows items with a positive expected quantity for the selected room type; blank and zero expected quantities are hidden. Actual quantities are editable. Select and save one category at a time; each save only uploads that category's items, and the other categories remain available to complete later. Each physical unit gets its own entry, picture, QR code, and spreadsheet row; items with an actual quantity of 0 are omitted.

## Set up

1. Create or open the Google Sheet that will hold the inventory. Include the `Inventory List` and `Room List` source tabs in the same spreadsheet. The room list must contain `Room Number` and `Room Type` columns, with one room per row.
2. In the sheet, select **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` in the Apps Script editor with this project's `Code.gs`. Add an HTML file named `Index` and paste in this project's `Index.html`.
4. Save the project. In the Apps Script editor, select the `setup` function and run it once as the account that owns the app. Authorize spreadsheet and Drive access; this connects the app to the sheet you opened the script from and creates its photo folder.
5. In **Deploy → New deployment**, select **Web app**. Set **Execute as** to **Me** (the script owner), choose who can access the app, and deploy. This makes uploads use the owner's Drive authorization rather than asking each inventory user to grant Drive access.
6. Use the deployed web app URL. Users may need to sign in or be included in the access audience, but they should not need to grant the app Drive access.

## Publish a GitHub Pages link

The `docs/index.html` page embeds the Apps Script web app. Set `APP_URL` to the URL from **Deploy → Manage deployments** (ending in `/exec`) for normal use. Set the web app to execute as **Me** to avoid asking each user for Drive authorization. A test deployment URL ending in `/dev` is available only to users who can edit the Apps Script project and is intended for testing. In the Apps Script project's [`doGet()`](./Code.gs), enable framing:

```javascript
return HtmlService.createHtmlOutputFromFile('Index')
  .setTitle('Hotel Room Inventory')
  .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
```

Save and deploy a new Apps Script version. In the GitHub repository, open **Settings → Pages**, choose the deployment branch and the `/docs` folder, and save. GitHub Pages will show the URL to the wrapper page. If the embedded form does not load because of browser sign-in restrictions, use its **Open form in a new tab** button.

`ALLOWALL` lets other sites frame the Apps Script page. Keep the web app's audience/access setting restricted to the intended users; anyone who can access the deployed app may be able to submit inventory.

The app creates a `Room Inventory` sheet tab and its header row the first time data is submitted. The `Submitted at` column displays the submission date and time in 24-hour format. Each physical unit gets a unique ID based on its room number and numbered asset name (for example, `Mattress 1`), plus a QR code SVG saved beside its photo in that room's Drive subfolder. Each row stores `1` in `Quantity`, the optional per-unit description in `Description`, and the ID and QR code URL in the `QR Code ID` and `QR Code URL` columns. Enter a room number in the form and select **Print saved QR codes for this room** to open a print-ready sheet showing each QR code, asset name, and ID; use the browser's print dialog to print or save as PDF. QR codes are generated in Apps Script without sending inventory data to an external QR service. Previously uploaded Code 128 barcode files are not changed. Keep the Drive folder private and share it with inventory staff as needed. Users need access to the deployed web app; they do not need direct sheet access if the deployment executes as its owner.

For each unit in the selected category, choose an existing image file. Selected JPG, PNG, GIF, and WEBP images are previewed and uploaded in their original format without resizing or recompression. Each picture is limited to 3 MB, and all pictures in one category submission are limited to 120 MB. Saving sends the selected category's pictures in one request, so choose a category with fewer pictures if a large upload causes memory errors.

The form automatically saves unfinished entries and selected pictures in the browser's local IndexedDB storage and restores them when the web app is opened again in the same browser on the same device. After a category is saved, its quantity is reset to 0 while the remaining draft is kept for the other categories. This is a recovery aid, not a server backup: browser storage can be unavailable, cleared, or evicted, so keep the form open until the inventory has been submitted successfully.
