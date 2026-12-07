// ORQUESTADOR PRINCIPAL - Registro de SW, Instalabilidad, Navegación, GPS, Cámara, Lotes y Sincronización (Integrante 1 + Equipo)
// RESTRICCIÓN: Cero async/await. Solo Promises (.then / .catch / Promise.all).

import { initDB, guardarCatalogo, obtenerCatalogo, STORES, guardarManifiesto, obtenerManifiestosPorEstado, actualizarEstadoSync } from './db-helper.js';
import { validarLlegadaAnden } from './geo-helper.js';
import { iniciarCamara, capturarYComprimir } from './camera-helper.js';
import { encolarSincronizacion } from './sync-helper.js';
import { evaluarSemaforoCaducidad, validarLote, requiereEvidenciaFoto } from './business-rules.js';
import { renderizarTableroAcopio } from './dashboard-ui.js';

let deferredPrompt = null;
let lotesEnCarga = [];
let evidenciaBase64 = null;
let streamCamara = null;
let resultadoGpsActual = null;

document.addEventListener('DOMContentLoaded', () => {
  registrarServiceWorker();
  configurarInstalacionPWA();
  configurarEstadoRed();
  configurarNavegacion();
  configurarValidacionGps();
  configurarFormularioLote();
  configurarCierreManifiesto();
  configurarCamara();
  configurarMensajesSW();
  cargarCatalogosIniciales();
});

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => console.log('SW registrado en scope:', reg.scope))
      .catch((err) => console.error('Error registrando SW:', err));
  }
}

function configurarInstalacionPWA() {
  const banner = document.getElementById('banner-instalacion');
  const btnInstalar = document.getElementById('btn-instalacion-pwa');
  const guiaIos = document.getElementById('guia-ios');

  const mostrarBanner = () => {
    if (banner) {
      banner.classList.remove('hidden');
    }
    if (btnInstalar) {
      btnInstalar.classList.remove('hidden');
    }
  };

  // Android / Chrome
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    mostrarBanner();
  });

  if (btnInstalar) {
    btnInstalar.addEventListener('click', () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(() => {
        deferredPrompt = null;
        if (banner) {
          banner.classList.add('hidden');
        }
      });
    });
  }

  // Detección iOS / Safari
  const esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const esStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (esIOS && !esStandalone) {
    if (banner) {
      banner.classList.remove('hidden');
    }
    if (guiaIos) {
      guiaIos.classList.remove('hidden');
    }
  }
}

function configurarEstadoRed() {
  const badge = document.getElementById('status-conexion');
  const actualizar = () => {
    if (navigator.onLine) {
      badge.textContent = 'En línea';
      badge.className = 'badge badge-online';
    } else {
      badge.textContent = 'Sin conexión (Offline)';
      badge.className = 'badge badge-offline';
    }
  };
  window.addEventListener('online', actualizar);
  window.addEventListener('offline', actualizar);
  actualizar();
}

function configurarNavegacion() {
  const botones = document.querySelectorAll('.tab-btn');
  const vistas = document.querySelectorAll('.view');

  botones.forEach((btn) => {
    btn.addEventListener('click', () => {
      botones.forEach((b) => b.classList.remove('active'));
      vistas.forEach((v) => v.classList.add('hidden'));
      btn.classList.add('active');
      const vistaId = btn.dataset.view;
      document.getElementById(vistaId).classList.remove('hidden');
      if (vistaId === 'vista-tablero') {
        cargarTableroAcopio();
      }
    });
  });
}

// =========================================================================
// RN-01: Validación de llegada al andén (geo-helper + Plan B)
// =========================================================================
function configurarValidacionGps() {
  const btnValidar = document.getElementById('btn-validar-gps');
  btnValidar.addEventListener('click', () => {
    const opcionSucursal = document.getElementById('select-sucursal').selectedOptions[0];
    const latitudAnden = opcionSucursal ? parseFloat(opcionSucursal.dataset.lat) : NaN;
    const longitudAnden = opcionSucursal ? parseFloat(opcionSucursal.dataset.lng) : NaN;

    if (isNaN(latitudAnden) || isNaN(longitudAnden)) {
      mostrarResultadoGps('error', 'Selecciona una sucursal activa antes de validar el andén.');
      return;
    }

    validarLlegadaAnden(latitudAnden, longitudAnden)
      .then((resultado) => {
        resultadoGpsActual = resultado;
        if (resultado.validacion === 'en_anden') {
          document.getElementById('campo-justificacion-gps').classList.add('hidden');
          mostrarResultadoGps('ok', 'En andén · Distancia: ' + (resultado.distanciaMetros || 0) + ' m · Precisión: ' + (resultado.coords ? resultado.coords.precisionMetros : 0) + ' m');
        } else {
          document.getElementById('campo-justificacion-gps').classList.remove('hidden');
          mostrarResultadoGps('error', 'Ubicación fuera del andén (distancia ' + (resultado.distanciaMetros || 0) + ' m). Registra la justificación o el folio de acceso.');
        }
      })
      .catch(() => {
        resultadoGpsActual = { validacion: 'manual_anden', motivo: 'sin_senal' };
        mostrarResultadoGps('error', 'No se pudo validar la ubicación del andén. Ingresa la ubicación o el folio de acceso.');
      });
  });
}

function mostrarResultadoGps(tipo, mensaje) {
  const box = document.getElementById('resultado-gps');
  box.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : 'alert-error');
  box.textContent = mensaje;
  box.classList.remove('hidden');
}

function actualizarSemaforoUI(semaforo) {
  const semaforoBox = document.getElementById('alerta-semaforo');
  const semaforoDot = semaforoBox.querySelector('.semaforo-dot');
  const semaforoTexto = semaforoBox.querySelector('.semaforo-texto');
  const COLORES_SEMAFORO = {
    apto: '#34d399',
    consumo_inmediato: '#fbbf24',
    merma_descarte: '#f87171'
  };
  semaforoDot.style.backgroundColor = COLORES_SEMAFORO[semaforo.estado] || COLORES_SEMAFORO.consumo_inmediato;
  semaforoTexto.textContent = 'Semáforo sanitario: ' + semaforo.estado + (semaforo.diasRestantes === null ? '' : ' · ' + semaforo.diasRestantes + ' días restantes');
}

function resetearSemaforoUI() {
  const semaforoBox = document.getElementById('alerta-semaforo');
  const semaforoDot = semaforoBox.querySelector('.semaforo-dot');
  const semaforoTexto = semaforoBox.querySelector('.semaforo-texto');
  semaforoDot.style.backgroundColor = '#94a3b8';
  semaforoTexto.textContent = 'Semáforo sanitario: Pendiente';
}

// =========================================================================
// RN-02, RN-03, RN-04: Captura de lote (semáforo, cadena de frío, pesos)
// =========================================================================
function configurarFormularioLote() {
  const form = document.getElementById('form-lote');
  const inputCaducidad = document.getElementById('input-caducidad');
  inputCaducidad.addEventListener('change', () => {
    const semaforo = evaluarSemaforoCaducidad(inputCaducidad.value);
    actualizarSemaforoUI(semaforo);
  });
  form.addEventListener('submit', (evento) => {
    evento.preventDefault();

    const categoria = document.getElementById('select-categoria').selectedOptions[0];
    const lote = {
      idCategoria: categoria ? categoria.value : null,
      descripcionProducto: document.getElementById('input-descripcion').value.trim(),
      cantidadCajas: Number(document.getElementById('input-cajas').value) || 1,
      fechaCaducidad: document.getElementById('input-caducidad').value,
      pesoBrutoKg: Number(document.getElementById('input-peso-bruto').value),
      pesoMermaKg: Number(document.getElementById('input-peso-merma').value) || 0,
      cadenaFrioConfirmada: document.getElementById('check-cadena-frio').checked
    };

    const semaforo = evaluarSemaforoCaducidad(lote.fechaCaducidad);
    actualizarSemaforoUI(semaforo);

    const validacion = validarLote(lote, categoria);
    const alertaValidacion = document.getElementById('alerta-validacion');

    if (!validacion.valido) {
      alertaValidacion.classList.remove('hidden');
      alertaValidacion.textContent = validacion.errores.join(' ');
      return;
    }
    alertaValidacion.classList.add('hidden');

    lotesEnCarga.push({
      idCategoria: lote.idCategoria,
      descripcionProducto: lote.descripcionProducto,
      cantidadCajas: lote.cantidadCajas,
      fechaCaducidad: lote.fechaCaducidad,
      pesoBrutoKg: lote.pesoBrutoKg,
      pesoMermaKg: lote.pesoMermaKg,
      estadoSanitario: semaforo.estado,
      cadenaFrioConfirmada: lote.cadenaFrioConfirmada
    });

    renderizarLotes();
    document.getElementById('form-lote').reset();
    cargarTableroAcopio();
  });
}

// =========================================================================
// RN-05, RN-06, RN-07: Cámara de evidencia y cierre de manifiesto
// =========================================================================
function configurarCamara() {
  const btnAbrir = document.getElementById('btn-abrir-camara');
  const btnCapturar = document.getElementById('btn-capturar-foto');
  const contenedor = document.getElementById('contenedor-video');
  const video = document.getElementById('video-evidencia');
  const preview = document.getElementById('preview-evidencia');

  btnAbrir.addEventListener('click', () => {
    iniciarCamara(video)
      .then((stream) => {
        streamCamara = stream;
        contenedor.classList.remove('hidden');
      })
      .catch((err) => console.error('Error iniciando cámara:', err));
  });

  btnCapturar.addEventListener('click', () => {
    capturarYComprimir(video, streamCamara)
      .then((base64) => {
        evidenciaBase64 = base64;
        preview.src = base64;
        preview.classList.remove('hidden');
      })
      .catch((err) => console.error('Error capturando evidencia:', err));
  });
}

function configurarCierreManifiesto() {
  const btnCerrar = document.getElementById('btn-cerrar-manifiesto');
  btnCerrar.addEventListener('click', () => {
    if (lotesEnCarga.length === 0) {
      console.error('No se puede cerrar el manifiesto: no hay lotes en carga.');
      return;
    }

    const evidenciaRequerida = requiereEvidenciaFoto({ lotes: lotesEnCarga });
    const alertaValidacion = document.getElementById('alerta-validacion');

    if (evidenciaRequerida.obligatoria && !evidenciaBase64) {
      alertaValidacion.classList.remove('hidden');
      alertaValidacion.textContent = 'Evidencia fotográfica requerida: ' + (evidenciaRequerida.motivo || '');
      return;
    }

    const opcionSucursal = document.getElementById('select-sucursal').selectedOptions[0];
    const opcionRecolector = document.getElementById('select-recolector').selectedOptions[0];
    const manifiesto = {
      folioDonacion: generarFolio(),
      idSucursal: opcionSucursal ? opcionSucursal.value : null,
      idRecolector: opcionRecolector ? opcionRecolector.value : null,
      timestampLlegada: Date.now(),
      timestampCierre: Date.now(),
      coordenadasAnden: {
        lat: opcionSucursal ? parseFloat(opcionSucursal.dataset.lat) : null,
        lng: opcionSucursal ? parseFloat(opcionSucursal.dataset.lng) : null,
        precisionMetros: resultadoGpsActual && resultadoGpsActual.coords ? resultadoGpsActual.coords.precisionMetros : null
      },
      validacionUbicacion: resultadoGpsActual
        ? { validacion: resultadoGpsActual.validacion, motivo: resultadoGpsActual.motivo, distanciaMetros: resultadoGpsActual.distanciaMetros }
        : { validacion: 'manual_anden', motivo: 'sin_senal' },
      lotes: lotesEnCarga,
      evidencia: evidenciaBase64,
      estatusSync: 'pendiente'
    };

    guardarManifiesto(manifiesto)
      .then(() => {
        lotesEnCarga = [];
        evidenciaBase64 = null;
        renderizarLotes();
        const alertaValidacion = document.getElementById('alerta-validacion');
        alertaValidacion.classList.add('hidden');
        alertaValidacion.textContent = '';
        const resultadoGps = document.getElementById('resultado-gps');
        resultadoGps.classList.add('hidden');
        resultadoGps.textContent = '';
        const preview = document.getElementById('preview-evidencia');
        preview.src = '';
        preview.classList.add('hidden');
        const contenedorVideo = document.getElementById('contenedor-video');
        contenedorVideo.classList.add('hidden');
        resetearSemaforoUI();
        return encolarSincronizacion();
      })
      .then(() => {
        return cargarTableroAcopio();
      })
      .catch((err) => console.error('Error cerrando y enviando manifiesto:', err));
  });
}

// =========================================================================
// Integrante 4: Tablero de acopio desde IndexedDB
// =========================================================================
function configurarMensajesSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (evento) => {
      const datos = evento.data || {};
      if (datos.tipo === 'SYNC_COMPLETADO') {
        sincronizarCola()
          .then(() => cargarTableroAcopio())
          .catch((err) => console.error('Error sincronizando la cola de manifiestos:', err));
      }
    });
  }
}

function sincronizarCola() {
  return obtenerManifiestosPorEstado('pendiente')
    .then((manifiestos) => {
      return Promise.all(
        manifiestos.map((manifiesto) =>
          actualizarEstadoSync(manifiesto.folioDonacion, 'sincronizado').catch(() => manifiesto)
        )
      );
    })
    .then(() => obtenerManifiestosPorEstado('sincronizado'))
    .then((sincronizados) => cargarTableroDesdeLista(sincronizados));
}

function cargarTableroAcopio() {
  const borrador = lotesEnCarga.length > 0
    ? [{ folioDonacion: 'BORRADOR', estatusSync: 'en_carga', lotes: lotesEnCarga }]
    : [];
  return Promise.all([
    obtenerManifiestosPorEstado('en_carga'),
    obtenerManifiestosPorEstado('pendiente'),
    obtenerManifiestosPorEstado('sincronizado')
  ])
    .then((resultados) => {
      const todos = [].concat(borrador, resultados[0], resultados[1], resultados[2]);
      return cargarTableroDesdeLista(todos);
    })
    .catch((err) => console.error('Error cargando el tablero de acopio:', err));
}

function cargarTableroDesdeLista(manifiestos) {
  const contenedor = document.getElementById('contenedor-tablero');
  renderizarTableroAcopio(contenedor, manifiestos);
}

// =========================================================================
// Vista: Lista de lotes en carga y resumen de pesos
// =========================================================================
function renderizarLotes() {
  const lista = document.getElementById('lista-lotes');
  lista.innerHTML = '';

  lotesEnCarga.forEach((lote) => {
    const item = document.createElement('li');
    const nombre = document.createElement('strong');
    nombre.textContent = (lote.descripcionProducto || 'Lote') + ' · ' + (lote.cantidadCajas || 0) + ' cajas';
    const valores = document.createElement('span');
    const neto = lote.estadoSanitario === 'merma_descarte'
      ? 0
      : (Number(lote.pesoBrutoKg) - Number(lote.pesoMermaKg));
    valores.textContent = 'Bruto: ' + (Number(lote.pesoBrutoKg) || 0) + ' kg · Merma: ' + (Number(lote.pesoMermaKg) || 0) + ' kg · Neto: ' + neto + ' kg';
    item.appendChild(nombre);
    item.appendChild(valores);
    lista.appendChild(item);
  });

  const brutoTotal = lotesEnCarga.reduce((acumulado, lote) => acumulado + (Number(lote.pesoBrutoKg) || 0), 0);
  const mermaTotal = lotesEnCarga.reduce((acumulado, lote) => acumulado + (Number(lote.pesoMermaKg) || 0), 0);
  const netoTotal = lotesEnCarga.reduce(
    (acumulado, lote) => acumulado + (lote.estadoSanitario === 'merma_descarte' ? 0 : (Number(lote.pesoBrutoKg) - Number(lote.pesoMermaKg))),
    0
  );
  document.getElementById('resumen-pesos').textContent =
    'Bruto: ' + brutoTotal + ' kg | Merma: ' + mermaTotal + ' kg | Neto Apto: ' + netoTotal + ' kg';
}

function generarFolio() {
  return 'DON-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 90 + 10);
}

function cargarCatalogosIniciales() {
  // Flujo: initDB -> fetch de catalogos -> guardar en IndexedDB -> leer de IndexedDB -> poblar selects.
  return initDB()
    .then(() => Promise.all([
      fetch('./data/cadenas.json').then((respuesta) => respuesta.json()),
      fetch('./data/categorias.json').then((respuesta) => respuesta.json())
    ]))
    .then((respuestas) => {
      return Promise.all([
        guardarCatalogo(STORES.CADENAS, respuestas[0]),
        guardarCatalogo(STORES.CATEGORIAS, respuestas[1])
      ]);
    })
    .then(() => Promise.all([
      obtenerCatalogo(STORES.CADENAS),
      obtenerCatalogo(STORES.CATEGORIAS)
    ]))
    .then(([cadenas, categorias]) => {
      const selRec = document.getElementById('select-recolector');
      fetch('./data/recolectores.json').then((r) => r.json()).then((recolectores) => {
        recolectores.forEach((recolector) => {
          selRec.innerHTML += `<option value="${recolector.idRecolector}">${recolector.nombreCompleto} - ${recolector.numeroUnidad}</option>`;
        });
      });

      const selSuc = document.getElementById('select-sucursal');
      cadenas.forEach((c) => {
        selSuc.innerHTML += `<option value="${c.idSucursal}" data-lat="${c.latitudAnden}" data-lng="${c.longitudAnden}">${c.nombreCadena} (${c.sucursal})</option>`;
      });

      const selCat = document.getElementById('select-categoria');
      categorias.forEach((cat) => {
        selCat.innerHTML += `<option value="${cat.idCategoria}" data-frio="${cat.requiereRefrigeracion}">${cat.nombreCategoria}</option>`;
      });
    })
    .catch((err) => console.error('Error cargando catálogos:', err));
}
