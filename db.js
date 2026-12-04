/* Wine Log — data layer.
 * All IndexedDB access lives in this file. Nothing here talks to the network.
 *
 * Record shape (one per wine):
 *   id            string   (generated)
 *   barcode       string | null
 *   name          string   (required)
 *   shop          string   ("" if not given)
 *   price         number | null   (current/latest price, in euros)
 *   previousPrice number | null   (price before the latest purchase)
 *   photo         Blob | null     (label photo, ~150 KB JPEG)
 *   dateAdded     string   (ISO 8601)
 *   taste         1–5 | null
 *   value         1–5 | null
 *   buyAgain      "yes" | "no" | null
 *   note          string   ("" if not given)
 */
(function () {
  'use strict';

  const DB_NAME = 'wine-log';
  const DB_VERSION = 1;
  const STORE = 'wines';
  const FIELDS = ['id', 'barcode', 'name', 'shop', 'price', 'previousPrice', 'photo',
    'dateAdded', 'taste', 'value', 'buyAgain', 'note'];
  const EXPORT_FORMAT = 'wine-log-backup';
  const EXPORT_VERSION = 1;
  const MAX_IMPORT_WINES = 10000;
  const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('This browser cannot store data (IndexedDB is unavailable).'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          // Records with barcode === null are simply not indexed, so "unique"
          // only applies to wines that actually have a barcode.
          store.createIndex('barcode', 'barcode', { unique: true });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
      req.onblocked = () => reject(new Error('Close other Wine Log tabs and try again.'));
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

  /* ---------- Helpers ---------- */

  function newId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  // Barcodes: strip spaces; a 12-digit UPC-A is stored as its 13-digit EAN form,
  // so the same bottle matches whichever way a scanner reports it.
  function normalizeBarcode(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).replace(/\s+/g, '');
    if (s === '') return null;
    if (/^\d{12}$/.test(s)) return '0' + s;
    return s;
  }

  function isRating(v) { return v === null || (Number.isInteger(v) && v >= 1 && v <= 5); }
  function isPrice(v) { return v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000); }

  /* Validate a complete record. Returns an array of error strings (empty = valid).
   * Used for every save and for every imported record. */
  function validate(w) {
    const errors = [];
    if (!w || typeof w !== 'object' || Array.isArray(w)) return ['Record is not an object'];
    const keys = Object.keys(w);
    for (const k of keys) if (!FIELDS.includes(k)) errors.push(`Unknown field "${k}"`);
    for (const k of FIELDS) if (!(k in w)) errors.push(`Missing field "${k}"`);
    if (errors.length) return errors;

    if (typeof w.id !== 'string' || w.id.length < 1 || w.id.length > 100) errors.push('Invalid id');
    if (w.barcode !== null && (typeof w.barcode !== 'string' || !/^[\x21-\x7E]{1,64}$/.test(w.barcode))) errors.push('Invalid barcode');
    if (typeof w.name !== 'string' || w.name.trim().length < 1 || w.name.length > 200) errors.push('Name is required (max 200 characters)');
    if (typeof w.shop !== 'string' || w.shop.length > 100) errors.push('Invalid shop (max 100 characters)');
    if (!isPrice(w.price)) errors.push('Invalid price');
    if (!isPrice(w.previousPrice)) errors.push('Invalid previous price');
    if (w.photo !== null && !(w.photo instanceof Blob)) errors.push('Invalid photo');
    if (typeof w.dateAdded !== 'string' || isNaN(Date.parse(w.dateAdded))) errors.push('Invalid date added');
    if (!isRating(w.taste)) errors.push('Taste must be a whole number from 1 to 5');
    if (!isRating(w.value)) errors.push('Value must be a whole number from 1 to 5');
    if (w.buyAgain !== null && w.buyAgain !== 'yes' && w.buyAgain !== 'no') errors.push('Buy again must be yes or no');
    if (typeof w.note !== 'string' || w.note.length > 1000) errors.push('Invalid note (max 1000 characters)');
    return errors;
  }

  /* ---------- CRUD ---------- */

  async function getAll() {
    const db = await open();
    const tx = db.transaction(STORE, 'readonly');
    const all = await promisify(tx.objectStore(STORE).getAll());
    return all;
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

  /* Save (insert or update) a record. Throws an Error with .validation = [...] if invalid,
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

  /* Replace every record in one transaction. If anything fails the transaction
   * aborts and the existing data is left exactly as it was. */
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
    return JSON.stringify({
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      wines: out
    });
  }

  /* Parse and fully validate a backup file's text. Returns an array of records
   * ready to store. Throws an Error with a readable message on any problem;
   * nothing is written to the database here. */
  function parseImport(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error('This file is not a valid Wine Log backup (it is not valid JSON).');
    }
    if (!data || typeof data !== 'object' || data.format !== EXPORT_FORMAT || !Array.isArray(data.wines)) {
      throw new Error('This file is not a Wine Log backup.');
    }
    if (data.version !== EXPORT_VERSION) {
      throw new Error('This backup was made by a different version of Wine Log.');
    }
    if (data.wines.length > MAX_IMPORT_WINES) throw new Error('This backup has too many records.');

    const ids = new Set();
    const barcodes = new Set();
    const result = [];
    data.wines.forEach((raw, i) => {
      const where = `Wine ${i + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${where}: not a valid record.`);
      const rec = Object.assign({}, raw);
      if (typeof rec.photo === 'string') {
        try { rec.photo = dataURLToBlob(rec.photo); } catch (e) { throw new Error(`${where}: ${e.message}.`); }
      } else if (rec.photo !== null && 'photo' in rec) {
        throw new Error(`${where}: photo is not a valid image.`);
      }
      if (typeof rec.barcode === 'string') rec.barcode = normalizeBarcode(rec.barcode);
      const errors = validate(rec);
      if (errors.length) throw new Error(`${where}: ${errors[0]}.`);
      if (ids.has(rec.id)) throw new Error(`${where}: duplicate id.`);
      ids.add(rec.id);
      if (rec.barcode) {
        if (barcodes.has(rec.barcode)) throw new Error(`${where}: duplicate barcode ${rec.barcode}.`);
        barcodes.add(rec.barcode);
      }
      result.push(rec);
    });
    return result;
  }

  window.WineDB = {
    FIELDS, open, getAll, get, getByBarcode, count, save, remove, replaceAll,
    validate, normalizeBarcode, exportJSON, parseImport
  };
})();
