// INTEGRANTE 2: Motor de Persistencia IndexedDB + Patron Outbox
// RESTRICCION: Cero async/await. Solo new Promise(), .then() y .catch().

const DB_NAME = 'BancoAlimentosMorelosDB';
const DB_VERSION = 1;

export const STORES = {
  CADENAS: 'cadenas_tiendas',
  CATEGORIAS: 'categorias_alimento',
  OUTBOX: 'outbox_donaciones',
  BITACORA: 'bitacora_acopio'
};

const STORES_CATALOGO = [STORES.CADENAS, STORES.CATEGORIAS];
const ESTADOS = ['en_carga', 'pendiente', 'sincronizado'];

// Transiciones permitidas (RN-07). 'sincronizado' es estado final.
const TRANSICIONES = {
  en_carga: ['en_carga', 'pendiente'],
  pendiente: ['pendiente', 'sincronizado'],
  sincronizado: []
};

let dbPromise = null;

export function initDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) {
      reject(new Error('IndexedDB no esta disponible en este navegador'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORES.CADENAS)) {
        db.createObjectStore(STORES.CADENAS, { keyPath: 'idSucursal' });
      }
      if (!db.objectStoreNames.contains(STORES.CATEGORIAS)) {
        db.createObjectStore(STORES.CATEGORIAS, { keyPath: 'idCategoria' });
      }
      if (!db.objectStoreNames.contains(STORES.OUTBOX)) {
        const outbox = db.createObjectStore(STORES.OUTBOX, { keyPath: 'folioDonacion' });
        outbox.createIndex('estatusSync', 'estatusSync', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.BITACORA)) {
        db.createObjectStore(STORES.BITACORA, { keyPath: 'idRegistro', autoIncrement: true });
      }
    };

    request.onsuccess = (event) => {
      const db = event.target.result;
      // Si otra pestana pide actualizar el esquema, cerramos y liberamos la cache.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Apertura de IndexedDB bloqueada por otra pestana'));
  });

  // Si falla, permitir reintento en la siguiente llamada.
  dbPromise.catch(() => {
    dbPromise = null;
  });

  return dbPromise;
}

function esConexionCerrada(error) {
  return Boolean(error) && (
    error.name === 'InvalidStateError' || /closing|closed/i.test(error.message || '')
  );
}

function transaccionSegura(crear) {
  return initDB()
    .then((db) => crear(db))
    .catch((error) => {
      if (esConexionCerrada(error)) {
        dbPromise = null;
        return initDB().then((db) => crear(db));
      }
      throw error;
    });
}

export function guardarCatalogo(storeName, items) {
  if (!STORES_CATALOGO.includes(storeName)) {
    return Promise.reject(new Error('Store de catalogo invalido: ' + storeName));
  }
  if (!Array.isArray(items)) {
    return Promise.reject(new Error('items debe ser un arreglo'));
  }

  return transaccionSegura((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);

    // Reemplazo completo del catalogo dentro de una sola transaccion (atomico).
    store.clear();
    items.forEach((item) => store.put(item));

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaccion abortada en ' + storeName));
  }));
}

export function obtenerCatalogo(storeName) {
  if (!STORES_CATALOGO.includes(storeName)) {
    return Promise.reject(new Error('Store de catalogo invalido: ' + storeName));
  }

  return transaccionSegura((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('Transaccion abortada en ' + storeName));
  }));
}

function validarManifiesto(m) {
  if (!m || typeof m !== 'object') return 'El manifiesto es invalido';
  if (!m.folioDonacion) return 'folioDonacion es obligatorio';
  if (m.estatusSync !== undefined && !ESTADOS.includes(m.estatusSync)) {
    return 'estatusSync invalido: ' + m.estatusSync;
  }
  return null;
}

export function guardarManifiesto(manifiesto) {
  const errorValidacion = validarManifiesto(manifiesto);
  if (errorValidacion) return Promise.reject(new Error(errorValidacion));

  return transaccionSegura((db) => new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.OUTBOX, STORES.BITACORA], 'readwrite');
    const outbox = tx.objectStore(STORES.OUTBOX);
    const bitacora = tx.objectStore(STORES.BITACORA);
    let rechazo = null;

    // get + put en la MISMA transaccion: evita carreras entre sync y online (RN-07).
    const lectura = outbox.get(manifiesto.folioDonacion);

    lectura.onsuccess = () => {
      const existente = lectura.result;
      const estadoPrevio = existente ? existente.estatusSync : null;
      const estadoNuevo = manifiesto.estatusSync || estadoPrevio || 'en_carga';

      if (estadoPrevio === 'sincronizado') {
        rechazo = new Error('Manifiesto ' + manifiesto.folioDonacion + ' ya sincronizado: es inmutable');
        tx.abort();
        return;
      }
      if (estadoPrevio && !TRANSICIONES[estadoPrevio].includes(estadoNuevo)) {
        rechazo = new Error('Transicion no permitida: ' + estadoPrevio + ' -> ' + estadoNuevo);
        tx.abort();
        return;
      }
      if (!estadoPrevio && estadoNuevo === 'sincronizado') {
        rechazo = new Error('Un manifiesto nuevo no puede crearse como sincronizado');
        tx.abort();
        return;
      }

      const registro = Object.assign({}, manifiesto, { estatusSync: estadoNuevo });
      if (estadoNuevo === 'pendiente' && !registro.timestampCierre) {
        registro.timestampCierre = Date.now();
      }

      outbox.put(registro);
      bitacora.add({
        folioDonacion: registro.folioDonacion,
        accion: existente ? 'actualizado' : 'creado',
        estado: estadoNuevo,
        timestamp: Date.now()
      });
    };

    tx.oncomplete = () => resolve(manifiesto.folioDonacion);
    tx.onerror = () => reject(rechazo || tx.error);
    tx.onabort = () => reject(rechazo || tx.error || new Error('Transaccion abortada'));
  }));
}

export function obtenerManifiestosPorEstado(estado) {
  if (!ESTADOS.includes(estado)) {
    return Promise.reject(new Error('Estado invalido: ' + estado));
  }

  return transaccionSegura((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORES.OUTBOX, 'readonly');
    const request = tx.objectStore(STORES.OUTBOX).index('estatusSync').getAll(estado);

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('Transaccion abortada'));
  }));
}

export function actualizarEstadoSync(folio, nuevoEstado) {
  if (!folio) return Promise.reject(new Error('folio es obligatorio'));
  if (!ESTADOS.includes(nuevoEstado)) {
    return Promise.reject(new Error('Estado invalido: ' + nuevoEstado));
  }

  return transaccionSegura((db) => new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.OUTBOX, STORES.BITACORA], 'readwrite');
    const outbox = tx.objectStore(STORES.OUTBOX);
    const bitacora = tx.objectStore(STORES.BITACORA);
    let rechazo = null;

    const lectura = outbox.get(folio);

    lectura.onsuccess = () => {
      const registro = lectura.result;

      if (!registro) {
        rechazo = new Error('No existe el manifiesto ' + folio);
        tx.abort();
        return;
      }
      if (registro.estatusSync === 'sincronizado') {
        rechazo = new Error('Manifiesto ' + folio + ' ya sincronizado: es inmutable');
        tx.abort();
        return;
      }
      if (!TRANSICIONES[registro.estatusSync].includes(nuevoEstado)) {
        rechazo = new Error('Transicion no permitida: ' + registro.estatusSync + ' -> ' + nuevoEstado);
        tx.abort();
        return;
      }

      registro.estatusSync = nuevoEstado;
      if (nuevoEstado === 'pendiente' && !registro.timestampCierre) {
        registro.timestampCierre = Date.now();
      }
      outbox.put(registro);
      bitacora.add({
        folioDonacion: folio,
        accion: 'cambio_estado',
        estado: nuevoEstado,
        timestamp: Date.now()
      });
    };

    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(rechazo || tx.error);
    tx.onabort = () => reject(rechazo || tx.error || new Error('Transaccion abortada'));
  }));
}
