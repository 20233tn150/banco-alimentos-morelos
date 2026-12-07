// Service Worker - BancoAlimentos Morelos
// RESTRICCIÓN: Cero async/await. Solo Promises (.then / .catch).

const CACHE_APP_SHELL = 'bam-shell-v9';
const CACHE_CATALOGOS = 'bam-catalogos-v3';
const CACHE_MANIFIESTOS = 'bam-manifiestos-v2';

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
  './icons/icon-192.png',
  './icons/icon-512.png'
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
      // TTL vencido o sin caché: se revalida con el servidor (sin usar la caché HTTP del navegador)
      return fetch(request, { cache: 'no-cache' })
        .then((networkResponse) => {
          const headers = new Headers(networkResponse.headers);
          headers.set('x-sw-timestamp', Date.now().toString());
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
        // Sin backend (p. ej. GitHub Pages) la API responde 404: se trata como fallo de red
        if (!networkResponse.ok) throw new Error('API respondió ' + networkResponse.status);
        return limitarRespuestaHistorial(networkResponse).then((respuesta) => {
          return cache.put(request, respuesta.clone())
            .then(() => aplicarFIFO(cache))
            .then(() => respuesta)
            .catch((err) => {
              console.error('No se pudo actualizar el caché del historial:', err);
              return respuesta;
            });
        });
      })
      .catch(() => {
        // Fallback: última respuesta en caché; si no existe, mock vacío.
        // La respuesta consolidada ya se guardó recortada a 30 manifiestos.
        return cache.match(request, { ignoreSearch: true }).then((cacheada) => {
          const respuesta = cacheada || new Response(JSON.stringify({ manifiestos: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
          return cache.put(request, respuesta.clone())
            .then(() => aplicarFIFO(cache))
            .then(() => respuesta);
        });
      });
  });
}

// Recorta la respuesta consolidada a los 30 manifiestos más recientes.
// La Cache API guarda respuestas completas, no registros sueltos, así que el
// límite de 30 manifiestos se aplica al contenido que se cachea.
function limitarRespuestaHistorial(networkResponse) {
  return networkResponse.clone().json()
    .then((datos) => {
      const limitados = limitarManifiestos(datos);
      if (!limitados) {
        return networkResponse.clone();
      }
      return new Response(JSON.stringify(limitados), {
        status: networkResponse.status,
        statusText: networkResponse.statusText,
        headers: { 'Content-Type': 'application/json' }
      });
    })
    .catch(() => networkResponse.clone());
}

function limitarManifiestos(datos) {
  if (Array.isArray(datos)) {
    if (datos.length <= MAX_MANIFIESTOS_FIFO) return null;
    return recortarListaManifiestos(datos);
  }
  if (datos && Array.isArray(datos.manifiestos)) {
    if (datos.manifiestos.length <= MAX_MANIFIESTOS_FIFO) return null;
    const copia = Object.assign({}, datos);
    copia.manifiestos = recortarListaManifiestos(datos.manifiestos);
    return copia;
  }
  return null;
}

function recortarListaManifiestos(lista) {
  const copia = lista.slice();
  const todosConTimestamp = copia.every(function (manifiesto) {
    return obtenerTimestampManifiesto(manifiesto) > 0;
  });
  if (todosConTimestamp) {
    copia.sort(function (a, b) {
      return obtenerTimestampManifiesto(a) - obtenerTimestampManifiesto(b);
    });
  }
  return copia.slice(-MAX_MANIFIESTOS_FIFO);
}

function obtenerTimestampManifiesto(manifiesto) {
  if (!manifiesto) return 0;
  return Number(manifiesto.timestampCierre || manifiesto.timestampLlegada) || 0;
}

// Mantiene como máximo 30 respuestas cacheadas (una por URL de consulta).
// El límite de 30 manifiestos se aplica dentro de cada respuesta consolidada
// en limitarRespuestaHistorial(); este FIFO protege consultas con varias URLs.
function aplicarFIFO(cache) {
  return cache.keys().then((keys) => {
    if (keys.length > MAX_MANIFIESTOS_FIFO) {
      return cache.delete(keys[0]).then(() => aplicarFIFO(cache));
    }
    return Promise.resolve();
  });
}

// =========================================================================
// INTEGRANTE 3: Background Sync (tag 'sync-manifiestos')
// Lee manifiestos 'pendiente' de IndexedDB, los envía a la API (o mock),
// los marca 'sincronizado' y avisa a la UI con postMessage.
// =========================================================================

const SYNC_TAG = 'sync-manifiestos';
const DB_NAME_SYNC = 'BancoAlimentosMorelosDB';
const STORE_OUTBOX = 'outbox_donaciones';
const STORE_BITACORA = 'bitacora_acopio';
const API_MANIFIESTOS_URL = null; // Poner la URL real cuando exista backend; null = mock
const MOCK_LATENCIA_MS = 500;

let sincronizacionEnCurso = null; // evita ejecuciones simultáneas (sync + fallback online)

self.addEventListener('sync', (event) => {
  console.log('[SW] Evento sync recibido:', event.tag);
  if (event.tag === SYNC_TAG) {
    event.waitUntil(sincronizarPendientes());
  }
});

// Fallback iOS/Safari: sync-helper.js envía este mensaje al volver 'online'
self.addEventListener('message', (event) => {
  if (event.data && event.data.tipo === 'SYNC_MANUAL') {
    console.log('[SW] SYNC_MANUAL recibido');
    event.waitUntil(sincronizarPendientes());
  }
});

function sincronizarPendientes() {
  if (sincronizacionEnCurso) return sincronizacionEnCurso;
  sincronizacionEnCurso = abrirDBSync()
    .then((db) => leerPendientes(db).then((pendientes) => {
      // Secuencial: si uno falla se rechaza y el navegador reintenta el sync
      return pendientes.reduce(
        (cadena, manifiesto) => cadena.then(() => procesarManifiesto(db, manifiesto)),
        Promise.resolve()
      ).then(() => db.close());
    }))
    .then(
      () => { sincronizacionEnCurso = null; },
      (err) => { sincronizacionEnCurso = null; throw err; }
    );
  return sincronizacionEnCurso;
}

function procesarManifiesto(db, manifiesto) {
  return enviarManifiesto(manifiesto)
    .then(() => marcarSincronizado(db, manifiesto.folioDonacion))
    .then(() => notificarClientes(manifiesto.folioDonacion));
}

function enviarManifiesto(manifiesto) {
  if (!API_MANIFIESTOS_URL) {
    return new Promise((resolve) => setTimeout(resolve, MOCK_LATENCIA_MS));
  }
  return fetch(API_MANIFIESTOS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(manifiesto)
  }).then((resp) => {
    if (!resp.ok) throw new Error('API respondió ' + resp.status);
  });
}

function abrirDBSync() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME_SYNC); // sin versión: usa la existente
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function leerPendientes(db) {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
      resolve([]);
      return;
    }
    const req = db.transaction(STORE_OUTBOX, 'readonly')
      .objectStore(STORE_OUTBOX)
      .index('estatusSync')
      .getAll('pendiente');
    req.onsuccess = () => {
      console.log('[SW] Manifiestos pendientes:', req.result.length);
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

function marcarSincronizado(db, folio) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_OUTBOX, STORE_BITACORA], 'readwrite');
    const outbox = tx.objectStore(STORE_OUTBOX);
    const bitacora = tx.objectStore(STORE_BITACORA);
    const getReq = outbox.get(folio);
    getReq.onsuccess = () => {
      const actual = getReq.result;
      if (actual && actual.estatusSync === 'pendiente') {
        actual.estatusSync = 'sincronizado';
        outbox.put(actual);
        bitacora.add({
          folioDonacion: folio,
          accion: 'cambio_estado',
          estado: 'sincronizado',
          timestamp: Date.now()
        });
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function notificarClientes(folio) {
  return self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
    .then((clientes) => {
      clientes.forEach((c) => c.postMessage({ tipo: 'SYNC_COMPLETADO', folio }));
    });
}