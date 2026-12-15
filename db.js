/* Wine Log — data layer.
 * All IndexedDB access lives in this file. Nothing here talks to the network.
 *
 * Record shape, v1.1 (one per wine):
 *   id              string   (generated)
 *   barcode         string | null
 *   name            string   (required)
 *   type            "red" | "white" | "rosé" | "sparkling" | null  (null only for wines from v1)
 *   region          string   ("" if not given)
 *   photo           Blob | null     (label photo, ~150 KB JPEG)
 *   dateAdded       string   (ISO 8601)
 *   taste           1–5 | null
 *   value           1–5 | null
 *   buyAgain        "yes" | "no" | null
 *   note            string   ("" if not given)
 *   places          [{ name, kind: "shop" | "restaurant", price, previousPrice }]
 *   recommendations [{ from, taste, value, buyAgain, note, placeName, price, dateReceived }]
 *
 * v1 records had shop, price and previousPrice instead of type, region, places and
 * recommendations. They are upgraded once, when v1.1 first opens the database.
 */
(function () {
  'use strict';

  const DB_NAME = 'wine-log';
  const DB_VERSION = 2;
  const STORE = 'wines';

  const TYPES = ['red', 'white', 'rosé', 'sparkling'];
  const KINDS = ['shop', 'restaurant'];
  const FIELDS = ['id', 'barcode', 'name', 'type', 'region', 'photo', 'dateAdded', 'taste',
    'value', 'buyAgain', 'note', 'places', 'recommendations'];
  const V1_FIELDS = ['id', 'barcode', 'name', 'shop', 'price', 'previousPrice', 'photo',
    'dateAdded', 'taste', 'value', 'buyAgain', 'note'];
  const PLACE_FIELDS = ['name', 'kind', 'price', 'previousPrice'];
  const REC_FIELDS = ['from', 'taste', 'value', 'buyAgain', 'note', 'placeName', 'price', 'dateReceived'];
  const MAX_PLACES = 50;
  const MAX_RECS = 50;
  const UNKNOWN_SHOP = 'Unknown shop';

  const EXPORT_FORMAT = 'wine-log-backup';
  const EXPORT_VERSION = 2;
  const MAX_IMPORT_WINES = 10000;
  const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

  let dbPromise = null;

  /* ---------- Small helpers ---------- */

  // "  mercadona  " → "mercadona"; used to treat place/region names as the same.
  function cleanName(s) { return String(s === null || s === undefined ? '' : s).trim().replace(/\s+/g, ' '); }
  function nameKey(s) { return cleanName(s).toLocaleLowerCase(); }

  function normalizeBarcode(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).replace(/\s+/g, '');
    if (s === '') return null;
    if (/^\d{12}$/.test(s)) return '0' + s; // UPC-A stored in its EAN-13 form
    return s;
  }

  function isRating(v) { return v === null || (Number.isInteger(v) && v >= 1 && v <= 5); }
  function isPrice(v) { return v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000); }
  function isText(v, max) { return typeof v === 'string' && v.length <= max; }
  function isBarcode(v) { return v === null || (typeof v === 'string' && /^[\x21-\x7E]{1,64}$/.test(v)); }
  function isDate(v) { return typeof v === 'string' && !isNaN(Date.parse(v)); }
  function exactKeys(obj, fields) {
    const keys = Object.keys(obj);
    return keys.length === fields.length && fields.every((k) => k in obj);
  }

  function newId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- Upgrade from v1 ----------
   * Never throws: a v1 record's shop, price and previous price become its first place
   * (kind "shop"); type is left empty, region blank, no recommendations. Everything
   * else, including the photo Blob and ratings, is carried over unchanged. */
  function migrateV1(old) {
    const price = isPrice(old.price) && old.price !== undefined ? old.price : null;
    const prev = isPrice(old.previousPrice) && old.previousPrice !== undefined ? old.previousPrice : null;
    const shop = cleanName(typeof old.shop === 'string' ? old.shop : '').slice(0, 100);
    const places = [];
    if (shop || price !== null || prev !== null) {
      places.push({ name: shop || UNKNOWN_SHOP, kind: 'shop', price, previousPrice: prev });
    }
    return {
      id: old.id,
      barcode: old.barcode === undefined ? null : old.barcode,
      name: old.name,
      type: null,
      region: '',
      photo: old.photo === undefined ? null : old.photo,
      dateAdded: old.dateAdded,
      taste: old.taste === undefined ? null : old.taste,
      value: old.value === undefined ? null : old.value,
      buyAgain: old.buyAgain === undefined ? null : old.buyAgain,
      note: typeof old.note === 'string' ? old.note : '',
      places,
      recommendations: []
    };
  }

  function isV1Record(r) { return r && typeof r === 'object' && !('places' in r); }

  /* ---------- Open / upgrade ---------- */

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('This browser cannot store data (IndexedDB is unavailable).'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        const tx = req.transaction;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          // Wines with barcode === null are not indexed, so "unique" only applies to real barcodes.
          store.createIndex('barcode', 'barcode', { unique: true });
        }
        if (event.oldVersion >= 1 && event.oldVersion < 2) {
          // All in the upgrade transaction: if anything fails, the upgrade is rolled
          // back and the v1 data stays exactly as it was.
          tx.objectStore(STORE).openCursor().onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) return;
            if (isV1Record(cursor.value)) cursor.update(migrateV1(cursor.value));
            cursor.continue();
          };
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error || new Error('Could not open your wine log.')); };
      req.onblocked = () => reject(new Error('Wine Log is open somewhere else (another tab or an older copy). Close it and try again.'));
    });
    return dbPromise;
  }

  function promisify(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
      tx.onerror = () => { /* onabort follows */ };
    });
  }

  /* ---------- Validation ---------- */

  function validatePlace(p, i) {
    const where = `Place ${i + 1}`;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return [`${where} is not valid`];
    if (!exactKeys(p, PLACE_FIELDS)) return [`${where} has the wrong fields`];
    const e = [];
    if (typeof p.name !== 'string' || cleanName(p.name).length < 1 || p.name.length > 100) e.push(`${where} needs a name (max 100 characters)`);
    if (!KINDS.includes(p.kind)) e.push(`${where} must be a shop or a restaurant`);
    if (!isPrice(p.price)) e.push(`${where} has an invalid price`);
    if (!isPrice(p.previousPrice)) e.push(`${where} has an invalid previous price`);
    return e;
  }

  function validateRec(r, i) {
    const where = `Recommendation ${i + 1}`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return [`${where} is not valid`];
    if (!exactKeys(r, REC_FIELDS)) return [`${where} has the wrong fields`];
    const e = [];
    if (!isText(r.from, 50)) e.push(`${where}: invalid name`);
    if (!isRating(r.taste) || !isRating(r.value)) e.push(`${where}: ratings must be whole numbers from 1 to 5`);
    if (r.buyAgain !== null && r.buyAgain !== 'yes' && r.buyAgain !== 'no') e.push(`${where}: buy again must be yes or no`);
    if (!isText(r.note, 1000)) e.push(`${where}: invalid note`);
    if (!isText(r.placeName, 100)) e.push(`${where}: invalid place`);
    if (!isPrice(r.price)) e.push(`${where}: invalid price`);
    if (!isDate(r.dateReceived)) e.push(`${where}: invalid date`);
    return e;
  }

  /* Validate a complete v1.1 record. Returns error strings (empty = valid). */
  function validate(w) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) return ['Record is not an object'];
    const errors = [];
    for (const k of Object.keys(w)) if (!FIELDS.includes(k)) errors.push(`Unknown field "${k}"`);
    for (const k of FIELDS) if (!(k in w)) errors.push(`Missing field "${k}"`);
    if (errors.length) return errors;

    if (typeof w.id !== 'string' || w.id.length < 1 || w.id.length > 100) errors.push('Invalid id');
    if (!isBarcode(w.barcode)) errors.push('Invalid barcode');
    if (typeof w.name !== 'string' || w.name.trim().length < 1 || w.name.length > 200) errors.push('Name is required (max 200 characters)');
    if (w.type !== null && !TYPES.includes(w.type)) errors.push('Type must be red, white, rosé or sparkling');
    if (!isText(w.region, 100)) errors.push('Invalid region (max 100 characters)');
    if (w.photo !== null && !(w.photo instanceof Blob)) errors.push('Invalid photo');
    if (!isDate(w.dateAdded)) errors.push('Invalid date added');
    if (!isRating(w.taste)) errors.push('Taste must be a whole number from 1 to 5');
    if (!isRating(w.value)) errors.push('Value must be a whole number from 1 to 5');
    if (w.buyAgain !== null && w.buyAgain !== 'yes' && w.buyAgain !== 'no') errors.push('Buy again must be yes or no');
    if (!isText(w.note, 1000)) errors.push('Invalid note (max 1000 characters)');

    if (!Array.isArray(w.places) || w.places.length > MAX_PLACES) errors.push('Invalid places');
    else {
      const seen = new Set();
      w.places.forEach((p, i) => {
        errors.push(...validatePlace(p, i));
        if (p && typeof p.name === 'string') {
          const k = nameKey(p.name);
          if (seen.has(k)) errors.push(`“${cleanName(p.name)}” is listed twice`);
          seen.add(k);
        }
      });
    }
    if (!Array.isArray(w.recommendations) || w.recommendations.length > MAX_RECS) errors.push('Invalid recommendations');
    else w.recommendations.forEach((r, i) => errors.push(...validateRec(r, i)));
    return errors;
  }

  /* The v1 rules, used only to check v1 backup files before upgrading them. */
  function validateV1(w) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) return ['Record is not an object'];
    if (!exactKeys(w, V1_FIELDS)) return ['Record has the wrong fields'];
    const e = [];
    if (typeof w.id !== 'string' || w.id.length < 1 || w.id.length > 100) e.push('Invalid id');
    if (!isBarcode(w.barcode)) e.push('Invalid barcode');
    if (typeof w.name !== 'string' || w.name.trim().length < 1 || w.name.length > 200) e.push('Name is required');
    if (!isText(w.shop, 100)) e.push('Invalid shop');
    if (!isPrice(w.price) || !isPrice(w.previousPrice)) e.push('Invalid price');
    if (w.photo !== null && !(w.photo instanceof Blob)) e.push('Invalid photo');
    if (!isDate(w.dateAdded)) e.push('Invalid date added');
    if (!isRating(w.taste) || !isRating(w.value)) e.push('Ratings must be whole numbers from 1 to 5');
    if (w.buyAgain !== null && w.buyAgain !== 'yes' && w.buyAgain !== 'no') e.push('Buy again must be yes or no');
    if (!isText(w.note, 1000)) e.push('Invalid note');
    return e;
  }

  /* ---------- CRUD ---------- */

  async function getAll() {
    const db = await open();
    return promisify(db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
  }

  async function get(id) {
    const db = await open();
    const res = await promisify(db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
    return res || null;
  }

  async function getByBarcode(code) {
    const b = normalizeBarcode(code);
    if (!b) return null;
    const db = await open();
    const res = await promisify(db.transaction(STORE, 'readonly').objectStore(STORE).index('barcode').get(b));
    return res || null;
  }

  async function count() {
    const db = await open();
    return promisify(db.transaction(STORE, 'readonly').objectStore(STORE).count());
  }

  /* Save (insert or update). Throws an Error with .validation = [...] if invalid,
   * or .duplicateId if the barcode already belongs to another wine. */
  async function save(wine) {
    const rec = Object.assign({}, wine);
    if (!rec.id) rec.id = newId();
    if (!rec.dateAdded) rec.dateAdded = new Date().toISOString();
    rec.barcode = normalizeBarcode(rec.barcode);
    const errors = validate(rec);
    if (errors.length) {
      const e = new Error(errors.join('. '));
      e.validation = errors;
      throw e;
    }
    if (rec.barcode) {
      const other = await getByBarcode(rec.barcode);
      if (other && other.id !== rec.id) {
        const e = new Error('A wine with this barcode is already in your log.');
        e.duplicateId = other.id;
        throw e;
      }
    }
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(rec);
    await txDone(tx);
    return rec;
  }

  async function remove(id) {
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    await txDone(tx);
  }

  /* Replace every record in one transaction; on any failure nothing changes. */
  async function replaceAll(wines) {
    const db = await open();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.clear();
    for (const w of wines) store.put(w);
    await txDone(tx);
  }

  /* ---------- Backup ---------- */

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  function dataURLToBlob(str) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]*={0,2})$/.exec(str);
    if (!m) throw new Error('photo is not a valid image');
    const bin = atob(m[2]);
    if (bin.length > MAX_PHOTO_BYTES) throw new Error('photo is too large');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] });
  }

  async function exportJSON() {
    const wines = await getAll();
    const out = [];
    for (const w of wines) {
      const copy = {};
      for (const k of FIELDS) copy[k] = w[k];
      copy.photo = w.photo ? await blobToDataURL(w.photo) : null;
      out.push(copy);
    }
    return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), wines: out });
  }

  /* Parse and fully validate a backup (v1 or v1.1 format). Returns records ready to
   * store, or throws an Error with a readable message. Nothing is written here. */
  function parseImport(text) {
    let data;
    try { data = JSON.parse(text); } catch (_) {
      throw new Error('This file is not a valid Wine Log backup (it is not valid JSON).');
    }
    if (!data || typeof data !== 'object' || data.format !== EXPORT_FORMAT || !Array.isArray(data.wines)) {
      throw new Error('This file is not a Wine Log backup.');
    }
    if (data.version !== 1 && data.version !== 2) throw new Error('This backup was made by a different version of Wine Log.');
    if (data.wines.length > MAX_IMPORT_WINES) throw new Error('This backup has too many records.');

    const ids = new Set();
    const barcodes = new Set();
    return data.wines.map((raw, i) => {
      const where = `Wine ${i + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${where}: not a valid record.`);
      let rec = Object.assign({}, raw);
      if (typeof rec.photo === 'string') {
        try { rec.photo = dataURLToBlob(rec.photo); } catch (e) { throw new Error(`${where}: ${e.message}.`); }
      } else if ('photo' in rec && rec.photo !== null) {
        throw new Error(`${where}: photo is not a valid image.`);
      }
      if (typeof rec.barcode === 'string') rec.barcode = normalizeBarcode(rec.barcode);
      if (data.version === 1) {
        const v1errors = validateV1(rec);
        if (v1errors.length) throw new Error(`${where}: ${v1errors[0]}.`);
        rec = migrateV1(rec);
      } else if (typeof rec.type === 'string') {
        rec.type = rec.type.normalize('NFC');
      }
      const errors = validate(rec);
      if (errors.length) throw new Error(`${where}: ${errors[0]}.`);
      if (ids.has(rec.id)) throw new Error(`${where}: duplicate id.`);
      ids.add(rec.id);
      if (rec.barcode) {
        if (barcodes.has(rec.barcode)) throw new Error(`${where}: duplicate barcode ${rec.barcode}.`);
        barcodes.add(rec.barcode);
      }
      return rec;
    });
  }

  window.WineDB = {
    TYPES, KINDS, FIELDS, open, getAll, get, getByBarcode, count, save, remove, replaceAll,
    validate, normalizeBarcode, cleanName, nameKey, isPrice, isRating, migrateV1,
    exportJSON, parseImport
  };
})();
