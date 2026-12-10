# Hotel room inventory form

This is a Google Apps Script web app. It records room number, room type, asset names, and picture links in a Google Sheet. The first 10 asset slots are shown by default; staff can add slots up to 40. Each completed asset needs both a name and a picture.

## Set up

1. Create or open the Google Sheet that will hold the inventory.
2. In the sheet, select **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` in the Apps Script editor with this project's `Code.gs`. Add an HTML file named `Index` and paste in this project's `Index.html`.
4. Save the project. In the Apps Script editor, select the `setup` function and run it once. Authorize spreadsheet and Drive access; this connects the app to the sheet you opened the script from and creates its photo folder.
5. In **Deploy → New deployment**, select **Web app**. Choose who the app executes as and who can access it, then deploy.
6. Open the deployed web app URL and authorize Drive access when prompted.

The app creates a `Room Inventory` sheet tab and its header row the first time data is submitted. Pictures are saved to a `Hotel Room Asset Photos` folder in the deploying user's Google Drive; the sheet stores the picture URLs. Keep the Drive folder private and share it with inventory staff as needed. Users need access to the deployed web app; they do not need direct sheet access if the deployment executes as its owner.

Picture uploads support JPG, PNG, GIF, and WEBP, up to 2 MB per picture and 10 MB total per submission.
