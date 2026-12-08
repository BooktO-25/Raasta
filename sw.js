// Service worker: keeps the app shell available offline.
// Network-first, so a new deploy is picked up on the next load; cache is only the fallback.
const CACHE = 'spaceq-pos-v12';
const SHELL = [
  '/', '/index.html', '/css/styles.css', '/manifest.webmanifest', '/icons/icon.svg', '/icons/receipt-logo.png', '/icons/logo-ink.png', '/icons/logo-gold.png',
  '/js/main.js', '/js/pos.js', '/js/live.js', '/js/store.js', '/js/firebase.js',
  '/js/firebase-config.js', '/js/sdk.js', '/js/util.js',
  '/js/reports.js', '/js/export.js', '/js/chart.js', '/js/printer.js', '/js/features.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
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
  // Only same-origin files and the Firebase SDK from gstatic. Never touch Firestore/Auth API traffic.
  const sdk = url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/');
  if (url.origin !== self.location.origin && !sdk) return;
  if (url.pathname.startsWith('/__/')) return; // Firebase sign-in handler: always live, never cached

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
        return hit || (req.mode === 'navigate' ? caches.match('/index.html') : Response.error());
      })
  );
});
