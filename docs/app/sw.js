const CACHE_NAME = 'ele-web-v8';
const TILE_CACHE = 'ele-tiles-v2';
const LOGO_CACHE = 'ele-logos-v1';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=8',
  './manifest.webmanifest',
  './data/brands.json',
  './js/constants.js',
  './js/engine.js',
  './js/sources.js?v=8',
  './js/shareCard.js',
  './js/app.js?v=8'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== TILE_CACHE && k !== LOGO_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'corner-ming.github.io' && url.pathname.includes('/ele-overture-data/logos/')) {
    event.respondWith(
      caches.open(LOGO_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const net = fetch(req).then((resp) => {
          if (resp.ok) cache.put(req, resp.clone());
          return resp;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  if (url.hostname === 'corner-ming.github.io' && url.pathname.includes('/ele-overture-data/tiles/')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const net = fetch(req).then((resp) => {
          if (resp.ok) cache.put(req, resp.clone());
          return resp;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
  }
});
