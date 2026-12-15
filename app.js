/* Wine Log v1.1 — app screens and routing.
 * Security rule: user-entered, imported and shared text is only ever put on the page
 * via text nodes / textContent (see el()). Never innerHTML.
 */
(function () {
  'use strict';

  const DB = window.WineDB;
  const view = document.getElementById('view');
  const titleEl = document.getElementById('title');
  const backBtn = document.getElementById('back');
  const backupLink = document.getElementById('backup-link');

  const PHOTO_TARGET_BYTES = 150 * 1024;
  const PHOTO_MAX_SIDE = 1024;
  const FROM_KEY = 'wineLog.shareFrom';

  const TYPE_LABELS = { red: 'Red', white: 'White', 'rosé': 'Rosé', sparkling: 'Sparkling' };
  const STARTER_REGIONS = [
    'Rioja', 'Ribera del Duero', 'Rueda', 'Rías Baixas', 'Priorat', 'Penedès', 'Toro', 'Jumilla',
    'La Mancha', 'Valdepeñas', 'Navarra', 'Somontano', 'Bierzo', 'Utiel-Requena', 'Valencia',
    'Jerez', 'Cava', 'Champagne', 'Prosecco', 'Crémant', 'Bordeaux', 'Burgundy', 'Beaujolais',
    'Côtes du Rhône', 'Loire', 'Alsace', 'Languedoc', 'Provence', 'Chianti', 'Montepulciano',
    'Valpolicella', 'Piedmont', 'Sicily', 'Douro', 'Alentejo', 'Vinho Verde', 'Mosel', 'Rheingau',
    'Marlborough', 'Mendoza', 'Central Valley', 'Barossa', 'Napa Valley', 'Stellenbosch'
  ];

  let objectURLs = [];        // revoked whenever the screen changes
  let inAppNavigations = 0;   // so "Back" only uses history when we came from inside the app
  let searchQuery = '';       // remembered while the app is open
  const filters = { place: '', type: '', region: '', buyAgain: false };

  /* ---------- Safe DOM helpers ---------- */

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'innerHTML' || k === 'outerHTML') throw new Error('innerHTML is not allowed');
        if (k === 'class') node.className = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k in node && k !== 'list') node[k] = v;
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  // Simple line icons, drawn from fixed path data (never from user text).
  const ICONS = {
    scan: ['M3 7V5a2 2 0 0 1 2-2h2', 'M17 3h2a2 2 0 0 1 2 2v2', 'M21 17v2a2 2 0 0 1-2 2h-2', 'M7 21H5a2 2 0 0 1-2-2v-2', 'M7 8v8', 'M10.5 8v8', 'M14 8v8', 'M17 8v8'],
    plus: ['M12 5v14', 'M5 12h14'],
    share: ['M12 3v12', 'M8 7l4-4 4 4', 'M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7'],
    camera: ['M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
    shop: ['M5 8h14l-1.2 12H6.2L5 8z', 'M9 8V6a3 3 0 0 1 6 0v2'],
    restaurant: ['M6 3v7a2 2 0 0 0 4 0V3', 'M8 10v11', 'M17 21V3c-2 1-3 4-3 7 0 2 1 3 3 3'],
    link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
    chevron: ['M6 9l6 6 6-6'],
    friend: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21c0-4 3.6-7 8-7s8 3 8 7']
  };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name]) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  function photoURL(blob) {
    const url = URL.createObjectURL(blob);
    objectURLs.push(url);
    return url;
  }

  function releaseURLs() {
    objectURLs.forEach((u) => URL.revokeObjectURL(u));
    objectURLs = [];
  }

  /* ---------- Formatting & rules ---------- */

  const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
  function fmtPrice(p) { return p === null || p === undefined ? '' : money.format(p); }

  // Price indicator: same place only, shops only, needs an earlier price at that place.
  function priceTrend(place) {
    if (!place || place.kind !== 'shop' || place.price === null || place.previousPrice === null) return null;
    const now = Math.round(place.price * 100);
    const before = Math.round(place.previousPrice * 100);
    if (now > before) return { sym: '↑', words: 'up from' };
    if (now < before) return { sym: '↓', words: 'down from' };
    return { sym: '=', words: 'same as' };
  }

  function priceNode(place) {
    const wrap = el('span', { class: 'place-price' });
    if (place.price === null) { wrap.append(el('span', { class: 'muted' }, 'no price')); return wrap; }
    wrap.append(el('span', { class: 'price-now' }, fmtPrice(place.price)));
    const t = priceTrend(place);
    if (t) wrap.append(' ', el('span', { class: 'trend', 'aria-label': `${t.words} ${fmtPrice(place.previousPrice)}` }, t.sym));
    return wrap;
  }

  function parsePrice(str) {
    const s = String(str || '').trim().replace(/[€\s]/g, '').replace(',', '.');
    if (s === '') return { ok: true, value: null };
    if (!/^\d{1,6}(\.\d{0,2})?$/.test(s)) return { ok: false };
    return { ok: true, value: Math.round(parseFloat(s) * 100) / 100 };
  }

  function fmtDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function isUnrated(w) { return w.taste === null && w.value === null && w.buyAgain === null; }

  function verdict(w) {
    if (w.buyAgain === 'yes') return { cls: 'yes', text: 'Buy again ✓' };
    if (w.buyAgain === 'no') return { cls: 'no', text: 'Don’t buy ✗' };
    if (isUnrated(w)) return { cls: 'none', text: 'Not yet rated' };
    return { cls: 'none', text: 'No buy-again verdict yet' };
  }

  function typeRegion(type, region) {
    return [type ? TYPE_LABELS[type] : '', region || ''].filter(Boolean).join(' · ');
  }

  function opinionLine(from, buyAgain) {
    const who = from || 'Your friend';
    if (buyAgain === 'yes') return `${who} would buy this again ✓`;
    if (buyAgain === 'no') return `${who} wouldn’t buy this again ✗`;
    return `${who} hasn’t said whether they’d buy it again`;
  }

  function fold(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  // Places across the whole log, keyed by name ignoring capitals and extra spaces.
  // The first spelling saved wins, so "mercadona " becomes the existing "Mercadona".
  function knownPlaces(wines) {
    const map = new Map();
    const sorted = wines.slice().sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
    for (const w of sorted) for (const p of w.places) {
      const k = DB.nameKey(p.name);
      if (!map.has(k)) map.set(k, { name: DB.cleanName(p.name), kind: p.kind });
    }
    return map;
  }

  function knownRegions(wines) {
    const map = new Map();
    const sorted = wines.slice().sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
    for (const w of sorted) if (w.region) {
      const k = DB.nameKey(w.region);
      if (!map.has(k)) map.set(k, DB.cleanName(w.region));
    }
    return map;
  }

  function canonicalRegion(input, wines) {
    const name = DB.cleanName(input);
    if (!name) return '';
    const k = DB.nameKey(name);
    const mine = knownRegions(wines).get(k);
    if (mine) return mine;
    const starter = STARTER_REGIONS.find((r) => DB.nameKey(r) === k);
    return starter || name;
  }

  function regionSuggestions(wines) {
    const map = knownRegions(wines);
    for (const r of STARTER_REGIONS) if (!map.has(DB.nameKey(r))) map.set(DB.nameKey(r), r);
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }

  function isIOSBrowser() {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const standalone = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    return ios && !standalone;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { /* fall back below */ }
    const ta = el('textarea', { readOnly: true, class: 'visually-hidden' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  /* ---------- Toast ---------- */

  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
  }

  /* ---------- Navigation ---------- */

  function go(hash, replace) {
    if (replace) location.replace(hash);
    else location.hash = hash;
  }

  function goBack(fallback) {
    if (inAppNavigations > 0) history.back();
    else go(fallback || '#/', true);
  }

  backBtn.addEventListener('click', () => goBack('#/'));

  function parseRoute() {
    const raw = location.hash.replace(/^#/, '') || '/';
    const [path, query] = raw.split('?');
    const parts = path.split('/').filter(Boolean).map((p) => {
      try { return decodeURIComponent(p); } catch (_) { return p; }
    });
    return { parts, params: new URLSearchParams(query || '') };
  }

  function setChrome(title, showBack) {
    titleEl.textContent = title;
    document.title = title === 'Wine Log' ? 'Wine Log' : title + ' · Wine Log';
    backBtn.hidden = !showBack;
    backupLink.hidden = showBack;
  }

  async function render() {
    closeScanner();
    releaseURLs();
    const { parts, params } = parseRoute();
    let screen;
    try {
      if (parts.length === 0) screen = await renderFind();
      else if (parts[0] === 'wine' && parts[1]) screen = await renderWine(parts[1]);
      else if (parts[0] === 'notfound' && parts[1]) screen = await renderNotFound(parts[1]);
      else if (parts[0] === 'add') screen = await renderForm(null, params);
      else if (parts[0] === 'edit' && parts[1]) screen = await renderForm(parts[1], params);
      else if (parts[0] === 'share' && parts[1]) screen = await renderShare(parts[1]);
      else if (parts[0] === 'r') screen = await renderReceive(parts[1] || '');
      else if (parts[0] === 'receive') screen = await renderPaste();
      else if (parts[0] === 'backup') screen = await renderBackup();
      else { go('#/', true); return; }
    } catch (err) {
      console.error(err);
      setChrome('Wine Log', true);
      screen = el('section', { class: 'screen' },
        el('p', { class: 'error-box' }, 'Something went wrong: ' + (err && err.message ? err.message : 'unknown error')));
    }
    if (screen) {
      view.replaceChildren(screen);
      window.scrollTo(0, 0);
    }
  }

  window.addEventListener('hashchange', () => { inAppNavigations++; render(); });

  /* ---------- Scanner overlay ---------- */

  const scannerEl = document.getElementById('scanner');
  const scannerVideo = document.getElementById('scanner-video');
  const scannerWrap = scannerEl.querySelector('.scanner-video-wrap');
  const scannerStatus = document.getElementById('scanner-status');
  const scannerError = document.getElementById('scanner-error');
  const scannerErrorMsg = document.getElementById('scanner-error-msg');
  const scannerManual = document.getElementById('scanner-manual');
  const scannerCode = document.getElementById('scanner-code');
  let scanCallback = null;

  function openScanner(onCode) {
    scanCallback = onCode;
    scannerEl.hidden = false;
    document.body.classList.add('no-scroll');
    scannerError.hidden = true;
    scannerWrap.hidden = false;
    scannerStatus.textContent = 'Starting camera…';
    scannerCode.value = '';
    window.Scanner.start(scannerVideo, (code) => {
      if (navigator.vibrate) navigator.vibrate(60);
      finishScan(code);
    }).then(() => {
      scannerStatus.textContent = 'Point the camera at the barcode';
    }).catch((err) => {
      scannerWrap.hidden = true;
      scannerError.hidden = false;
      if (err.kind === 'denied') scannerErrorMsg.textContent = 'Camera access is turned off for Wine Log.';
      else if (err.kind === 'nocamera') scannerErrorMsg.textContent = 'No camera was found on this device.';
      else scannerErrorMsg.textContent = 'The camera could not be started. ' + (err.message || '');
    });
  }

  function finishScan(raw) {
    const code = DB.normalizeBarcode(raw);
    const cb = scanCallback;
    closeScanner();
    if (code && cb) cb(code);
  }

  function closeScanner() {
    window.Scanner.stop();
    scannerVideo.srcObject = null;
    scannerEl.hidden = true;
    document.body.classList.remove('no-scroll');
    scanCallback = null;
  }

  scannerManual.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = DB.normalizeBarcode(scannerCode.value);
    if (!code || !/^[\x21-\x7E]{1,64}$/.test(code)) {
      toast('Please type the numbers under the barcode.');
      return;
    }
    finishScan(code);
  });
  document.getElementById('scanner-cancel').addEventListener('click', closeScanner);
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeScanner(); });

  async function lookupScanned(code) {
    const wine = await DB.getByBarcode(code);
    if (wine) go('#/wine/' + encodeURIComponent(wine.id));
    else go('#/notfound/' + encodeURIComponent(code));
  }

  async function lookupScannedReplace(code) {
    const wine = await DB.getByBarcode(code);
    go(wine ? '#/wine/' + encodeURIComponent(wine.id) : '#/notfound/' + encodeURIComponent(code), true);
  }

  /* ---------- Shared bits ---------- */

  function thumb(w) {
    if (w.photo) return el('img', { class: 'thumb', src: photoURL(w.photo), alt: '' });
    return el('div', { class: 'thumb thumb-empty', 'aria-hidden': 'true' }, '🍷');
  }

  function verdictChip(w) {
    if (w.buyAgain === 'yes') return el('span', { class: 'vchip vchip-yes' }, 'Buy again ✓');
    if (w.buyAgain === 'no') return el('span', { class: 'vchip vchip-no' }, 'Don’t buy ✗');
    return el('span', { class: 'vchip vchip-none' }, 'Not rated');
  }

  function datalist(id, values) {
    return el('datalist', { id }, values.map((v) => el('option', { value: v })));
  }

  function segRadio(name, value, text, checked, extraClass) {
    return el('label', { class: 'seg-opt' + (extraClass ? ' ' + extraClass : '') },
      el('input', { type: 'radio', name, value, checked }),
      el('span', null, text));
  }

  /* ---------- Screen: Find ---------- */

  async function renderFind() {
    setChrome('Wine Log', false);
    const wines = await DB.getAll();
    const places = knownPlaces(wines);
    const regions = knownRegions(wines);
    if (filters.place && !places.has(filters.place)) filters.place = '';
    if (filters.region && !regions.has(filters.region)) filters.region = '';

    const filterBar = el('div', { class: 'filters', role: 'group', 'aria-label': 'Filters' });
    const results = el('div', { class: 'results', 'aria-live': 'polite' });
    const search = el('input', {
      type: 'search', class: 'search', placeholder: 'Search by name', value: searchQuery,
      autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'search', 'aria-label': 'Search wines by name'
    });

    const anyFilter = () => !!(filters.place || filters.type || filters.region || filters.buyAgain);
    const redraw = () => { drawFilters(); drawResults(); };

    function chipSelect(label, current, options, onChange) {
      const sel = el('select', { 'aria-label': label });
      sel.append(el('option', { value: '' }, 'All'));
      for (const o of options) sel.append(el('option', { value: o.value }, o.text));
      sel.value = current;
      sel.addEventListener('change', () => onChange(sel.value));
      const chosen = options.find((o) => o.value === current);
      return el('label', { class: 'chip chip-select' + (current ? ' is-on' : '') },
        el('span', null, chosen ? chosen.short || chosen.text : label), icon('chevron'), sel);
    }

    function toggleChip(text, on, onClick) {
      return el('button', { type: 'button', class: 'chip' + (on ? ' is-on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: onClick }, text);
    }

    function drawFilters() {
      filterBar.replaceChildren();
      if (wines.length === 0) return;
      const placeOpts = Array.from(places.entries())
        .map(([k, p]) => ({ value: k, text: p.kind === 'restaurant' ? `${p.name} (restaurant)` : p.name, short: p.name }))
        .sort((a, b) => a.short.localeCompare(b.short));
      const regionOpts = Array.from(regions.entries()).map(([k, r]) => ({ value: k, text: r })).sort((a, b) => a.text.localeCompare(b.text));
      if (placeOpts.length) filterBar.append(chipSelect('Place', filters.place, placeOpts, (v) => { filters.place = v; redraw(); }));
      if (regionOpts.length) filterBar.append(chipSelect('Region', filters.region, regionOpts, (v) => { filters.region = v; redraw(); }));
      filterBar.append(toggleChip('Would buy again ✓', filters.buyAgain, () => { filters.buyAgain = !filters.buyAgain; redraw(); }));
      for (const t of DB.TYPES) {
        filterBar.append(toggleChip(TYPE_LABELS[t], filters.type === t, () => { filters.type = filters.type === t ? '' : t; redraw(); }));
      }
      if (anyFilter()) filterBar.append(el('button', { type: 'button', class: 'chip chip-clear', onclick: clearAll }, 'Clear'));
    }

    function clearAll() {
      filters.place = ''; filters.type = ''; filters.region = ''; filters.buyAgain = false;
      searchQuery = ''; search.value = '';
      redraw();
    }

    function matches(w, q) {
      if (q && !fold(w.name).includes(q)) return false;
      if (filters.type && w.type !== filters.type) return false;
      if (filters.region && DB.nameKey(w.region) !== filters.region) return false;
      if (filters.place && !w.places.some((p) => DB.nameKey(p.name) === filters.place)) return false;
      if (filters.buyAgain && w.buyAgain !== 'yes') return false;
      return true;
    }

    function drawResults() {
      const q = fold(searchQuery.trim());
      results.replaceChildren();
      if (wines.length === 0) {
        if (q) results.append(el('p', { class: 'empty-title' }, 'No matches'));
        results.append(el('div', { class: 'empty' },
          el('p', { class: 'empty-title' }, 'No wines yet'),
          el('p', { class: 'muted' }, 'Scan a bottle or add your first wine.'),
          el('a', { class: 'btn btn-primary', href: '#/add' }, icon('plus'), 'Add a wine'),
          el('a', { class: 'btn btn-block', href: '#/receive' }, icon('link'), 'Add a shared wine')));
        return;
      }
      const list = wines.filter((w) => matches(w, q)).sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
      if (list.length === 0) {
        if (anyFilter()) {
          results.append(el('div', { class: 'empty' },
            el('p', { class: 'empty-title' }, 'No wines match'),
            el('button', { type: 'button', class: 'btn', onclick: clearAll }, 'Clear filters')));
        } else {
          const p = new URLSearchParams({ name: searchQuery.trim() });
          results.append(el('div', { class: 'empty' },
            el('p', { class: 'empty-title' }, 'No matches'),
            el('a', { class: 'btn', href: '#/add?' + p.toString() }, icon('plus'), 'Add “' + searchQuery.trim() + '”')));
        }
        return;
      }
      results.append(el('p', { class: 'list-heading' },
        list.length === wines.length ? `${wines.length} wine${wines.length === 1 ? '' : 's'}` : `${list.length} of ${wines.length} wines`));
      const ul = el('ul', { class: 'wine-list' });
      for (const w of list) {
        const meta = typeRegion(w.type, w.region);
        const atPlace = filters.place ? w.places.find((p) => DB.nameKey(p.name) === filters.place) : null;
        ul.append(el('li', null,
          el('a', { class: 'wine-row', href: '#/wine/' + encodeURIComponent(w.id) },
            thumb(w),
            el('span', { class: 'wine-row-text' },
              el('span', { class: 'wine-row-name' }, w.name),
              meta ? el('span', { class: 'wine-row-sub' }, meta) : null,
              atPlace ? el('span', { class: 'wine-row-sub' }, priceNode(atPlace), ' at ', atPlace.name) : null),
            verdictChip(w))));
      }
      results.append(ul);
      results.append(el('a', { class: 'btn btn-quiet btn-block', href: '#/receive' }, icon('link'), 'Add a shared wine'));
    }

    search.addEventListener('input', () => { searchQuery = search.value; drawResults(); });
    redraw();

    return el('section', { class: 'screen screen-find' },
      search,
      filterBar,
      results,
      el('div', { class: 'actionbar' },
        el('button', { type: 'button', class: 'btn btn-primary btn-scan', onclick: () => openScanner(lookupScanned) }, icon('scan'), 'Scan barcode'),
        el('a', { class: 'btn btn-add', href: '#/add', 'aria-label': 'Add a wine' }, icon('plus'), 'Add')));
  }

  /* ---------- Screen: Not in log ---------- */

  async function renderNotFound(code) {
    const existing = await DB.getByBarcode(code);
    if (existing) { go('#/wine/' + encodeURIComponent(existing.id), true); return null; }
    setChrome('Not found', true);
    const p = new URLSearchParams({ barcode: code });
    return el('section', { class: 'screen' },
      el('div', { class: 'notfound' },
        el('p', { class: 'notfound-title' }, 'Not in your log yet'),
        el('p', { class: 'muted' }, 'Barcode ', el('span', { class: 'mono' }, code)),
        el('a', { class: 'btn btn-primary btn-block btn-big', href: '#/add?' + p.toString() }, icon('plus'), 'Add this wine'),
        el('button', { type: 'button', class: 'btn btn-block', onclick: () => openScanner(lookupScannedReplace) }, icon('scan'), 'Scan again'),
        el('a', { class: 'btn btn-block btn-quiet', href: '#/' }, 'Search by name')));
  }

  /* ---------- Screen: Wine (verdict card) ---------- */

  function scoreRow(label, n) {
    return el('div', { class: 'score' },
      el('span', { class: 'score-label' }, label),
      n ? el('span', { class: 'score-dots', 'aria-hidden': 'true' }, '●'.repeat(n) + '○'.repeat(5 - n)) : null,
      el('span', { class: 'score-num' }, n ? `${n}/5` : 'not rated'));
  }

  function placeRowView(p) {
    return el('li', { class: 'place-row' },
      icon(p.kind === 'restaurant' ? 'restaurant' : 'shop'),
      el('span', { class: 'place-name' }, p.name, p.kind === 'restaurant' ? el('span', { class: 'muted' }, ' · restaurant') : null),
      priceNode(p),
      priceTrend(p) ? el('span', { class: 'price-was' }, `was ${fmtPrice(p.previousPrice)}`) : null);
  }

  /* The friend's opinion block. `o` has from, taste, value, buyAgain, note, placeName, price. */
  function opinionView(o, extra) {
    const scores = [];
    if (o.taste !== null) scores.push(`Taste ${o.taste}/5`);
    if (o.value !== null) scores.push(`Value ${o.value}/5`);
    const where = o.placeName ? (o.price !== null ? `${fmtPrice(o.price)} at ${o.placeName}` : `Bought at ${o.placeName}`) : '';
    return el('div', { class: 'opinion' },
      el('p', { class: 'opinion-head' }, icon('friend'), opinionLine(o.from, o.buyAgain)),
      scores.length ? el('p', { class: 'opinion-line' }, scores.join(' · ')) : null,
      where ? el('p', { class: 'opinion-line' }, where) : null,
      o.note ? el('p', { class: 'opinion-note' }, '“' + o.note + '”') : null,
      extra || null);
  }

  async function renderWine(id) {
    const w = await DB.get(id);
    if (!w) {
      setChrome('Wine Log', true);
      return el('section', { class: 'screen' },
        el('p', { class: 'error-box' }, 'This wine is no longer in your log.'),
        el('a', { class: 'btn btn-block', href: '#/' }, 'Back to search'));
    }
    setChrome('Wine', true);
    const v = verdict(w);
    const meta = typeRegion(w.type, w.region);

    const placesSection = el('section', { class: 'card-section' }, el('h3', null, 'Where'));
    if (w.places.length) placesSection.append(el('ul', { class: 'place-list' }, w.places.map(placeRowView)));
    else placesSection.append(el('p', { class: 'muted' }, 'No places yet'));

    const recSection = w.recommendations.length
      ? el('section', { class: 'card-section' }, el('h3', null, 'From friends'),
        w.recommendations.map((r) => opinionView(r, el('p', { class: 'opinion-date' }, 'Received ' + fmtDate(r.dateReceived)))))
      : null;

    const details = el('dl', { class: 'details' });
    if (w.barcode) details.append(el('dt', null, 'Barcode'), el('dd', null, w.barcode));
    details.append(el('dt', null, 'Added'), el('dd', null, fmtDate(w.dateAdded)));

    const againForm = buildBoughtAgainForm(w);

    const card = el('article', { class: 'card' },
      el('div', { class: 'verdict verdict-' + v.cls, role: 'status' }, v.text),
      w.photo
        ? el('img', { class: 'card-photo', src: photoURL(w.photo), alt: 'Label photo of ' + w.name })
        : null,
      el('h2', { class: 'card-name' }, w.name),
      meta ? el('p', { class: 'card-meta' }, meta)
        : el('p', { class: 'card-meta muted' }, 'Type and region not set — tap Edit to add them'),
      el('div', { class: 'scores' }, scoreRow('Taste', w.taste), scoreRow('Value', w.value)),
      placesSection,
      recSection,
      w.note ? el('section', { class: 'card-section' }, el('h3', null, 'My note'), el('p', { class: 'note' }, w.note)) : null,
      details);

    return el('section', { class: 'screen screen-wine' },
      card,
      el('div', { class: 'card-actions' },
        el('a', { class: 'btn btn-primary btn-block', href: '#/edit/' + encodeURIComponent(w.id) },
          isUnrated(w) ? 'Rate this wine' : 'Edit rating / details'),
        el('button', { type: 'button', class: 'btn btn-block', onclick: () => { againForm.hidden = false; againForm.querySelector('input').focus(); } }, 'I bought it again'),
        againForm,
        el('a', { class: 'btn btn-block', href: '#/share/' + encodeURIComponent(w.id) }, icon('share'), 'Share'),
        el('button', {
          type: 'button', class: 'btn btn-block btn-quiet',
          onclick: async () => {
            if (!confirm('Delete “' + w.name + '” from your log? This cannot be undone.')) return;
            await DB.remove(w.id);
            toast('Wine deleted');
            go('#/', true);
          }
        }, 'Delete wine')));
  }

  function buildBoughtAgainForm(w) {
    const first = w.places[0] || null;
    const placeIn = el('input', { type: 'text', id: 'again-place', list: 'again-places', maxLength: 100, autocomplete: 'off', autocapitalize: 'words', value: first ? first.name : '', placeholder: 'e.g. Mercadona' });
    const priceIn = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: 'again-price', placeholder: 'e.g. 6.50' });
    const kindSeg = el('div', { class: 'seg seg-wide' },
      segRadio('again-kind', 'shop', 'Shop', !first || first.kind === 'shop'),
      segRadio('again-kind', 'restaurant', 'Restaurant', !!first && first.kind === 'restaurant'));
    const list = el('datalist', { id: 'again-places' });
    const err = el('p', { class: 'field-error', hidden: true });
    const form = el('form', { class: 'again-form', hidden: true },
      el('p', { class: 'muted' }, 'At the same shop, the current price becomes the “was” price.'),
      el('label', { htmlFor: 'again-place' }, 'Where'), placeIn, list, kindSeg,
      el('label', { htmlFor: 'again-price' }, 'Price (€)'), priceIn,
      err,
      el('div', { class: 'row' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save'),
        el('button', { type: 'button', class: 'btn', onclick: () => { form.hidden = true; } }, 'Cancel')));

    let known = new Map();
    DB.getAll().then((all) => {
      known = knownPlaces(all);
      const names = [...w.places.map((p) => p.name)];
      for (const p of known.values()) if (!names.some((n) => DB.nameKey(n) === DB.nameKey(p.name))) names.push(p.name);
      list.replaceChildren(...names.map((n) => el('option', { value: n })));
    });
    placeIn.addEventListener('change', () => {
      const k = DB.nameKey(placeIn.value);
      const mine = w.places.find((p) => DB.nameKey(p.name) === k) || known.get(k);
      if (mine) form.elements['again-kind'].value = mine.kind;
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const name = DB.cleanName(placeIn.value);
      const p = parsePrice(priceIn.value);
      if (!name) { err.textContent = 'Enter where you bought or drank it.'; err.hidden = false; return; }
      if (!p.ok || p.value === null) { err.textContent = 'Enter a price, e.g. 6.50'; err.hidden = false; return; }
      const fresh = await DB.get(w.id);
      if (!fresh) return;
      const kind = form.elements['again-kind'].value || 'shop';
      const k = DB.nameKey(name);
      const idx = fresh.places.findIndex((pl) => DB.nameKey(pl.name) === k);
      let place;
      if (idx >= 0) {
        place = fresh.places.splice(idx, 1)[0];
        place = { name: place.name, kind, price: p.value, previousPrice: place.price };
      } else {
        const canon = known.get(k);
        place = { name: canon ? canon.name : name, kind, price: p.value, previousPrice: null };
      }
      fresh.places.unshift(place); // most recent purchase first
      try {
        await DB.save(fresh);
        toast('Price saved');
        render();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    return form;
  }

  /* ---------- Screen: Add / Rate (form) ---------- */

  function ratingGroup(name, legend, current) {
    const opts = el('div', { class: 'seg' });
    for (let i = 1; i <= 5; i++) opts.append(segRadio(name, String(i), String(i), current === i));
    opts.append(segRadio(name, '', '–', current === null, 'seg-clear'));
    return el('fieldset', { class: 'rating' }, el('legend', null, legend), opts);
  }

  function buyAgainGroup(current) {
    return el('fieldset', { class: 'rating' }, el('legend', null, 'Would you buy it again?'),
      el('div', { class: 'seg seg-wide' },
        segRadio('buyAgain', 'yes', 'Yes ✓', current === 'yes', 'seg-yes'),
        segRadio('buyAgain', 'no', 'No ✗', current === 'no', 'seg-no'),
        segRadio('buyAgain', '', 'Not sure yet', current === null, 'seg-clear')));
  }

  function typeGroup(current, required) {
    return el('fieldset', { class: 'rating' },
      el('legend', null, required ? 'Type *' : 'Type'),
      el('div', { class: 'seg seg-wide seg-types' },
        DB.TYPES.map((t) => segRadio('type', t, TYPE_LABELS[t], current === t))));
  }

  /* Editable list of places (shop or restaurant + price). */
  function placesEditor(initial, known) {
    const rowsEl = el('div', { class: 'places-editor' });
    const rows = [];
    let n = 0;

    function addRow(place, focus) {
      const id = 'pl' + (n++);
      const nameIn = el('input', { type: 'text', id: id + '-name', list: 'place-list', maxLength: 100, autocomplete: 'off', autocapitalize: 'words', value: place ? place.name : '', placeholder: 'e.g. Mercadona' });
      const priceIn = el('input', { type: 'text', id: id + '-price', inputmode: 'decimal', autocomplete: 'off', value: place && place.price !== null ? place.price.toFixed(2) : '', placeholder: 'e.g. 6.50' });
      const kindName = id + '-kind';
      const kindSeg = el('div', { class: 'seg seg-wide' },
        segRadio(kindName, 'shop', 'Shop', !place || place.kind === 'shop'),
        segRadio(kindName, 'restaurant', 'Restaurant', !!place && place.kind === 'restaurant'));
      const node = el('div', { class: 'place-edit' },
        el('div', { class: 'row' },
          el('label', { htmlFor: id + '-name', class: 'visually-hidden' }, 'Shop or restaurant'), nameIn,
          el('button', { type: 'button', class: 'btn btn-icon', 'aria-label': 'Remove this place', onclick: () => { node.remove(); rows.splice(rows.indexOf(row), 1); } }, '✕')),
        el('div', { class: 'row place-edit-2' },
          kindSeg,
          el('label', { htmlFor: id + '-price', class: 'visually-hidden' }, 'Price in euros'),
          el('span', { class: 'price-field' }, el('span', { class: 'price-prefix', 'aria-hidden': 'true' }, '€'), priceIn)));
      nameIn.addEventListener('change', () => {
        const k = known.get(DB.nameKey(nameIn.value));
        if (k) kindSeg.querySelector(`input[value="${k.kind}"]`).checked = true;
      });
      const row = {
        original: place || null,
        read() {
          const radio = kindSeg.querySelector('input:checked');
          return { name: DB.cleanName(nameIn.value), priceText: priceIn.value.trim(), kind: radio ? radio.value : 'shop', nameIn, priceIn };
        }
      };
      rows.push(row);
      rowsEl.append(node);
      if (focus) nameIn.focus();
    }

    (initial.length ? initial : [null]).forEach((p) => addRow(p));

    const node = el('div', null, rowsEl,
      el('button', { type: 'button', class: 'btn btn-quiet', onclick: () => addRow(null, true) }, icon('plus'), 'Add another place'));

    function read() {
      const out = [];
      const seen = new Set();
      for (const row of rows) {
        const r = row.read();
        if (!r.name && !r.priceText) continue;
        if (!r.name) return { error: 'Enter the shop or restaurant for each price.', focus: r.nameIn };
        const price = parsePrice(r.priceText);
        if (!price.ok) return { error: 'Price should be a number, e.g. 6.50', focus: r.priceIn };
        const k = DB.nameKey(r.name);
        if (seen.has(k)) return { error: `“${r.name}” is listed twice.`, focus: r.nameIn };
        seen.add(k);
        const canon = known.get(k);
        const keepPrev = row.original && DB.nameKey(row.original.name) === k;
        out.push({ name: canon ? canon.name : r.name, kind: r.kind, price: price.value, previousPrice: keepPrev ? row.original.previousPrice : null });
      }
      return { places: out };
    }
    return { node, read };
  }

  async function shrinkPhoto(file) {
    let source;
    try {
      source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (_) {
      source = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as a photo.')); };
        img.src = url;
      });
    }
    const sw = source.width;
    const sh = source.height;
    let side = PHOTO_MAX_SIDE;
    let best = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, side / Math.max(sw, sh));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(sw * scale));
      c.height = Math.max(1, Math.round(sh * scale));
      c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
      for (const q of [0.8, 0.7, 0.6, 0.5]) {
        const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        if (!blob) continue;
        best = blob;
        if (blob.size <= PHOTO_TARGET_BYTES) { if (source.close) source.close(); return blob; }
      }
      side = Math.round(side * 0.75);
    }
    if (source.close) source.close();
    if (!best) throw new Error('That photo could not be processed.');
    return best;
  }

  async function renderForm(id, params) {
    const editing = id ? await DB.get(id) : null;
    if (id && !editing) { go('#/', true); return null; }
    setChrome(editing ? (isUnrated(editing) ? 'Rate wine' : 'Edit wine') : 'Add a wine', true);

    const all = await DB.getAll();
    const known = knownPlaces(all);

    const start = editing || {
      barcode: DB.normalizeBarcode(params.get('barcode')), name: params.get('name') || '', type: null, region: '',
      photo: null, taste: null, value: null, buyAgain: null, note: '', places: []
    };
    let photo = start.photo || null;
    let photoBusy = false;

    const errBox = el('div', { class: 'error-box', hidden: true, role: 'alert' });
    const showErr = (msg) => { errBox.textContent = msg; errBox.hidden = !msg; if (msg) errBox.scrollIntoView({ block: 'center' }); };

    // Barcode
    const barcodeIn = el('input', { type: 'text', id: 'f-barcode', name: 'barcode', inputmode: 'numeric', autocomplete: 'off', maxLength: 64, value: start.barcode || '', placeholder: 'Scan or leave blank' });
    const barcodeNote = el('p', { class: 'field-note', hidden: true });

    async function checkBarcode() {
      const code = DB.normalizeBarcode(barcodeIn.value);
      barcodeNote.hidden = true;
      barcodeNote.replaceChildren();
      if (!code) return;
      const other = await DB.getByBarcode(code);
      if (other && (!editing || other.id !== editing.id)) {
        barcodeNote.append('This barcode is already in your log: ',
          el('a', { href: '#/wine/' + encodeURIComponent(other.id) }, other.name));
        barcodeNote.hidden = false;
      }
    }
    barcodeIn.addEventListener('change', checkBarcode);

    const scanBtn = el('button', {
      type: 'button', class: 'btn', 'aria-label': 'Scan barcode', onclick: () => openScanner(async (code) => {
        const other = await DB.getByBarcode(code);
        if (other && (!editing || other.id !== editing.id)) {
          if (editing) { toast('That barcode belongs to “' + other.name + '”.'); return; }
          toast('Already in your log — here it is.');
          go('#/wine/' + encodeURIComponent(other.id), true);
          return;
        }
        barcodeIn.value = code;
        checkBarcode();
      })
    }, icon('scan'), 'Scan');

    // Photo
    const photoInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', id: 'f-photo' });
    const photoPreview = el('div', { class: 'photo-preview' });
    const photoBtnLabel = el('span', null, '');
    const photoBtn = el('label', { class: 'btn btn-block', htmlFor: 'f-photo' }, icon('camera'), photoBtnLabel);
    const removePhotoBtn = el('button', { type: 'button', class: 'btn btn-quiet', onclick: () => { photo = null; drawPhoto(); } }, 'Remove');

    function drawPhoto() {
      photoPreview.replaceChildren();
      if (photoBusy) photoPreview.append(el('p', { class: 'muted' }, 'Processing photo…'));
      else if (photo) photoPreview.append(el('img', { src: photoURL(photo), alt: 'Label photo' }));
      photoBtnLabel.textContent = photo ? 'Retake photo' : 'Take label photo';
      removePhotoBtn.hidden = !photo || photoBusy;
    }
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files && photoInput.files[0];
      photoInput.value = '';
      if (!file) return;
      photoBusy = true; saveBtn.disabled = true; drawPhoto();
      try { photo = await shrinkPhoto(file); } catch (e) { showErr(e.message || 'That photo could not be used.'); }
      photoBusy = false; saveBtn.disabled = false; drawPhoto();
    });

    const nameIn = el('input', { type: 'text', id: 'f-name', name: 'name', required: true, maxLength: 200, autocomplete: 'off', autocapitalize: 'words', value: start.name || '', placeholder: 'e.g. Viña Pomal Reserva 2019' });
    const regionIn = el('input', { type: 'text', id: 'f-region', name: 'region', maxLength: 100, autocomplete: 'off', autocapitalize: 'words', value: start.region || '', list: 'region-list', placeholder: 'e.g. Rioja' });
    const places = placesEditor(editing ? editing.places : [], known);
    const noteIn = el('textarea', { id: 'f-note', name: 'note', maxLength: 1000, rows: 3, placeholder: 'Optional — e.g. great with pasta' });
    noteIn.value = start.note || '';

    const saveBtn = el('button', { type: 'submit', class: 'btn btn-primary btn-block btn-big' }, editing ? 'Save changes' : 'Save wine');
    const typeRequired = !editing || editing.type !== null;

    const form = el('form', { class: 'wine-form', novalidate: true },
      errBox,
      el('div', { class: 'field' },
        el('label', { htmlFor: 'f-barcode' }, 'Barcode'),
        el('div', { class: 'row' }, barcodeIn, scanBtn),
        barcodeNote),
      el('div', { class: 'field' },
        el('span', { class: 'label' }, 'Label photo'),
        photoInput, photoPreview, el('div', { class: 'row' }, photoBtn, removePhotoBtn)),
      el('div', { class: 'field' }, el('label', { htmlFor: 'f-name' }, 'Name *'), nameIn),
      typeGroup(start.type, typeRequired),
      el('div', { class: 'field' }, el('label', { htmlFor: 'f-region' }, 'Region'), regionIn, datalist('region-list', regionSuggestions(all))),
      el('div', { class: 'field' },
        el('span', { class: 'label' }, 'Where did you buy or drink it?'),
        places.node,
        datalist('place-list', Array.from(known.values()).map((p) => p.name).sort((a, b) => a.localeCompare(b)))),
      el('h3', { class: 'section-heading' }, 'Rating ', el('span', { class: 'muted' }, '(optional — you can rate it later)')),
      ratingGroup('taste', 'Taste', start.taste),
      ratingGroup('value', 'Value for money', start.value),
      buyAgainGroup(start.buyAgain),
      el('div', { class: 'field' }, el('label', { htmlFor: 'f-note' }, 'My note'), noteIn),
      el('div', { class: 'form-actions' }, saveBtn));

    drawPhoto();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (photoBusy) return;
      showErr('');
      const name = nameIn.value.trim();
      if (!name) { showErr('Please enter the wine’s name.'); nameIn.focus(); return; }
      const type = form.elements.type.value || null;
      if (!type && typeRequired) { showErr('Choose the type: red, white, rosé or sparkling.'); return; }
      const pl = places.read();
      if (pl.error) { showErr(pl.error); if (pl.focus) pl.focus.focus(); return; }
      const readRating = (n) => { const v = form.elements[n].value; return v === '' ? null : parseInt(v, 10); };

      const rec = editing ? Object.assign({}, editing) : {
        id: null, dateAdded: new Date().toISOString(), recommendations: []
      };
      Object.assign(rec, {
        barcode: DB.normalizeBarcode(barcodeIn.value),
        name,
        type,
        region: canonicalRegion(regionIn.value, all.filter((w) => !editing || w.id !== editing.id)),
        photo,
        taste: readRating('taste'),
        value: readRating('value'),
        buyAgain: form.elements.buyAgain.value || null,
        note: noteIn.value.trim(),
        places: pl.places
      });
      saveBtn.disabled = true;
      try {
        const saved = await DB.save(rec);
        requestPersistence();
        toast(editing ? 'Saved' : 'Wine saved');
        go('#/wine/' + encodeURIComponent(saved.id), true);
      } catch (ex) {
        saveBtn.disabled = false;
        if (ex.duplicateId && !editing) {
          toast('Already in your log — here it is.');
          go('#/wine/' + encodeURIComponent(ex.duplicateId), true);
        } else showErr(ex.duplicateId ? ex.message : 'Could not save: ' + ex.message);
      }
    });

    return el('section', { class: 'screen screen-form' }, form);
  }

  /* ---------- Shared wine preview (used when sending and receiving) ---------- */

  function payloadCard(p) {
    const meta = typeRegion(p.t, p.r);
    const opinion = {
      from: p.f || '', taste: p.ta === undefined ? null : p.ta, value: p.va === undefined ? null : p.va,
      buyAgain: p.ba || null, note: p.no || '', placeName: p.pn || '', price: p.pp === undefined ? null : p.pp
    };
    return el('article', { class: 'card share-card' },
      el('h2', { class: 'card-name' }, p.n),
      meta ? el('p', { class: 'card-meta' }, meta) : null,
      p.b ? el('p', { class: 'muted small' }, 'Barcode ', el('span', { class: 'mono' }, p.b)) : null,
      opinionView(opinion));
  }

  /* ---------- Screen: Share a wine ---------- */

  async function renderShare(id) {
    const w = await DB.get(id);
    if (!w) { go('#/', true); return null; }
    setChrome('Share', true);

    let savedFrom = '';
    try { savedFrom = localStorage.getItem(FROM_KEY) || ''; } catch (_) { /* private mode */ }
    const fromIn = el('input', { type: 'text', id: 's-from', maxLength: 50, autocomplete: 'off', autocapitalize: 'words', value: savedFrom, placeholder: 'e.g. Ana' });
    const noteBox = el('input', { type: 'checkbox', id: 's-note' });
    const placeSel = el('select', { id: 's-place', class: 'select' },
      w.places.map((p, i) => el('option', { value: String(i) }, p.price !== null ? `${p.name} — ${fmtPrice(p.price)}` : p.name)),
      el('option', { value: '' }, 'Don’t include a place'));
    const preview = el('div', { class: 'share-preview' });
    const linkOut = el('input', { type: 'text', readOnly: true, class: 'link-out', 'aria-label': 'Link to share' });
    let link = '';
    let payload = null;

    function update() {
      const place = placeSel.value === '' ? null : w.places[Number(placeSel.value)] || null;
      payload = window.Share.buildPayload(w, { from: fromIn.value, includeNote: noteBox.checked, place });
      link = window.Share.linkFor(payload);
      linkOut.value = link;
      preview.replaceChildren(payloadCard(payload));
    }
    [fromIn, noteBox, placeSel].forEach((x) => x.addEventListener(x === fromIn ? 'input' : 'change', update));
    update();

    function rememberFrom() {
      try { localStorage.setItem(FROM_KEY, DB.cleanName(fromIn.value)); } catch (_) { /* ignore */ }
    }

    function shareText() {
      const who = payload.f ? `${payload.f} recommends` : 'A wine for you:';
      let line = `${who} “${payload.n}”`;
      if (payload.ba === 'yes') line += ' — would buy again ✓';
      if (payload.ba === 'no') line += ' — wouldn’t buy again ✗';
      return line + '. Open it in Wine Log:';
    }

    async function doCopy() {
      rememberFrom();
      if (await copyText(link)) toast('Link copied');
      else { linkOut.hidden = false; linkOut.select(); toast('Select the link and copy it'); }
    }

    const canShare = typeof navigator.share === 'function';
    const actions = el('div', { class: 'card-actions' });
    if (canShare) {
      actions.append(el('button', {
        type: 'button', class: 'btn btn-primary btn-block btn-big', onclick: async () => {
          rememberFrom();
          try {
            await navigator.share({ title: 'Wine Log: ' + payload.n, text: shareText(), url: link });
            toast('Shared');
            goBack('#/wine/' + encodeURIComponent(w.id));
          } catch (e) {
            // Share menu closed (or unavailable): quietly go back to the wine.
            if (e && e.name === 'AbortError') goBack('#/wine/' + encodeURIComponent(w.id));
            else doCopy();
          }
        }
      }, icon('share'), 'Share…'));
      actions.append(el('button', { type: 'button', class: 'btn btn-block', onclick: doCopy }, icon('link'), 'Copy link'));
    } else {
      actions.append(el('button', { type: 'button', class: 'btn btn-primary btn-block btn-big', onclick: doCopy }, icon('link'), 'Copy link'));
    }
    linkOut.hidden = true;

    return el('section', { class: 'screen screen-share' },
      el('div', { class: 'field' }, el('label', { htmlFor: 's-from' }, 'Your name (optional)'), fromIn),
      w.places.length ? el('div', { class: 'field' }, el('label', { htmlFor: 's-place' }, 'Place and price to include'), placeSel) : null,
      w.note ? el('label', { class: 'check' }, noteBox, el('span', null, 'Include my note')) : null,
      el('p', { class: 'list-heading' }, 'Exactly what will be sent'),
      preview,
      el('p', { class: 'muted small' }, 'The photo isn’t included. Anyone who has the link can read it.'),
      actions,
      linkOut);
  }

  /* ---------- Screen: Receive a shared wine ---------- */

  function badLinkScreen() {
    setChrome('Shared wine', true);
    return el('section', { class: 'screen' },
      el('div', { class: 'notfound' },
        el('p', { class: 'notfound-title' }, 'This link doesn’t work'),
        el('p', { class: 'muted' }, 'It may have been cut off or changed. Ask your friend to send it again. Nothing was saved.'),
        el('a', { class: 'btn btn-block', href: '#/receive' }, 'Paste a link'),
        el('a', { class: 'btn btn-block btn-quiet', href: '#/' }, 'Go to my wines')));
  }

  function recFromPayload(p) {
    return {
      from: p.f || '', taste: p.ta === undefined ? null : p.ta, value: p.va === undefined ? null : p.va,
      buyAgain: p.ba || null, note: p.no || '', placeName: p.pn || '', price: p.pp === undefined ? null : p.pp,
      dateReceived: new Date().toISOString()
    };
  }

  function sameRec(a, b) {
    return ['from', 'taste', 'value', 'buyAgain', 'note', 'placeName', 'price'].every((k) => a[k] === b[k]);
  }

  async function addOpinionTo(wine, rec) {
    const fresh = await DB.get(wine.id);
    if (fresh.recommendations.some((r) => sameRec(r, rec))) {
      toast('You’ve already added this');
    } else {
      if (fresh.recommendations.length >= 50) fresh.recommendations.shift();
      fresh.recommendations.push(rec);
      await DB.save(fresh);
      toast('Added to your wine');
    }
    go('#/wine/' + encodeURIComponent(fresh.id), true);
  }

  async function addAsNewWine(p, rec, all) {
    const saved = await DB.save({
      id: null, barcode: p.b || null, name: p.n.trim(), type: p.t || null,
      region: canonicalRegion(p.r || '', all), photo: null, dateAdded: new Date().toISOString(),
      taste: null, value: null, buyAgain: null, note: '', places: [], recommendations: [rec]
    });
    requestPersistence();
    toast('Added to your wines');
    go('#/wine/' + encodeURIComponent(saved.id), true);
  }

  async function renderReceive(token) {
    if (location.href.length > window.Share.MAX_LINK_BYTES) return badLinkScreen();
    let p;
    try { p = window.Share.parseToken(token); } catch (_) { return badLinkScreen(); }
    setChrome('Shared wine', true);

    const all = await DB.getAll();
    const byBarcode = p.b ? all.find((w) => w.barcode === DB.normalizeBarcode(p.b)) : null;
    const sameName = !p.b ? all.filter((w) => DB.nameKey(w.name) === DB.nameKey(p.n)) : [];
    const status = el('div');

    async function add() {
      const rec = recFromPayload(p);
      try {
        if (byBarcode) return await addOpinionTo(byBarcode, rec);
        if (sameName.length) {
          // No barcode, same name: ask whether it's the same wine.
          status.replaceChildren(el('div', { class: 'confirm-box' },
            el('p', null, sameName.length === 1
              ? `You already have a wine called “${sameName[0].name}”. Is it the same wine?`
              : `You already have wines called “${sameName[0].name}”. Is it one of them?`),
            sameName.map((w) => el('button', { type: 'button', class: 'btn btn-block', onclick: () => addOpinionTo(w, rec) },
              sameName.length === 1 ? 'Yes, same wine' : `Yes — ${typeRegion(w.type, w.region) || 'added ' + fmtDate(w.dateAdded)}`)),
            el('button', { type: 'button', class: 'btn btn-block', onclick: () => addAsNewWine(p, rec, all) }, 'No, add it as a new wine')));
          status.scrollIntoView({ block: 'center' });
          return;
        }
        await addAsNewWine(p, rec, all);
      } catch (e) {
        status.replaceChildren(el('p', { class: 'error-box' }, 'Could not add it: ' + e.message));
      }
    }

    const fullLink = location.origin + location.pathname + window.Share.ROUTE + token;
    const actions = el('div', { class: 'card-actions' });
    const addText = byBarcode ? 'Add their opinion to my wine' : 'Add to my wines';
    if (isIOSBrowser()) {
      actions.append(
        el('button', {
          type: 'button', class: 'btn btn-primary btn-block btn-big', onclick: async () => {
            if (await copyText(fullLink)) toast('Copied — now open Wine Log');
            else toast('Copy the link from the address bar instead');
          }
        }, 'Copy for my Wine Log app'),
        el('p', { class: 'muted small' }, 'Then open Wine Log from your home screen, tap “Add a shared wine” and paste. (Safari and the home-screen app keep separate lists.)'),
        el('button', { type: 'button', class: 'btn btn-block', onclick: add }, 'Add here instead'),
        el('p', { class: 'muted small' }, 'No Wine Log app yet? In Safari tap Share, then “Add to Home Screen”.'));
    } else {
      actions.append(el('button', { type: 'button', class: 'btn btn-primary btn-block btn-big', onclick: add }, icon('plus'), addText));
    }

    return el('section', { class: 'screen screen-receive' },
      el('p', { class: 'list-heading' }, p.f ? `${p.f} shared a wine` : 'A friend shared a wine'),
      payloadCard(p),
      byBarcode ? el('p', { class: 'info-box' }, `It’s already in your log as “${byBarcode.name}”. Their opinion will be added to it; your own rating stays as it is.`) : null,
      el('p', { class: 'muted small' }, 'It will be saved as “Not yet rated”. Their opinion is kept separately from yours.'),
      status,
      actions);
  }

  /* ---------- Screen: Paste a shared link ---------- */

  async function renderPaste() {
    setChrome('Add a shared wine', true);
    const input = el('textarea', { id: 'paste-in', rows: 4, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, placeholder: 'Paste the link (or the whole message) here' });
    const err = el('p', { class: 'error-box', hidden: true, role: 'alert' });
    const form = el('form', { novalidate: true },
      el('p', null, 'Paste the link your friend sent you.'),
      el('label', { htmlFor: 'paste-in', class: 'visually-hidden' }, 'Shared link'),
      input,
      err,
      navigator.clipboard && navigator.clipboard.readText
        ? el('button', {
          type: 'button', class: 'btn btn-block', onclick: async () => {
            try { input.value = await navigator.clipboard.readText(); } catch (_) { input.focus(); }
          }
        }, 'Paste')
        : null,
      el('button', { type: 'submit', class: 'btn btn-primary btn-block btn-big' }, 'Show the wine'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      err.hidden = true;
      try {
        const { token } = window.Share.parseText(input.value);
        go(window.Share.ROUTE + token);
      } catch (_) {
        err.textContent = 'This link doesn’t work. Check you copied all of it.';
        err.hidden = false;
      }
    });
    return el('section', { class: 'screen' }, form);
  }

  /* ---------- Screen: Backup (export / import) ---------- */

  async function renderBackup() {
    setChrome('Backup', true);
    const n = await DB.count();
    const msg = el('div', { class: 'status-box', hidden: true, role: 'status' });
    const show = (text, kind) => { msg.textContent = text; msg.className = kind === 'error' ? 'error-box' : 'ok-box'; msg.hidden = false; };
    const confirmArea = el('div');
    const countEl = el('strong', null, String(n));

    const exportBtn = el('button', {
      type: 'button', class: 'btn btn-primary btn-block', onclick: async () => {
        try {
          const json = await DB.exportJSON();
          const day = new Date().toISOString().slice(0, 10);
          const fname = `wine-log-backup-${day}.json`;
          const file = new File([json], fname, { type: 'application/json' });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({ files: [file], title: 'Wine Log backup' });
              show('Backup ready. Save it somewhere safe (e.g. Files or iCloud Drive).');
              return;
            } catch (e) {
              if (e.name === 'AbortError') return;
            }
          }
          const url = URL.createObjectURL(file);
          const a = el('a', { href: url, download: fname });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          show(`Backup downloaded (${n} wine${n === 1 ? '' : 's'}): ${fname}`);
        } catch (e) {
          show('Export failed: ' + e.message, 'error');
        }
      }
    }, 'Export backup');

    const fileIn = el('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'import-file' });
    fileIn.addEventListener('change', async () => {
      const file = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      confirmArea.replaceChildren();
      if (!file) return;
      if (file.size > 100 * 1024 * 1024) { show('That file is too large to be a Wine Log backup. Nothing was changed.', 'error'); return; }
      let wines;
      try {
        wines = DB.parseImport(await file.text());
      } catch (e) {
        show(e.message + ' Nothing was changed.', 'error');
        return;
      }
      msg.hidden = true;
      const current = await DB.count();
      confirmArea.append(el('div', { class: 'confirm-box' },
        el('p', null, `This backup contains ${wines.length} wine${wines.length === 1 ? '' : 's'}.`),
        el('p', null, current
          ? `Importing will replace the ${current} wine${current === 1 ? '' : 's'} currently on this phone.`
          : 'Your log is empty, so nothing will be overwritten.'),
        el('div', { class: 'row' },
          el('button', {
            type: 'button', class: 'btn btn-primary', onclick: async () => {
              try {
                await DB.replaceAll(wines);
                confirmArea.replaceChildren();
                show(`Imported ${wines.length} wine${wines.length === 1 ? '' : 's'}.`);
                countEl.textContent = String(wines.length);
                requestPersistence();
              } catch (e) {
                show('Import failed: ' + e.message + ' Nothing was changed.', 'error');
              }
            }
          }, current ? 'Replace my data' : 'Import'),
          el('button', { type: 'button', class: 'btn', onclick: () => confirmArea.replaceChildren() }, 'Cancel'))));
    });

    return el('section', { class: 'screen' },
      el('p', null, 'Wines in your log: ', countEl),
      el('p', { class: 'muted' }, 'Your wines are stored only on this phone. Export a backup now and then — it protects you if you lose the phone or the browser clears its data. Backups from Wine Log v1 can be imported too.'),
      exportBtn,
      el('label', { class: 'btn btn-block', htmlFor: 'import-file' }, 'Import backup…'),
      fileIn,
      msg,
      confirmArea);
  }

  /* ---------- Storage persistence & offline ---------- */

  function requestPersistence() {
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persisted().then((p) => { if (!p) navigator.storage.persist(); }).catch(() => {});
    }
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch((e) => console.warn('Service worker failed', e));
    });
  }

  render();
  setTimeout(() => window.Scanner.preload(), 800);
})();
