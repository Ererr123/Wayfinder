// Offline-first Service Worker for Wayfinder.
// Precache app shell, network-first for HTML and live API feeds,
// cache-first for immutable hashed bundles, stale-while-revalidate for catalogs & textures.

const CACHE_VERSION = 'wayfinder-v2-1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
];

const EXTERNAL_API_HOSTS = [
  'celestrak.org',
  'celestrak.com',
  'ssd.jpl.nasa.gov',
  'ssd-api.jpl.nasa.gov',
  'nominatim.openstreetmap.org',
];

function isCacheable(response) {
  return Boolean(response && response.ok && response.type === 'basic');
}

function isExternalApi(url) {
  if (url.origin !== self.location.origin) {
    return EXTERNAL_API_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  }
  return url.pathname.startsWith('/api/');
}

function isHtmlRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const accept = request.headers.get('accept') || '';
  return accept.includes('text/html') || url.pathname.endsWith('.html');
}

async function networkFirst(request, { fallbackUrl = null, cacheSameOrigin = true } = {}) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (cacheSameOrigin && isCacheable(response)) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const shell = await cache.match(fallbackUrl);
      if (shell) return shell;
    }
    return Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheable(response)) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (isCacheable(response)) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) return cached;
  const fresh = await networkPromise;
  return fresh || Response.error();
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('wayfinder-') && key !== CACHE_VERSION)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Live API feeds (CelesTrak, JPL, Nominatim) and cross-origin requests: network-first.
  if (isExternalApi(url) || url.origin !== self.location.origin) {
    event.respondWith(networkFirst(request, { cacheSameOrigin: false }));
    return;
  }

  // HTML navigations: network-first with cached app shell fallback.
  if (isHtmlRequest(request, url)) {
    event.respondWith(networkFirst(request, { fallbackUrl: './index.html', cacheSameOrigin: true }));
    return;
  }

  const { pathname } = url;

  // Immutable hashed Vite bundles.
  if (pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Catalog data and celestial textures: instant cache hit, background refresh.
  if (pathname.includes('/data/') || pathname.includes('/textures/')) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
