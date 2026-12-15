# Wine Log v1.1 — Changes to the v1 spec

_Draft, 15 Dec 2026. Read alongside `docs/wine-log-v1-spec.md`. Anything not mentioned here stays as it is in v1._

---

## 1. Why

User feedback on v1 asked for wine type, region, where it was bought or drunk, filtering by shop, sharing, barcode auto-fill and a lighter look.

**Goal for v1.1:** answer "what do I like in Mercadona?" in the aisle, and let someone pass a wine on to a friend who can add it to their own app.

## 2. Scope

| In v1.1 | Not in v1.1 |
|---|---|
| Wine type and region | Barcode auto-fill for unknown wines (test first, see section 8) |
| Several places per wine (shop or restaurant) | Seeing each other's ratings or a shared log (needs a server and accounts) |
| Browsable list with filters | Sweetness (brut, semi-seco and so on) |
| Share one wine, and add a wine someone shared | Sending the label photo with a shared wine |
| Lighter, more modern look | |

**Constraints kept from v1:** plain HTML, CSS and JavaScript; no server; no accounts; works offline; no third-party scripts or fonts; data stays on the phone unless the user chooses to share a wine.

## 3. Decisions

Confirmed by the user:
- Sharing starts with sending a single wine. The other person must be able to add it to their app.
- One wine can have several places.
- The look should be lighter and more modern, with grape as the accent colour (burgundy felt too heavy).

Proposed, open to challenge:
- A shared rating is stored as the friend's opinion. It never becomes the recipient's own rating.
- The private note is left out of a share unless the user switches it on.
- The price indicator compares prices within the same shop only. Restaurants show a price but no indicator.

## 4. Data model

One record per wine:

`id, barcode (optional), name, type, region (optional), photo, dateAdded, taste, value, buyAgain, note, places[], recommendations[]`

- **type**: `red`, `white`, `rosé` or `sparkling`. One choice. Any sparkling wine, including pink, is `sparkling`. Required for new wines; existing v1 wines may be empty.
- **region**: text, with suggestions as you type from a built-in starter list (Rioja, Ribera del Duero, Rueda, Rías Baixas, Cava, Champagne, Prosecco and others) plus regions already in the log.
- **places[]**: `name, kind (shop / restaurant), price, previousPrice`. Can be empty. Replaces v1's single `shop`, `price` and `previousPrice`.
- **recommendations[]**: `from, taste, value, buyAgain, note, placeName, price, dateReceived`. Holds what friends sent.

Places are picked from those already used, or added as new. Names are matched ignoring capitals and extra spaces, so "Mercadona" and "mercadona" are one place.

**Upgrading from v1:** the first time v1.1 opens, each wine's shop, price and previous price become its first place, with kind `shop`. Nothing else changes. v1 backup files can still be imported.

## 5. Screens

**Find** (changed): Scan button, search box, filters, then the list of wines.
- Filters: place, type, region and "Would buy again". They combine, and they also combine with search.
- Each row shows the name, type, region and verdict. With a place filter on, it shows that place's price.
- The most recently added wines come first.

**Wine** (changed): verdict first, as in v1. Then type and region, scores, places with prices, any friend's recommendation, and a Share button.

**Add/Rate** (changed): adds type, region and place (shop or restaurant).

**Add a shared wine** (new): a preview of what was sent, with an "Add to my wines" button.

## 6. Sharing

**Sending**
1. Tap Share on a wine. A preview shows exactly what will be sent.
2. Optionally type a name ("From Ana"), and choose whether to include the note. The name is remembered on the phone.
3. The phone's own share menu opens (WhatsApp, Messages and so on) with a short text and a link. If the share menu isn't available, offer "Copy link".

**What the link holds:** name, type, region, barcode, one place and price, ratings, and the optional name and note. The data sits after the `#` in the app's own web address, so it isn't sent to the web host. Anyone who has the link can read it. The photo is too big for a link, so it isn't included.

**Receiving**
1. Opening the link shows the preview, even for someone who has never used the app.
2. "Add to my wines" saves it as "Not yet rated", with the friend's opinion shown separately ("Ana would buy this again").
3. If the barcode is already in the log, add the recommendation to the existing wine and leave the user's own ratings alone. With no barcode but the same name, ask whether it's the same wine.

**iPhone limitation:** a link from WhatsApp normally opens in Safari, not in the home-screen app, and the two don't share saved data. A wine added in Safari would not appear in the home-screen app. So:
- When the link opens in a browser on an iPhone, the main button is "Copy for my Wine Log app", with a short line of instruction. "Add here instead" is the second option, for people who use the app in Safari.
- The app has "Add a shared wine" on the Find screen, with a box to paste the link into.
- On Android the link may open the app directly. The paste route works there too.

**Security**
- Treat every shared link as untrusted. Check it against the expected fields, types and lengths before showing anything, and reject links over 4 KB.
- Show all text as plain text, never as code.
- Nothing is saved until the user taps Add.

## 7. Look and feel

- White and near-white backgrounds, dark grey text, plenty of space, thin dividers instead of heavy boxes.
- One accent colour, grape. Solid grape (`#534AB7`) with white text is used only for the main action on each screen. Selected filters use pale grape (`#EEEDFE`) with dark grape text (`#3C3489`).
- Green and red stay reserved for the verdict. The verdict always includes a word and a symbol, so it doesn't rely on colour.
- The phone's own system font, so there's nothing to download. Two weights only.
- Rounded buttons and filter chips, simple line icons, no gradients or heavy shadows.
- Kept from v1: tap targets of at least 44px, one-handed use, readable in a bright shop.

## 8. Barcode auto-fill: test before building

Look up 10 bottles you'd normally buy at openfoodfacts.org by barcode. Count how many return a usable name and type. Build it only if 6 or more do. It would need signal and would send the barcode off the phone, so it would have to be optional.

## 9. Acceptance tests

All v1 tests still apply, except that core test 8 is replaced by test 5 below.

### Core
1. **Upgrade:** open v1.1 on a phone with v1 data. Every wine is still there, with its photo and ratings, and its old shop and price show as its first place.
2. **What do I like in Mercadona:** with the place filter on Mercadona and "Would buy again" on, only wines with Mercadona as a place and buy-again set to yes are listed.
3. **Several places:** a wine saved at Mercadona (€4.50) and Carrefour (€4.95) appears under both filters, each with its own price, and is still one record.
4. **Place names:** adding "mercadona " when "Mercadona" exists uses the existing place.
5. **Price indicator:** €5.00 then €6.50 at the same shop shows "€6.50 ↑". The same price again shows "=". A first price at a different shop, or any restaurant price, shows no indicator.
6. **Share:** tapping Share shows a preview, then opens the phone's share menu. The note is not in the link unless it was switched on.
7. **Receive:** opening a shared link shows the wine. After adding it, the wine is "Not yet rated" and the sender's opinion shows separately under their name.
8. **iPhone paste route:** copy the link from Safari, open the home-screen app, paste it into "Add a shared wine", and the wine is saved in the app.
9. **Offline:** filters work in airplane mode. So does adding a wine from a pasted link.
10. **Backup:** export and import keep types, regions, places and recommendations. A v1 backup also imports correctly.

### Edge cases
1. **Already in the log:** adding a shared wine with a matching barcode keeps the user's own ratings and creates no second record.
2. **Bad link:** a broken, altered or oversized link shows "This link doesn't work" and saves nothing. A wine named `<script>alert(1)</script>` shows as that text and runs nothing.
3. **No results:** a filter with no matches shows "No wines match" and a "Clear filters" button.
4. **Older wines:** wines from v1 with no type or region still appear in the unfiltered list and can be edited to add them.
5. **Share cancelled:** closing the share menu returns to the wine with no error.

### Needs a phone test
- Share from iPhone to Android and from Android to iPhone, through WhatsApp.
- Someone who uses WhatsApp can add a shared wine the first time without help.
