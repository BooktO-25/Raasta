# SpaceQ POS

Restaurant billing, kitchen order status and a live TV order display.

- **Live:** https://spaceq-pos.vercel.app (TV view: `/?view=live`)
- **Hosting:** Vercel project `spaceq-pos`, auto-deployed from `main`. Every other branch gets a preview URL.
- **Backend:** Firebase Authentication (Google sign-in) + Cloud Firestore. No server code.

## Features
- Google sign-in, limited to an allowlist of staff emails, with **owner** and **staff** roles
- Billing with **direct Bluetooth printing** to ESC/POS thermal printers (no print pop-up), 80 mm or 58 mm, customer bill with the Raasta logo and a separate kitchen ticket (KOT), reprint either from Orders; falls back to the print dialog
- Order numbers shared across all devices, restarting at 001 every day
- **Reports** (owner): any date or date range, summary cards, top-selling items pie chart, item-wise / day-wise / bill-wise tables, export to Excel, CSV, PDF, TXT or Google Sheets
- Kitchen screen with live status updates (Preparing → Ready → Collected, or Cancelled) and a daily sales summary by payment mode
- TV display with English + Telugu voice announcements that repeat until staff acknowledge; keeps the screen awake
- Works offline: orders save on the device and sync when the internet returns
- Installable as an app (PWA) on tablets and phones

## Project structure
```
index.html              Markup for all screens
css/styles.css          Styles (includes 80mm print layout)
js/main.js              Entry: sign-in, staff check, routing
js/pos.js               Billing, kitchen, menu and settings screens
js/live.js              TV display and voice announcements
js/store.js             All Firestore reads/writes (data layer)
js/firebase.js          Firebase initialisation
js/firebase-config.js   Your Firebase web config  ← edit this
js/sdk.js               Pins the Firebase SDK version
js/reports.js           Sales reports screen
js/export.js            Excel / CSV / PDF / TXT / Google Sheets export
js/chart.js             Dependency-free SVG pie chart
js/printer.js           Bluetooth (BLE) ESC/POS printer driver, bill + KOT layouts
icons/receipt-logo.png  Black-and-white logo printed on customer bills
js/util.js              Shared helpers (escaping, toasts, money)
sw.js                   Service worker (offline app shell)
manifest.webmanifest    PWA manifest
firestore.rules         Security rules (who can read/write what)
tests/rules.test.mjs    Security rules tests (run against the emulator)
vercel.json             Security headers
.vercelignore           Keeps tooling/docs out of the deployment
.github/workflows/ci.yml  Lint + rules tests on every push
```

## Firebase setup (one time)
1. https://console.firebase.google.com → **Add project**.
2. **Authentication → Get started → Sign-in method → Google → Enable.**
3. **Authentication → Settings → Authorized domains → Add domain:** `spaceq-pos.vercel.app` (plus a preview domain if you test there, e.g. `spaceq-pos-git-firebase-auth-spaceq1.vercel.app`).
4. **Firestore Database → Create database** → production mode → region `asia-south1` (Mumbai).
5. **Firestore → Rules:** paste `firestore.rules` → **Publish**. (Or `npm run deploy:rules` with the Firebase CLI.)
6. **Firestore → Data → Start collection `staff`.** Document ID = Google email in **lowercase**. Field `role` = `owner` for you, `staff` for everyone else. One document per person.
7. **Project settings → General → Your apps → Web (`</>`)** → register app → copy the config values into `js/firebase-config.js` → commit and push.

The config values are public identifiers, not secrets. Access is enforced by `firestore.rules`.

## Google Sheets export (one time)
Enable the Google Sheets API for the Firebase project: https://console.cloud.google.com/apis/library/sheets.googleapis.com?project=rasta-pos → **Enable**.
On first export, Google asks permission to create files in your Drive (`drive.file` scope — the app can only see sheets it creates). The new sheet opens from the link shown in Reports.

## Roles
| | Staff | Owner |
|---|---|---|
| Take orders, print bills | ✓ | ✓ |
| Update order status, cancel orders | ✓ | ✓ |
| Edit menu, restaurant name | | ✓ |
| Reports and exports | | ✓ |
| Delete a bill | never | never |
| Add/remove staff | Firebase console only | Firebase console only |

## Data model (Firestore)
| Path | Fields |
|---|---|
| `staff/{email}` | `role`: `owner` \| `staff` |
| `menu/{autoId}` | `name`, `price`, optional `category` |
| `orders/{orderNo}` | `type`, `table`, `items[]`, `total`, `payment`, `status`, `acknowledged`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy` |
| `counters/{yymmdd}` | `seq` (today's last order number) |
| `settings/store` | `name` |

## Development
```bash
npm install
npm run dev          # http://localhost:3000
npm run check        # lint + validate config files
npm run test:rules   # security rules tests (needs Java 11+)
```
Add `localhost` to Firebase Authorized domains to sign in locally (it is there by default).

## Deploying
Push to `main` → Vercel deploys in ~20 seconds. Work on a branch first to get a preview URL. If you change `firestore.rules`, publish them in the Firebase console (or `npm run deploy:rules`) — Vercel does not deploy rules.

## Bluetooth printer
Direct printing uses Web Bluetooth and needs a **BLE** (Bluetooth Low Energy) ESC/POS thermal printer.
- **Android / Windows / Mac / Chromebook:** Chrome or Edge. Billing → Connect printer → pick it → Test print.
- **iPad / iPhone:** Apple blocks Bluetooth in Safari and Chrome. Install the free **Bluefy – Web BLE Browser** app and open the POS in it.
- Printers with only classic Bluetooth can't be used from a browser; they fall back to the print dialog.
- Settings (paper width, copies, fallback) are saved per device.

## TV setup
Open `https://spaceq-pos.vercel.app/?view=live` on the TV, sign in once with a staff account (it stays signed in), then tap **Enable voice announcements** (browsers block sound until a tap).

## Notes
- Offline order numbers look like `T143005A` (time-based) because the shared counter needs the internet.
- Orders older than 48 hours are hidden from the screens but kept in Firestore.
- Not a GST-compliant invoicing package.
