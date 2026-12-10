# Hotel room inventory form

This is a Google Apps Script web app. It records room number, room type, asset names, optional descriptions, and picture links in a Google Sheet. The first 10 asset slots are shown by default; staff can add slots up to 40. Each completed asset needs both a name and a picture.

## Set up

1. Create or open the Google Sheet that will hold the inventory.
2. In the sheet, select **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` in the Apps Script editor with this project's `Code.gs`. Add an HTML file named `Index` and paste in this project's `Index.html`.
4. Save the project. In the Apps Script editor, select the `setup` function and run it once. Authorize spreadsheet and Drive access; this connects the app to the sheet you opened the script from and creates its photo folder.
5. In **Deploy → New deployment**, select **Web app**. Choose who the app executes as and who can access it, then deploy.
6. Open the deployed web app URL and authorize Drive access when prompted.

The app creates a `Room Inventory` sheet tab and its header row the first time data is submitted. The `Submitted at` column displays the submission date and time in 24-hour format. Each asset gets a unique ID based on its room number and asset name, plus a QR code SVG saved beside its photo in that room's Drive subfolder. The sheet stores the optional description in `Description`, and the ID and QR code URL in the `QR Code ID` and `QR Code URL` columns. Enter a room number in the form and select **Print saved QR codes for this room** to open a print-ready sheet showing each QR code, asset name, and ID; use the browser's print dialog to print or save as PDF. QR codes are generated in Apps Script without sending inventory data to an external QR service. Previously uploaded Code 128 barcode files are not changed. Keep the Drive folder private and share it with inventory staff as needed. Users need access to the deployed web app; they do not need direct sheet access if the deployment executes as its owner.

Selected JPG, PNG, GIF, and WEBP images are previewed and uploaded in their original format without resizing or recompression. Each picture is limited to 3 MB, and all pictures in one submission are limited to 120 MB. Saving sends all selected pictures in one request, so submit smaller batches if a large room inventory causes memory errors.
