// INTEGRANTE 3: Registro de Background Sync y Fallback 'online' para iOS/Safari
// RESTRICCIÓN: Cero async/await. Solo Promises.

const TAG_SYNC = 'sync-manifiestos';

let listenerOnlineActivo = false; // evita registrar el fallback más de una vez

function soportaBackgroundSync() {
  // Background Sync existe solo si el navegador expone SyncManager (Chrome/Edge/Android).
  return 'serviceWorker' in navigator &&
    'SyncManager' in window &&
    'sync' in ServiceWorkerRegistration.prototype;
}

function pedirSyncAlServiceWorker() {
  return navigator.serviceWorker.ready.then((reg) => {
    const destino = navigator.serviceWorker.controller || reg.active;
    if (destino) {
      destino.postMessage({ tipo: 'SYNC_MANUAL' });
      return true;
    }
    return false;
  });
}

function activarFallbackOnline() {
  if (navigator.onLine) {
    return pedirSyncAlServiceWorker().catch(() => false);
  }
  if (!listenerOnlineActivo) {
    listenerOnlineActivo = true;
    window.addEventListener('online', function alVolverLinea() {
      window.removeEventListener('online', alVolverLinea);
      listenerOnlineActivo = false;
      pedirSyncAlServiceWorker().catch((err) => console.error('Fallback sync falló:', err));
    });
  }
  return Promise.resolve(false);
}

// Resuelve true si se registró Background Sync, false si quedó el fallback.
export function encolarSincronizacion() {
  if (!('serviceWorker' in navigator)) {
    return Promise.resolve(false);
  }
  if (!soportaBackgroundSync()) {
    return activarFallbackOnline().then(() => false);
  }
  return navigator.serviceWorker.ready
    .then((reg) => reg.sync.register(TAG_SYNC))
    .then(() => true)
    .catch(() => activarFallbackOnline().then(() => false));
}
