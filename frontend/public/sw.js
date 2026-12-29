const CACHE_PREFIX = 'orrery-shell-';
const CACHE_NAME = CACHE_PREFIX + 'v9';
const SHELL_ASSETS = [
  '/',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(api|downloads)(\/|$)/.test(url.pathname) || request.headers.has('Range')) return;

  // All SPA routes share one document. Keep query strings and route IDs out of its cache key.
  const isAsset = (url.pathname !== '/' && SHELL_ASSETS.includes(url.pathname))
    || /^\/(assets|art|geo)\//.test(url.pathname);
  const isPage = request.mode === 'navigate' && !isAsset;
  if (!isPage && !isAsset) return;

  const key = isPage ? '/' : request;
  const network = fetch(request);
  event.waitUntil(network.then((response) => {
    if (response.status !== 200 || response.type !== 'basic' || response.redirected) return;
    if (isPage && !response.headers.get('Content-Type')?.includes('text/html')) return;
    const copy = response.clone();
    return caches.open(CACHE_NAME).then((cache) => cache.put(key, copy));
  }).catch(() => {}));
  event.respondWith(network.catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(key)) || Response.error();
  }));
});
