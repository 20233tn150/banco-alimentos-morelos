// Service Worker - BancoAlimentos Morelos
// RESTRICCIÓN: Cero async/await. Solo Promises (.then / .catch).

const CACHE_APP_SHELL = 'bam-shell-v1';
const CACHE_CATALOGOS = 'bam-catalogos-v1';
const CACHE_MANIFIESTOS = 'bam-manifiestos-v1';

const TTL_CATALOGOS_MS = 24 * 60 * 60 * 1000; // 24 horas
const MAX_MANIFIESTOS_FIFO = 30;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/db-helper.js',
  './js/geo-helper.js',
  './js/camera-helper.js',
  './js/sync-helper.js',
  './js/business-rules.js',
  './js/dashboard-ui.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_APP_SHELL)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = [CACHE_APP_SHELL, CACHE_CATALOGOS, CACHE_MANIFIESTOS];
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.map((key) => {
          if (!validCaches.includes(key)) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (event.request.method !== 'GET') return;

  // 1. Catálogos: Cache First con TTL (x-sw-timestamp)
  if (url.pathname.includes('/data/')) {
    event.respondWith(cacheFirstConTTL(event.request));
    return;
  }

  // 2. Historial de Manifiestos: Network First con límite FIFO de 30
  if (url.pathname.includes('/api/manifiestos')) {
    event.respondWith(networkFirstConFIFO(event.request));
    return;
  }

  // 3. App Shell: Cache First
  event.respondWith(
    caches.match(event.request)
      .then((cached) => cached || fetch(event.request))
  );
});

function cacheFirstConTTL(request) {
  return caches.open(CACHE_CATALOGOS).then((cache) => {
    return cache.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        const timestamp = cachedResponse.headers.get('x-sw-timestamp');
        const edad = Date.now() - Number(timestamp || 0);
        if (edad < TTL_CATALOGOS_MS) {
          return cachedResponse;
        }
      }
      return fetch(request)
        .then((networkResponse) => {
          const headers = new Headers(networkResponse.headers);
          headers.append('x-sw-timestamp', Date.now().toString());
          return networkResponse.clone().blob().then((body) => {
            const responseConTimestamp = new Response(body, {
              status: networkResponse.status,
              statusText: networkResponse.statusText,
              headers: headers
            });
            cache.put(request, responseConTimestamp.clone());
            return responseConTimestamp;
          });
        })
        .catch(() => cachedResponse);
    });
  });
}

function networkFirstConFIFO(request) {
  return caches.open(CACHE_MANIFIESTOS).then((cache) => {
    return fetch(request)
      .then((networkResponse) => {
        cache.put(request, networkResponse.clone()).then(() => aplicarFIFO(cache));
        return networkResponse;
      })
      .catch(() => cache.match(request));
  });
}

function aplicarFIFO(cache) {
  return cache.keys().then((keys) => {
    if (keys.length > MAX_MANIFIESTOS_FIFO) {
      return cache.delete(keys[0]).then(() => aplicarFIFO(cache));
    }
    return Promise.resolve();
  });
}

// =========================================================================
// INTEGRANTE 3: Implementar aquí self.addEventListener('sync', ...)
// y notificación postMessage({ tipo: 'SYNC_COMPLETADO', folio })
// =========================================================================
