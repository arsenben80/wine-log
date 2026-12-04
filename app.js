/* Wine Log — app screens and routing.
 * Security rule: user-entered and imported text is only ever put on the page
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

  let objectURLs = [];        // revoked whenever the screen changes
  let inAppNavigations = 0;   // so "Back" only uses history when we came from inside the app
  let searchQuery = '';       // remembered while the app is open

  /* ---------- Safe DOM helper ---------- */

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

  function photoURL(blob) {
    const url = URL.createObjectURL(blob);
    objectURLs.push(url);
    return url;
  }

  function releaseURLs() {
    objectURLs.forEach((u) => URL.revokeObjectURL(u));
    objectURLs = [];
  }

  /* ---------- Formatting ---------- */

  const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
  function fmtPrice(p) { return p === null || p === undefined ? '' : money.format(p); }

  function priceTrend(w) {
    if (w.price === null || w.previousPrice === null) return null;
    const now = Math.round(w.price * 100);
    const before = Math.round(w.previousPrice * 100);
    if (now > before) return { sym: '↑', cls: 'up', words: 'up from' };
    if (now < before) return { sym: '↓', cls: 'down', words: 'down from' };
    return { sym: '=', cls: 'same', words: 'same as' };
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

  function fold(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  /* ---------- Toast ---------- */

  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function toast(msg, kind) {
    toastEl.textContent = msg;
    toastEl.className = 'toast' + (kind ? ' toast-' + kind : '');
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3500);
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
    scannerStatus.hidden = false;
    scannerStatus.textContent = 'Starting camera…';
    scannerWrap.hidden = false;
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
      toast('Please type the numbers under the barcode.', 'error');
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

  /* ---------- Shared bits ---------- */

  function thumb(w) {
    if (w.photo) return el('img', { class: 'thumb', src: photoURL(w.photo), alt: '' });
    return el('div', { class: 'thumb thumb-empty', 'aria-hidden': 'true' }, '🍷');
  }

  function verdictChip(w) {
    const v = verdict(w);
    const short = w.buyAgain === 'yes' ? '✓ Buy again' : w.buyAgain === 'no' ? '✗ Don’t buy' : 'Not rated';
    return el('span', { class: 'chip chip-' + v.cls }, short);
  }

  /* ---------- Screen: Find ---------- */

  async function renderFind() {
    setChrome('Wine Log', false);
    const wines = await DB.getAll();

    const results = el('div', { class: 'results', 'aria-live': 'polite' });
    const search = el('input', {
      type: 'search', class: 'search', placeholder: 'Search by name', value: searchQuery,
      autocomplete: 'off', autocapitalize: 'off', enterkeyhint: 'search',
      'aria-label': 'Search wines by name'
    });

    function drawResults() {
      const q = fold(searchQuery.trim());
      results.replaceChildren();
      if (wines.length === 0) {
        results.append(el('div', { class: 'empty' },
          el('p', { class: 'empty-title' }, 'No wines yet'),
          el('p', null, 'Scan a bottle or add your first wine.'),
          el('a', { class: 'btn btn-primary', href: '#/add' }, '+ Add a wine')));
        if (q) results.prepend(el('p', { class: 'empty-title' }, 'No matches'));
        return;
      }
      let list = wines;
      if (q) list = wines.filter((w) => fold(w.name).includes(q)).sort((a, b) => a.name.localeCompare(b.name));
      else list = wines.slice().sort((a, b) => b.dateAdded.localeCompare(a.dateAdded));
      if (list.length === 0) {
        const p = new URLSearchParams({ name: searchQuery.trim() });
        results.append(el('div', { class: 'empty' },
          el('p', { class: 'empty-title' }, 'No matches'),
          el('a', { class: 'btn', href: '#/add?' + p.toString() }, '+ Add “' + searchQuery.trim() + '”')));
        return;
      }
      if (!q) results.append(el('h2', { class: 'list-heading' }, `Your wines (${wines.length})`));
      const ul = el('ul', { class: 'wine-list' });
      for (const w of list) {
        const sub = [fmtPrice(w.price), w.shop].filter(Boolean).join(' · ');
        ul.append(el('li', null,
          el('a', { class: 'wine-row', href: '#/wine/' + encodeURIComponent(w.id) },
            thumb(w),
            el('span', { class: 'wine-row-text' },
              el('span', { class: 'wine-row-name' }, w.name),
              sub ? el('span', { class: 'wine-row-sub' }, sub) : null),
            verdictChip(w))));
      }
      results.append(ul);
    }

    search.addEventListener('input', () => { searchQuery = search.value; drawResults(); });
    drawResults();

    const scanBtn = el('button', { type: 'button', class: 'btn btn-primary btn-scan', onclick: () => openScanner(lookupScanned) },
      el('span', { class: 'scan-icon', 'aria-hidden': 'true' }, '▥'), 'Scan barcode');

    return el('section', { class: 'screen screen-find' },
      search,
      results,
      el('div', { class: 'actionbar' },
        scanBtn,
        el('a', { class: 'btn btn-add', href: '#/add', 'aria-label': 'Add a wine' }, '+ Add')));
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
        el('a', { class: 'btn btn-primary btn-block btn-big', href: '#/add?' + p.toString() }, '+ Add this wine'),
        el('button', { type: 'button', class: 'btn btn-block', onclick: () => openScanner(lookupScannedReplace) }, 'Scan again'),
        el('a', { class: 'btn btn-block btn-light', href: '#/' }, 'Search by name')));
  }

  async function lookupScannedReplace(code) {
    const wine = await DB.getByBarcode(code);
    go(wine ? '#/wine/' + encodeURIComponent(wine.id) : '#/notfound/' + encodeURIComponent(code), true);
  }

  /* ---------- Screen: Wine (verdict card) ---------- */

  function scoreRow(label, n) {
    const stars = n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '';
    return el('div', { class: 'score' },
      el('span', { class: 'score-label' }, label),
      n ? el('span', { class: 'score-stars', 'aria-hidden': 'true' }, stars) : null,
      el('span', { class: 'score-num' }, n ? `${n}/5` : 'not rated'));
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
    const trend = priceTrend(w);

    const priceLine = el('p', { class: 'price' });
    if (w.price === null) {
      priceLine.append(el('span', { class: 'muted' }, 'No price recorded'));
    } else {
      priceLine.append(el('span', { class: 'price-now' }, fmtPrice(w.price)));
      if (trend) {
        priceLine.append(' ', el('span', { class: 'trend trend-' + trend.cls, 'aria-label': `${trend.words} ${fmtPrice(w.previousPrice)}` }, trend.sym));
        priceLine.append(el('span', { class: 'price-was' }, ` (was ${fmtPrice(w.previousPrice)})`));
      }
    }

    const details = el('dl', { class: 'details' });
    const addDetail = (k, val) => { if (val) details.append(el('dt', null, k), el('dd', null, val)); };
    addDetail('Shop', w.shop);
    addDetail('Barcode', w.barcode);
    addDetail('Added', fmtDate(w.dateAdded));

    const againForm = buildBoughtAgainForm(w);

    const card = el('article', { class: 'card' },
      el('div', { class: 'verdict verdict-' + v.cls, role: 'status' }, v.text),
      w.photo
        ? el('img', { class: 'card-photo', src: photoURL(w.photo), alt: 'Label photo of ' + w.name })
        : el('div', { class: 'card-photo card-photo-empty' }, 'No photo'),
      el('h2', { class: 'card-name' }, w.name),
      el('div', { class: 'scores' }, scoreRow('Taste', w.taste), scoreRow('Value', w.value)),
      priceLine,
      w.note ? el('p', { class: 'note' }, w.note) : null,
      details);

    return el('section', { class: 'screen screen-wine' },
      card,
      el('div', { class: 'card-actions' },
        el('a', { class: 'btn btn-primary btn-block', href: '#/edit/' + encodeURIComponent(w.id) },
          isUnrated(w) ? 'Rate this wine' : 'Edit rating / details'),
        el('button', { type: 'button', class: 'btn btn-block', onclick: () => { againForm.hidden = false; againForm.querySelector('input').focus(); } }, 'I bought it again'),
        againForm,
        el('button', {
          type: 'button', class: 'btn btn-block btn-danger-light',
          onclick: async () => {
            if (!confirm('Delete “' + w.name + '” from your log? This cannot be undone.')) return;
            await DB.remove(w.id);
            toast('Wine deleted');
            go('#/', true);
          }
        }, 'Delete wine')));
  }

  function buildBoughtAgainForm(w) {
    const priceIn = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: 'again-price', placeholder: 'e.g. 6.50', required: true });
    const shopIn = el('input', { type: 'text', id: 'again-shop', value: w.shop, maxLength: 100, autocomplete: 'off' });
    const err = el('p', { class: 'field-error', hidden: true });
    const form = el('form', { class: 'again-form', hidden: true },
      el('p', { class: 'muted' }, 'Log the new price. The current price becomes the “was” price.'),
      el('label', { htmlFor: 'again-price' }, 'New price (€)'), priceIn,
      el('label', { htmlFor: 'again-shop' }, 'Shop'), shopIn,
      err,
      el('div', { class: 'row' },
        el('button', { type: 'submit', class: 'btn btn-primary' }, 'Save price'),
        el('button', { type: 'button', class: 'btn btn-light', onclick: () => { form.hidden = true; } }, 'Cancel')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = parsePrice(priceIn.value);
      if (!p.ok || p.value === null) { err.textContent = 'Enter a price, e.g. 6.50'; err.hidden = false; return; }
      const fresh = await DB.get(w.id);
      if (!fresh) return;
      fresh.previousPrice = fresh.price;
      fresh.price = p.value;
      fresh.shop = shopIn.value.trim();
      try {
        await DB.save(fresh);
        toast('Price updated');
        render();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    return form;
  }

  /* ---------- Screen: Add / Rate (form) ---------- */

  function ratingGroup(name, legend, current) {
    const opts = el('div', { class: 'seg' });
    for (let i = 1; i <= 5; i++) {
      opts.append(el('label', { class: 'seg-opt' },
        el('input', { type: 'radio', name, value: String(i), checked: current === i }),
        el('span', null, String(i))));
    }
    opts.append(el('label', { class: 'seg-opt seg-clear' },
      el('input', { type: 'radio', name, value: '', checked: current === null }),
      el('span', null, '–')));
    return el('fieldset', { class: 'rating' }, el('legend', null, legend), opts);
  }

  function buyAgainGroup(current) {
    const opt = (value, text, cls) => el('label', { class: 'seg-opt ' + cls },
      el('input', { type: 'radio', name: 'buyAgain', value, checked: (current || '') === value }),
      el('span', null, text));
    return el('fieldset', { class: 'rating' }, el('legend', null, 'Would you buy it again?'),
      el('div', { class: 'seg seg-wide' },
        opt('yes', 'Yes ✓', 'seg-yes'), opt('no', 'No ✗', 'seg-no'), opt('', 'Not sure yet', 'seg-clear')));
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
    const shops = Array.from(new Set(all.map((w) => w.shop).filter(Boolean))).sort();

    const start = editing || {
      barcode: DB.normalizeBarcode(params.get('barcode')), name: params.get('name') || '', shop: '',
      price: null, photo: null, taste: null, value: null, buyAgain: null, note: ''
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
      type: 'button', class: 'btn', onclick: () => openScanner(async (code) => {
        const other = await DB.getByBarcode(code);
        if (other && (!editing || other.id !== editing.id)) {
          if (editing) {
            toast('That barcode belongs to “' + other.name + '”.', 'error');
            return;
          }
          toast('Already in your log — here it is.');
          go('#/wine/' + encodeURIComponent(other.id), true);
          return;
        }
        barcodeIn.value = code;
        checkBarcode();
      })
    }, 'Scan');

    // Photo
    const photoInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', id: 'f-photo' });
    const photoPreview = el('div', { class: 'photo-preview' });
    const photoBtnLabel = el('span', null, '');
    const photoBtn = el('label', { class: 'btn btn-block', htmlFor: 'f-photo' }, el('span', { 'aria-hidden': 'true' }, '📷 '), photoBtnLabel);
    const removePhotoBtn = el('button', { type: 'button', class: 'btn btn-light', onclick: () => { photo = null; drawPhoto(); } }, 'Remove photo');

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
      try {
        photo = await shrinkPhoto(file);
      } catch (e) {
        showErr(e.message || 'That photo could not be used.');
      }
      photoBusy = false; saveBtn.disabled = false; drawPhoto();
    });

    const nameIn = el('input', { type: 'text', id: 'f-name', name: 'name', required: true, maxLength: 200, autocomplete: 'off', autocapitalize: 'words', value: start.name || '', placeholder: 'e.g. Rioja Reserva 2019' });
    const priceIn = el('input', { type: 'text', id: 'f-price', name: 'price', inputmode: 'decimal', autocomplete: 'off', value: start.price === null ? '' : start.price.toFixed(2), placeholder: 'e.g. 6.50' });
    const shopIn = el('input', { type: 'text', id: 'f-shop', name: 'shop', maxLength: 100, autocomplete: 'off', autocapitalize: 'words', value: start.shop || '', list: 'shop-list', placeholder: 'e.g. Lidl' });
    const shopList = el('datalist', { id: 'shop-list' }, shops.map((s) => el('option', { value: s })));
    const noteIn = el('textarea', { id: 'f-note', name: 'note', maxLength: 1000, rows: 3, placeholder: 'Optional — e.g. great with pasta' });
    noteIn.value = start.note || '';

    const saveBtn = el('button', { type: 'submit', class: 'btn btn-primary btn-block btn-big' }, editing ? 'Save changes' : 'Save wine');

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
      el('div', { class: 'field-pair' },
        el('div', { class: 'field' }, el('label', { htmlFor: 'f-price' }, 'Price (€)'), priceIn),
        el('div', { class: 'field' }, el('label', { htmlFor: 'f-shop' }, 'Shop'), shopIn, shopList)),
      el('h3', { class: 'section-heading' }, 'Rating ', el('span', { class: 'muted' }, '(optional — you can rate it later)')),
      ratingGroup('taste', 'Taste', start.taste),
      ratingGroup('value', 'Value for money', start.value),
      buyAgainGroup(start.buyAgain),
      el('div', { class: 'field' }, el('label', { htmlFor: 'f-note' }, 'Note'), noteIn),
      el('div', { class: 'form-actions' }, saveBtn));

    drawPhoto();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (photoBusy) return;
      showErr('');
      const name = nameIn.value.trim();
      if (!name) { showErr('Please enter the wine’s name.'); nameIn.focus(); return; }
      const price = parsePrice(priceIn.value);
      if (!price.ok) { showErr('Price should be a number, e.g. 6.50'); priceIn.focus(); return; }
      const readRating = (n) => { const v = form.elements[n].value; return v === '' ? null : parseInt(v, 10); };
      const buyAgain = form.elements.buyAgain.value || null;

      const rec = editing ? Object.assign({}, editing) : {
        id: null, previousPrice: null, dateAdded: new Date().toISOString()
      };
      Object.assign(rec, {
        barcode: DB.normalizeBarcode(barcodeIn.value),
        name,
        shop: shopIn.value.trim(),
        price: price.value,
        photo,
        taste: readRating('taste'),
        value: readRating('value'),
        buyAgain,
        note: noteIn.value.trim()
      });
      saveBtn.disabled = true;
      try {
        const saved = await DB.save(rec);
        requestPersistence();
        toast(editing ? 'Saved' : 'Wine saved');
        go('#/wine/' + encodeURIComponent(saved.id), true);
      } catch (ex) {
        saveBtn.disabled = false;
        if (ex.duplicateId) {
          if (!editing) {
            toast('Already in your log — here it is.');
            go('#/wine/' + encodeURIComponent(ex.duplicateId), true);
          } else showErr(ex.message);
        } else showErr('Could not save: ' + ex.message);
      }
    });

    return el('section', { class: 'screen screen-form' }, form);
  }

  /* ---------- Screen: Backup (export / import) ---------- */

  async function renderBackup() {
    setChrome('Backup', true);
    const n = await DB.count();
    const msg = el('div', { class: 'status-box', hidden: true, role: 'status' });
    const show = (text, kind) => { msg.textContent = text; msg.className = 'status-box ' + (kind === 'error' ? 'error-box' : 'ok-box'); msg.hidden = false; };
    const confirmArea = el('div');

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
              // fall through to download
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
          el('button', { type: 'button', class: 'btn btn-light', onclick: () => confirmArea.replaceChildren() }, 'Cancel'))));
    });

    const countEl = el('strong', null, String(n));
    return el('section', { class: 'screen' },
      el('p', null, 'Wines in your log: ', countEl),
      el('p', { class: 'muted' }, 'Your wines are stored only on this phone. Export a backup now and then — it protects you if you lose the phone or the browser clears its data.'),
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
