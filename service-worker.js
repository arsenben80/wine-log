/* Wine Log — service worker.
 * Saves every app file on the first visit, then serves them from the phone,
 * so the app opens and works with no signal. Bump CACHE when you change any file.
 */
const CACHE = 'wine-log-v1.1';
const FILES = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'db.js',
  'share.js',
  'scanner.js',
  'manifest.json',
  'lib/zxing.min.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // the app never requests other sites

  // Cache first: the app never needs the network once installed.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      if (req.mode === 'navigate') {
        return caches.match('index.html').then((page) => page || fetch(req));
      }
      return fetch(req);
    })
  );
});
