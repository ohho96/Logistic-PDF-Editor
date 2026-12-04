# Security

## Reporting a problem

Please open a private report on GitHub (**Security → Report a vulnerability**) rather than a public issue.

## How data is handled

- The app runs in the browser and reads and writes only the local folder the user picks.
- Driver names, phone numbers, and signature images are stored in that folder (`Driver.ohho96`). They are never uploaded by the app.
- The optional AWS deployment serves static files and a Cognito login. It stores no documents or driver data.

## Known issue

- `xlsx` 0.18.5 from npm has published advisories (prototype pollution and ReDoS when parsing a crafted spreadsheet). It is used only to read spreadsheets the user picks on their own computer. The fix is to install SheetJS from its CDN (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`).
