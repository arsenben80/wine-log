# Wine Log v1 — Requirement, Technical Spec & Acceptance Tests

_Claude Architect training project. Last updated 4 Dec 2026._

---

## 1. Problem brief (summary)

**Users:** me (initially), possibly friends later.

**Need:** a quick way to log and rate supermarket wines, and to check in the aisle whether I've had a wine before and whether it was any good.

**Constraints:** no budget; no app-store app; must run on a personal phone; very small audience; no accounts.

## 2. Delegation plan

| Capability | AI collaboration mode |
|---|---|
| Empathy | Augmentation |
| Design | Augmentation |
| Architecture | Automation |
| Implementation | Agency |
| Judgement | Automation |
| Shipping | Augmentation |

---

## 3. Product requirement

As a regular buyer of supermarket wine, I want a personal wine log on my phone so that, standing in the aisle, I can find out **within 10 seconds** whether I've bought a bottle before and whether I'd buy it again. I find a wine by **scanning its barcode or searching by name**. Adding a new wine takes **under 60 seconds**. I scan the barcode or type the name, take a photo of the label, and enter the price and the shop. I then rate it on **three criteria: taste (1–5), value for money (1–5) and "would buy again" (yes/no)**, with an optional short note. Rating can happen later, after I've drunk it. Until then the wine shows as "not yet rated". "Lightweight" means it **runs in the phone's browser from a home-screen shortcut, with no app store, no install and no account**, and my data is stored on my phone. "On the go" means **finding and adding wines works with no mobile signal**. "No technical expertise" means **someone who uses WhatsApp can add and find a wine the first time without instructions**. **Sharing ratings with friends is out of scope for version 1.**

### Key decisions
- Sharing between users is out of scope for v1 (keeps it an MVP; data lives on one phone).
- Barcode first; a label photo is kept for recognising the wine by eye. Name auto-fill from a barcode database or photo recognition is out of scope (could go into v2).
- Works offline.
- Rating can happen after the purchase.
- One record per wine (not one per purchase); a simple ↑/↓/= indicator shows whether the price is higher or lower than last time.
- Plain JavaScript, no framework.

---

## 4. Technical spec

**What gets built:** a Progressive Web App (PWA). That's a website that can be added to the phone's home screen and behaves like an app: it opens full-screen, works offline and stores data on the device. There's no app store, no server and no accounts.

**The pieces:**
1. **App shell**: three static files (`index.html`, `app.js`, `styles.css`) in plain HTML, CSS and JavaScript, with no framework and no build step. It has three screens: **Find** (scan or search), **Wine** (the verdict card) and **Add/Rate** (the form).
2. **Manifest and service worker**: the manifest lets the app be added to the home screen. The service worker saves every app file on the phone the first time the app opens, so it then loads and runs with no signal.
3. **Barcode scanner**: a small open-source JavaScript barcode library (for example ZXing), stored with the app so it works offline. It reads the barcode through the phone's camera. A library is needed because the browser's built-in barcode support doesn't work on iPhones.
4. **Photo capture**: the phone's standard camera input. Each photo is shrunk to about 150 KB before it's saved, so storage stays small.
5. **Local database**: IndexedDB, the database built into the browser. It holds one record per wine: `id, barcode (optional), name, shop, price, previousPrice, photo, dateAdded, taste (1–5), value (1–5), buyAgain (yes/no), note`. The three rating fields stay empty until the wine is rated. When a wine already in the log is bought again, the current price moves to `previousPrice` before the new price is saved. The verdict card shows ↑, ↓ or = next to the price. There is no indicator after a wine's first purchase.
6. **Backup**: an "Export / Import" button that saves all records to a JSON file and loads them back. This protects against losing the phone or clearing the browser.
7. **Hosting**: GitHub Pages, which is free and serves the site over HTTPS. Browsers only allow the camera and offline mode on HTTPS sites.

**How they talk to each other:** everything runs in the phone's browser. Nothing is sent to a server after the first download.
- **Find**: scan a barcode → look it up in the database → if it's there, show the verdict card ("Buy again ✓", the scores and the photo). If it isn't, offer "Add this wine" with the barcode already filled in. A name search filters the same records as you type.
- **Add**: fill in the form → save to the database → the wine shows as "not yet rated" until it's scored.
- **Offline**: the service worker serves the app files, and the database is already on the phone, so there's no need for a network in the shop.

**Known limitations:**
- Data lives on one phone; switching phones means using export and import.
- iPhones can delete stored data for websites that haven't been used for a while; adding the app to the home screen should avoid this, and export is the safety net.
- Name search only matches text typed in, so wines without a barcode depend on consistent naming.

**Security:** data stays on the device, in storage only this app can access. No data is sent anywhere. All code, including the barcode library, is self-hosted with no third-party scripts. User-entered and imported text is always shown as plain text, never run as code. Imported files are checked against the expected fields before anything is saved. The hosting account uses two-factor authentication. Low-sensitivity data means device-level security (the phone's lock screen) is enough.

---

## 5. Acceptance tests

### Core tests
1. **Barcode lookup:** a wine with barcode X is already saved. When the user opens the app and scans X, its verdict card (name, photo, scores, buy-again and price) appears within 10 seconds of tapping the home-screen icon.
2. **Name search:** "Rioja Reserva" is saved. Typing any 3 or more consecutive letters of the name, in upper or lower case (e.g. "rese"), shows it in the results as you type.
3. **Add a wine:** a new wine with barcode, photo, name, price and shop can be saved in under 60 seconds. After closing and reopening the app, every field is still there.
4. **Rating rules:** taste and value accept only whole numbers from 1 to 5. Buy-again accepts only yes or no. The note is optional. A wine can be saved with no ratings at all.
5. **Verdict at a glance:** a rated wine's card shows "Buy again ✓" in green or "Don't buy ✗" in red as the most prominent element on the card.
6. **No account:** from first open to the first saved wine, no screen asks for an email, a password or a sign-in.
7. **Works offline:** the app has been opened once online. With the phone in airplane mode, it opens, finds a saved wine by barcode, and saves a new wine.
8. **Price indicator:** a wine is saved at €5.00. When the user logs it again at €6.50, the card shows "€6.50 ↑". At €5.00 it shows "=". A wine bought only once shows no indicator.
9. **Backup round trip:** export the data, clear the app's data, then import the file. The record count and every field are the same as before.

### Edge cases
1. **Unknown barcode:** scanning a barcode that isn't saved shows "Not in your log yet" and an "Add this wine" button with the barcode already filled in. No error appears.
2. **Empty log:** on first use, the app shows "No wines yet" and an Add button. A search shows "No matches" rather than a blank screen.
3. **Not yet rated:** a saved wine with no ratings shows a "Not yet rated" label, not zero stars or a red verdict.
4. **Duplicate scan:** on the Add screen, scanning a barcode that's already saved opens the existing wine instead of creating a second record.
5. **Bad import:** importing a file that isn't valid JSON shows an error and leaves the existing data unchanged. Importing a wine named `<script>alert(1)</script>` displays that text literally and runs nothing.
6. **Camera blocked:** if the user denies camera permission, they can still add a wine and search by typing, and a message explains how to turn the camera on.

### Moved to the Step 5 demo (usability, not code-testable)
- Someone who uses WhatsApp can add and find a wine the first time without instructions.
