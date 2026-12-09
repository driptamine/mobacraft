/**
 * GRIMCRAFT service worker — runtime caching only (no precache, so install
 * can never fail on a missing file).
 *
 * - Cross-origin maps -> MAPS_CACHE, cache-first.
 * - Other cross-origin requests use the browser's normal HTTP cache policy.
 * - Same-origin /assets/* (hashed Vite bundle) -> APP_CACHE, cache-first.
 * - Same-origin navigation/HTML -> network-first, cache fallback (offline boot).
 * - Same-origin everything else (maps, icons, json) -> stale-while-revalidate.
 *
 * Bump CACHE_VERSION to invalidate the app and map caches on release.
 */

// NOTE: plain static file, copied verbatim from public/ — no Vite defines here.
const CACHE_VERSION = 4;
const APP_CACHE = `grimcraft-app-v${CACHE_VERSION}`;
const MAPS_CACHE = `grimcraft-maps-v${CACHE_VERSION}`;
// maps/ holds ~28 SGB maps (~400MB of png/sgb/json); same oldest-first trim.
const MAX_MAP_ENTRIES = 2500;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== APP_CACHE && key !== MAPS_CACHE).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

function cacheable(response) {
  return !!response && response.ok;
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await Promise.all(keys.slice(0, keys.length - maxEntries).map((key) => cache.delete(key)));
  }
}

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (cacheable(response)) {
    const copy = response.clone();
    caches.open(cacheName).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (cacheable(response)) {
      const copy = response.clone();
      caches.open(cacheName).then((cache) => cache.put(request, copy)).catch(() => {});
    }
    return response;
  } catch (_) {
    const cached = await caches.match(request);
    if (cached) {
      return cached;
    }
    throw _;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cached = await caches.match(request);
  const refresh = fetch(request).then((response) => {
    if (cacheable(response)) {
      const copy = response.clone();
      caches.open(cacheName).then((cache) => cache.put(request, copy)).catch(() => {});
    }
    return response;
  }).catch(() => cached);
  return cached || refresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }
  // Explicit fresh map/grid loads must bypass stale runtime caches.
  if (request.cache === 'no-store') {
    event.respondWith(fetch(request));
    return;
  }
  const url = new URL(request.url);
  if (request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(networkFirst(request, APP_CACHE));
  } else if (url.origin !== self.location.origin) {
    if (url.pathname.includes('/maps/')) {
      event.respondWith(cacheFirst(request, MAPS_CACHE));
      event.waitUntil(trimCache(MAPS_CACHE, MAX_MAP_ENTRIES).catch(() => {}));
    }
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, APP_CACHE));
  } else {
    event.respondWith(staleWhileRevalidate(request, APP_CACHE));
  }
});
