/* Wine Log — barcode scanner.
 * Uses the camera via getUserMedia. Decodes with the browser's built-in
 * BarcodeDetector where it exists (Chrome on Android) and otherwise with the
 * bundled ZXing library (lib/zxing.min.js) — e.g. Safari on iPhone.
 * Everything runs on the device; no network.
 */
(function () {
  'use strict';

  const FORMATS_NATIVE = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];
  const SCAN_INTERVAL_MS = 120;
  const MAX_SIDE = 720; // downscale frames before decoding, for speed

  let stream = null;
  let timer = null;
  let running = false;
  let detector = null;
  let zxReader = null;
  let canvas = null;
  let ctx = null;
  let frameNo = 0;

  function scanError(kind, message) {
    const e = new Error(message);
    e.kind = kind;
    return e;
  }

  let zxingLoading = null;
  function loadZXing() {
    if (window.ZXing) return Promise.resolve();
    if (zxingLoading) return zxingLoading;
    zxingLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'lib/zxing.min.js';
      s.onload = () => resolve();
      s.onerror = () => { zxingLoading = null; reject(scanError('other', 'Barcode library failed to load.')); };
      document.head.appendChild(s);
    });
    return zxingLoading;
  }

  async function hasNativeDetector() {
    if (!('BarcodeDetector' in window)) return false;
    try {
      const supported = await window.BarcodeDetector.getSupportedFormats();
      return supported.includes('ean_13');
    } catch (_) { return false; }
  }

  // Warm up in the background so the first scan is instant.
  async function preload() {
    try { if (!(await hasNativeDetector())) await loadZXing(); } catch (_) { /* retried on scan */ }
  }

  async function makeDetector() {
    if ('BarcodeDetector' in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = FORMATS_NATIVE.filter((f) => supported.includes(f));
        if (formats.includes('ean_13')) return { type: 'native', impl: new window.BarcodeDetector({ formats }) };
      } catch (_) { /* fall back to ZXing */ }
    }
    await loadZXing();
    if (!zxReader) {
      const Z = window.ZXing;
      const hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
        Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A,
        Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128
      ]);
      hints.set(Z.DecodeHintType.TRY_HARDER, true);
      zxReader = new Z.MultiFormatReader();
      zxReader.setHints(hints);
    }
    return { type: 'zxing', impl: zxReader };
  }

  function grabFrame(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    return canvas;
  }

  async function decodeOnce(video) {
    if (detector.type === 'native') {
      const codes = await detector.impl.detect(video);
      return codes.length ? codes[0].rawValue : null;
    }
    const c = grabFrame(video);
    if (!c) return null;
    const Z = window.ZXing;
    frameNo++;
    // Alternate binarizers: the global one is often better for 1D barcodes,
    // the hybrid one copes better with uneven light.
    const source = new Z.HTMLCanvasElementLuminanceSource(c);
    const binarizer = frameNo % 2 ? new Z.HybridBinarizer(source) : new Z.GlobalHistogramBinarizer(source);
    try {
      const result = detector.impl.decodeWithState(new Z.BinaryBitmap(binarizer));
      return result.getText();
    } catch (_) {
      return null; // nothing found in this frame
    } finally {
      detector.impl.reset();
    }
  }

  /* Start the camera in `video` and call onResult(code) once a barcode is read.
   * Rejects with an Error whose .kind is 'denied', 'nocamera', 'unsupported' or 'other'. */
  async function start(video, onResult) {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw scanError('unsupported', 'This browser cannot use the camera here.');
    }
    detector = await makeDetector();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
    } catch (err) {
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        throw scanError('denied', 'Camera access was blocked.');
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
        throw scanError('nocamera', 'No camera was found.');
      }
      throw scanError('other', 'The camera could not be started.');
    }
    video.setAttribute('playsinline', '');
    video.muted = true;
    video.srcObject = stream;
    try { await video.play(); } catch (_) { /* autoplay quirks; frames still arrive */ }
    running = true;

    const tick = async () => {
      if (!running) return;
      let code = null;
      try { code = await decodeOnce(video); } catch (_) { code = null; }
      if (!running) return;
      if (code) {
        stop();
        onResult(code);
        return;
      }
      timer = setTimeout(tick, SCAN_INTERVAL_MS);
    };
    timer = setTimeout(tick, SCAN_INTERVAL_MS);
  }

  function stop() {
    running = false;
    if (timer) { clearTimeout(timer); timer = null; }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  window.Scanner = { start, stop, preload };
})();
