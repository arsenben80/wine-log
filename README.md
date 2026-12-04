# Wine Log v1

A personal, offline wine log for your phone. Scan a bottle in the supermarket and see at once whether you've had it and whether you'd buy it again.

- Plain HTML/CSS/JS. No framework, no build step, no server, no accounts.
- Data lives only on your phone, in IndexedDB. Use **Backup → Export** now and then.
- Works with no signal once it has been opened online one time.

## Files

| File | Purpose |
|---|---|
| `index.html` | App shell and camera overlay |
| `styles.css` | Styles |
| `app.js` | Screens (Find, Wine, Add/Rate, Backup), routing, photos, price indicator |
| `db.js` | All IndexedDB access, validation, export/import |
| `scanner.js` | Camera + barcode reading (built-in detector on Android, ZXing elsewhere) |
| `service-worker.js` | Saves every file on the phone for offline use |
| `manifest.json`, `icons/` | Home-screen install |
| `lib/zxing.min.js` | ZXing barcode library v0.23.0 (`@zxing/library` UMD build, Apache-2.0, see `lib/ZXING-LICENSE.txt`) |

## Publish on GitHub Pages

1. Create a new **public** repository on GitHub, e.g. `wine-log`. (GitHub Pages on a free account needs a public repo; the repo holds only code, never your wine data.)
2. Upload every file in this folder to the root of the repo, keeping the `icons/` and `lib/` folders.
3. Repo → **Settings → Pages** → Source: **Deploy from a branch** → Branch: `main`, folder `/ (root)` → Save.
4. After about a minute the site is at `https://<your-username>.github.io/wine-log/`.
5. Turn on two-factor authentication for your GitHub account (Settings → Password and authentication).

## Updating the app later

Change the files, then **bump `CACHE` in `service-worker.js`** (e.g. `wine-log-v2`) so phones pick up the new version. Phones update the next time the app is opened with signal.
