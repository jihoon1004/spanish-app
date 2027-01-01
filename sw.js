'use strict';

// Bump APP_VERSION (together with index.html) whenever deploying a new release.
const APP_VERSION = '1.1.2';
const CACHE_PREFIX = 'hola-es-app-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            fetch(new Request(url, { cache: 'reload' }))
              .then((response) => {
                if (!response || !response.ok) {
                  throw new Error(`Precache failed for ${url}: ${response ? response.status : 'no response'}`);
                }
                return cache.put(url, response.clone());
              })
              .catch((err) => {
                // Allow './' to fail on static hosts without directory index; './index.html' still covers offline navigation
                if (url === './') return null;
                throw err;
              })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'GET_VERSION' && event.source && typeof event.source.postMessage === 'function') {
    event.source.postMessage({ type: 'VERSION', version: APP_VERSION });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never serve sw.js from Cache Storage so update checks always hit the network
  if (url.pathname === '/sw.js' || url.pathname.endsWith('/sw.js')) return;

  const isNavigation = req.mode === 'navigate'
    || url.pathname.endsWith('/')
    || url.pathname.endsWith('/index.html');

  if (isNavigation) {
    // Network-first for HTML so new releases apply immediately; fallback to offline cache
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const copyForReq = networkResponse.clone();
            const copyForIndex = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME)
                .then((cache) => Promise.all([
                  cache.put(req, copyForReq),
                  cache.put('./index.html', copyForIndex)
                ]))
                .catch(() => {})
            );
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(req, { ignoreSearch: true })
            .then((cached) => cached || caches.match('./index.html'))
            .then((cached) => cached || caches.match('./'))
        )
    );
    return;
  }

  // Cache-first with background revalidation (Stale-While-Revalidate) for other same-origin assets
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const fetchAndUpdate = fetch(req).then((networkResponse) => {
        if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME)
            .then((cache) => cache.put(req, copy))
            .catch(() => {});
        }
        return networkResponse;
      });
      if (cached) {
        event.waitUntil(fetchAndUpdate.catch(() => {}));
        return cached;
      }
      return fetchAndUpdate;
    })
  );
});
