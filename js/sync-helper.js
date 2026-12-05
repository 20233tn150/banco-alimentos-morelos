// INTEGRANTE 3: Registro de Background Sync y Fallback 'online' para iOS/Safari
// RESTRICCIÓN: Cero async/await. Solo Promises.

export function encolarSincronizacion() {
  return new Promise((resolve) => {
    // TODO Integrante 3: Verificar SyncManager; si no existe, registrar window.addEventListener('online')
    resolve(false);
  });
}
