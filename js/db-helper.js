// INTEGRANTE 2: Motor de Persistencia IndexedDB + Patrón Outbox
// RESTRICCIÓN: Cero async/await. Usar new Promise() explícitas.

const DB_NAME = 'BancoAlimentosMorelosDB';
const DB_VERSION = 1;

export function initDB() {
  return new Promise((resolve, reject) => {
    // TODO Integrante 2: Crear stores 'cadenas_tiendas', 'categorias_alimento',
    // 'outbox_donaciones' (keyPath: 'folioDonacion') y 'bitacora_acopio'
    reject(new Error('initDB pendiente de implementar por Integrante 2'));
  });
}

export function guardarCatalogo(storeName, items) {
  return new Promise((resolve, reject) => {
    reject(new Error('guardarCatalogo pendiente de implementar por Integrante 2'));
  });
}

export function obtenerCatalogo(storeName) {
  return new Promise((resolve, reject) => {
    reject(new Error('obtenerCatalogo pendiente de implementar por Integrante 2'));
  });
}

export function guardarManifiesto(manifiesto) {
  return new Promise((resolve, reject) => {
    reject(new Error('guardarManifiesto pendiente de implementar por Integrante 2'));
  });
}

export function obtenerManifiestosPorEstado(estado) {
  return new Promise((resolve, reject) => {
    reject(new Error('obtenerManifiestosPorEstado pendiente de implementar por Integrante 2'));
  });
}

export function actualizarEstadoSync(folio, nuevoEstado) {
  return new Promise((resolve, reject) => {
    reject(new Error('actualizarEstadoSync pendiente de implementar por Integrante 2'));
  });
}
