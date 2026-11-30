# SpaceQ POS

Standalone POS and live order display for Vercel. The existing DOOH project is not modified.

## Deploy
This project is a static web app. Deploy the files to the separate Vercel project **spaceq-pos**.

## Google Sheets connection
1. Create a Google Sheet.
2. Open Extensions → Apps Script.
3. Paste the contents of `google-apps-script.gs`.
4. Deploy → New deployment → Web app. Execute as **Me**; access **Anyone** (or the appropriate audience for your store).
5. Copy the /exec URL into POS → Connections on the billing device.
6. Enter the same URL on the TV device (open POS once, save connection, then open ?view=live).

The Apps Script endpoint stores order rows and serves the live queue using JSONP reads. Keep the URL private to your store. For production, restrict access with a shared secret and add staff authentication.

## Printing and voice
Pair the 80mm printer in the operating system and choose it in the browser print dialog. Set paper width to 80mm. Direct silent Bluetooth printing is hardware/browser-specific and is not assumed. On the TV, open the live link and tap Enable voice once to satisfy browser audio autoplay restrictions. English and Telugu system voices are used when available.

## Important
The app has local-device fallback storage before Sheets is connected. Cross-device live sync and shared orders require the Apps Script deployment to be configured. This is a starter implementation, not a tax-compliant GST invoicing package.
