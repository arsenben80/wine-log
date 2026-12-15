/* Wine Log — sharing a single wine as a link.
 *
 * The wine is packed into the part of the link after "#", e.g.
 *   https://<you>.github.io/wine-log/#/r/<data>
 * Browsers never send the part after "#" to the web host, so the data only travels
 * inside the message the user sends. Anyone holding the link can read it.
 *
 * Every incoming link is treated as untrusted: size, characters, encoding, fields,
 * types and lengths are all checked before anything is shown.
 */
(function () {
  'use strict';

  const ROUTE = '#/r/';
  const MAX_LINK_BYTES = 4096;
  const NOTE_MAX = 300;   // keeps every possible link under the 4 KB limit
  const TYPES = ['red', 'white', 'rosé', 'sparkling'];

  // Short keys keep links small. All except n (name) and v (version) are optional.
  const SPEC = {
    v: (x) => x === 1,
    n: (x) => typeof x === 'string' && x.trim().length >= 1 && x.length <= 200 && !/[\u0000-\u001F\u007F]/.test(x),
    t: (x) => TYPES.includes(x),
    r: (x) => plain(x, 100),
    b: (x) => typeof x === 'string' && /^[\x21-\x7E]{1,64}$/.test(x),
    pn: (x) => plain(x, 100),
    pp: (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 100000 && Math.round(x * 100) === x * 100,
    ta: (x) => Number.isInteger(x) && x >= 1 && x <= 5,
    va: (x) => Number.isInteger(x) && x >= 1 && x <= 5,
    ba: (x) => x === 'yes' || x === 'no',
    f: (x) => plain(x, 50),
    no: (x) => typeof x === 'string' && x.length >= 1 && x.length <= NOTE_MAX && !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(x)
  };

  function plain(x, max) {
    return typeof x === 'string' && x.trim().length >= 1 && x.length <= max && !/[\u0000-\u001F\u007F]/.test(x);
  }

  function linkError() { return new Error('This link doesn’t work'); }

  /* ---------- base64url of UTF-8 ---------- */

  function encodeToken(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeToken(token) {
    const b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '==='.slice((b64.length + 3) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  /* ---------- Validation ---------- */

  function check(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw linkError();
    for (const [k, val] of Object.entries(obj)) {
      if (!Object.prototype.hasOwnProperty.call(SPEC, k) || !SPEC[k](val)) throw linkError();
    }
    if (obj.v !== 1 || !('n' in obj)) throw linkError();
    if ('pp' in obj && !('pn' in obj)) throw linkError();
    return obj;
  }

  /* ---------- Building a link ---------- */

  /* opts: { from, includeNote, place } where place is one of wine.places or null. */
  function buildPayload(wine, opts) {
    const p = { v: 1, n: wine.name.trim() };
    if (wine.type) p.t = wine.type;
    if (wine.region && wine.region.trim()) p.r = wine.region.trim();
    if (wine.barcode) p.b = wine.barcode;
    if (opts.place) {
      p.pn = opts.place.name.trim();
      if (opts.place.price !== null) p.pp = opts.place.price;
    }
    if (wine.taste !== null) p.ta = wine.taste;
    if (wine.value !== null) p.va = wine.value;
    if (wine.buyAgain) p.ba = wine.buyAgain;
    const from = (opts.from || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    if (from) p.f = from;
    if (opts.includeNote && wine.note && wine.note.trim()) {
      const note = wine.note.trim().replace(/\r\n?/g, '\n');
      p.no = note.length > NOTE_MAX ? note.slice(0, NOTE_MAX - 1) + '…' : note;
    }
    return check(p);
  }

  function linkFor(payload) {
    const base = location.origin + location.pathname;
    return base + ROUTE + encodeToken(payload);
  }

  /* ---------- Reading a link ---------- */

  /* Pull the data out of whatever was pasted: a full link, a whole WhatsApp message
   * containing the link, or just the data part. Returns null if none is found. */
  function extractToken(text) {
    if (typeof text !== 'string') return null;
    const m = /#\/r\/([A-Za-z0-9_-]+)/.exec(text);
    if (m) return m[1];
    const t = text.trim();
    return /^[A-Za-z0-9_-]{8,}$/.test(t) ? t : null;
  }

  /* Validate and decode. Throws "This link doesn't work" on any problem. */
  function parseToken(token) {
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_LINK_BYTES) throw linkError();
    if (!/^[A-Za-z0-9_-]+$/.test(token)) throw linkError();
    let obj;
    try { obj = JSON.parse(decodeToken(token)); } catch (_) { throw linkError(); }
    if (obj && typeof obj.t === 'string') obj.t = obj.t.normalize('NFC');
    return check(obj);
  }

  function parseText(text) {
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_LINK_BYTES * 2) throw linkError();
    const token = extractToken(text);
    if (!token) throw linkError();
    return { token, payload: parseToken(token) };
  }

  window.Share = { ROUTE, MAX_LINK_BYTES, NOTE_MAX, buildPayload, linkFor, extractToken, parseToken, parseText, encodeToken };
})();
