# SpaceQ POS

Restaurant billing, kitchen order status and a live TV order display. Static site deployed on Vercel (project **spaceq-pos**), auto-deployed from this repo's `main` branch.

Staff sign in with Google (Firebase Authentication). Menu, orders, order numbers and settings are stored in Cloud Firestore and sync live across every signed-in device.

## Files
- `index.html` — the whole app (POS + TV view at `?view=live`)
- `firebase-config.js` — your Firebase web app config
- `firestore.rules` — Firestore security rules (staff-only access)

## Firebase setup (one time)
1. Go to https://console.firebase.google.com → **Add project**.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.**
3. **Authentication → Settings → Authorized domains → Add** `spaceq-pos.vercel.app` (and any preview domain you want to test on).
4. **Build → Firestore Database → Create database** (production mode, region `asia-south1` Mumbai).
5. **Firestore → Rules**: paste the contents of `firestore.rules` → **Publish**.
6. **Firestore → Data → Start collection** `staff` → Document ID = your Google email in lowercase → add any field (e.g. `role` = `owner`) → Save. Repeat for each staff member.
7. **Project settings → General → Your apps → Web (`</>`)** → register an app → copy the `firebaseConfig` values into `firebase-config.js`.

## Data model
- `staff/{email}` — who may sign in (managed in the Firebase console only)
- `menu/{autoId}` — `{ name, price }` (seeded with sample items on first sign-in)
- `orders/{orderNo}` — `{ type, table, items[], total, payment, status, acknowledged, createdAt, createdBy }`
- `counters/{yymmdd}` — `{ seq }` daily order-number counter
- `settings/store` — `{ name }`

## TV display
Open `https://spaceq-pos.vercel.app/?view=live` on the TV, sign in once with a staff account (it stays signed in), then tap **Enable voice** to allow audio. English and Telugu system voices are used when available.

## Printing
Pair the 80mm printer in the operating system and choose it in the browser print dialog. Set paper width to 80mm.

## Notes
- Works offline: orders are cached on the device and sync when the connection returns. Order numbers fall back to a time-based number (e.g. `T143005`) while offline.
- This is a starter implementation, not a tax-compliant GST invoicing package.
