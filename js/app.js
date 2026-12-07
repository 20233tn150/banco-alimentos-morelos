// ORQUESTADOR PRINCIPAL - Registro de SW, Instalabilidad y Navegación (Integrante 1 + Equipo)
// RESTRICCIÓN: Cero async/await.

import {
  evaluarSemaforoCaducidad,
  calcularPesoNeto,
  validarLote,
  requiereEvidenciaFoto
} from './business-rules.js';
import { calcularResumenAcopio, renderizarTableroAcopio } from './dashboard-ui.js';
import { STORES, guardarCatalogo, guardarManifiesto, obtenerManifiestosPorEstado } from './db-helper.js';
import { iniciarCamara, capturarYComprimir } from './camera-helper.js';
import { validarLlegadaAnden } from './geo-helper.js';
import { encolarSincronizacion } from './sync-helper.js';

let deferredPrompt = null;
let categoriasCache = [];
let cadenasCache = [];
let manifiestoEnCurso = null;

document.addEventListener('DOMContentLoaded', () => {
  registrarServiceWorker();
  configurarInstalacionPWA();
  configurarEstadoRed();
  configurarNavegacion();
  configurarModuloNegocio();
  cargarCatalogosIniciales().then(restaurarBorrador);
  reanudarSincronizacionPendiente();
});

/**
 * RN-07: si la app se cerró con un manifiesto en carga, se recupera el
 * borrador más reciente de IndexedDB para continuar capturando lotes.
 */
function restaurarBorrador() {
  return obtenerManifiestosPorEstado('en_carga')
    .then(function (borradores) {
      if (!borradores || borradores.length === 0 || manifiestoEnCurso) {
        return;
      }

      const borrador = borradores.slice().sort(function (a, b) {
        return (b.timestampLlegada || 0) - (a.timestampLlegada || 0);
      })[0];

      manifiestoEnCurso = borrador;
      ubicacionValidada = {
        coords: borrador.coordenadasAnden,
        validacion: borrador.validacionUbicacion
      };
      evidenciaPendiente = borrador.evidenciaFotoBase64 || null;

      const selRec = document.getElementById('select-recolector');
      const selSuc = document.getElementById('select-sucursal');
      if (selRec) selRec.value = borrador.idRecolector;
      if (selSuc) selSuc.value = borrador.idSucursal;

      const inputJustificacion = document.getElementById('input-justificacion');
      if (inputJustificacion && borrador.observacionesRecoleccion) {
        inputJustificacion.value = borrador.observacionesRecoleccion;
        document.getElementById('campo-justificacion-gps').classList.remove('hidden');
      }

      if (evidenciaPendiente) {
        const preview = document.getElementById('preview-evidencia');
        if (preview) {
          preview.src = evidenciaPendiente;
          preview.classList.remove('hidden');
        }
      }

      renderizarLotesEnCarga();
      mostrarNotificacion('Se recuperó el manifiesto en carga ' + borrador.folioDonacion + '.', 'ok');
    })
    .catch(function (error) {
      console.warn('[Negocio] No se pudo recuperar el borrador:', error);
    });
}

/**
 * Al abrir la app, si quedaron manifiestos 'pendiente' (por ejemplo en iOS,
 * donde no existe SyncManager y la app se cerró sin red), se vuelve a encolar.
 */
function reanudarSincronizacionPendiente() {
  obtenerManifiestosPorEstado('pendiente')
    .then(function (pendientes) {
      if (pendientes && pendientes.length > 0) {
        return encolarSincronizacion();
      }
      return false;
    })
    .catch(function (error) {
      console.warn('[Sync] No se pudieron revisar los pendientes:', error);
    });
}

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => console.log('SW registrado en scope:', reg.scope))
      .catch((err) => console.error('Error registrando SW:', err));
  }
}

function configurarInstalacionPWA() {
  const banner = document.getElementById('banner-instalacion');
  const btnInstalar = document.getElementById('btn-instalar-pwa');
  const guiaIos = document.getElementById('guia-ios');

  // Android / Chrome
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    banner.classList.remove('hidden');
    btnInstalar.classList.remove('hidden');
  });

  btnInstalar.addEventListener('click', () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    deferredPrompt.userChoice.then(() => {
      deferredPrompt = null;
      banner.classList.add('hidden');
    });
  });

  // Detección iOS / Safari
  const esIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const esStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (esIOS && !esStandalone) {
    banner.classList.remove('hidden');
    guiaIos.classList.remove('hidden');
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
      document.getElementById(btn.dataset.view).classList.remove('hidden');
    });
  });
}

function cargarCatalogosIniciales() {
  return Promise.all([
    fetch('./data/recolectores.json', { cache: 'no-cache' }).then((r) => r.json()),
    fetch('./data/cadenas.json', { cache: 'no-cache' }).then((r) => r.json()),
    fetch('./data/categorias.json', { cache: 'no-cache' }).then((r) => r.json())
  ])
    .then(([recolectores, cadenas, categorias]) => {
      const selRec = document.getElementById('select-recolector');
      recolectores.forEach((r) => {
        selRec.innerHTML += `<option value="${r.idRecolector}">${r.nombreCompleto} - ${r.numeroUnidad}</option>`;
      });

      const cadenasActivas = cadenas.filter((c) => c.activa !== false);
      cadenasCache = cadenasActivas;

      const selSuc = document.getElementById('select-sucursal');
      cadenasActivas.forEach((c) => {
        selSuc.innerHTML += `<option value="${c.idSucursal}" data-lat="${c.latitudAnden}" data-lng="${c.longitudAnden}">${c.nombreCadena} (${c.sucursal})</option>`;
      });

      const selCat = document.getElementById('select-categoria');
      categorias.forEach((cat) => {
        selCat.innerHTML += `<option value="${cat.idCategoria}" data-frio="${cat.requiereRefrigeracion}">${cat.nombreCategoria}</option>`;
      });

      categoriasCache = Array.isArray(categorias) ? categorias : [];

      Promise.all([
        guardarCatalogo(STORES.CADENAS, cadenasActivas).catch((err) => {
          console.warn('[Catálogos] No se pudieron guardar las cadenas en IndexedDB:', err);
        }),
        guardarCatalogo(STORES.CATEGORIAS, categorias).catch((err) => {
          console.warn('[Catálogos] No se pudieron guardar las categorías en IndexedDB:', err);
        })
      ]);

      actualizarVistaCategoria();
      actualizarSemaforoVistaPrevia();
    })
    .catch((err) => console.error('Error cargando catálogos:', err));
}

// ============================================================================
// INTEGRANTE 4: Lógica de negocio, captura de lotes y tablero de acopio
// ============================================================================

let camaraStream = null;
let evidenciaPendiente = null;
let ubicacionValidada = null;

/**
 * Conecta el formulario de lotes, el botón de cierre y el tablero con las
 * reglas puras de business-rules.js. No altera la navegación ni el App Shell.
 */
function configurarModuloNegocio() {
  const formLote = document.getElementById('form-lote');
  const btnCerrar = document.getElementById('btn-cerrar-manifiesto');
  const selectCategoria = document.getElementById('select-categoria');
  const inputCaducidad = document.getElementById('input-caducidad');

  if (formLote) {
    formLote.addEventListener('submit', manejarAgregarLote);
  }

  if (btnCerrar) {
    btnCerrar.addEventListener('click', manejarCerrarManifiesto);
  }

  if (selectCategoria) {
    selectCategoria.addEventListener('change', actualizarVistaCategoria);
  }

  if (inputCaducidad) {
    inputCaducidad.addEventListener('change', actualizarSemaforoVistaPrevia);
  }

  // Si cambia la sucursal o el recolector, el manifiesto en carga se actualiza
  // y la ubicación debe validarse de nuevo contra el andén correcto.
  ['select-sucursal', 'select-recolector'].forEach(function (id) {
    const select = document.getElementById(id);
    if (!select) {
      return;
    }
    select.addEventListener('change', function () {
      if (id === 'select-sucursal') {
        ubicacionValidada = null;
        mostrarResultadoGps('', 'info', null);
        document.getElementById('resultado-gps').classList.add('hidden');
        actualizarVistaCategoria(); // RN-04: la sucursal puede exigir cadena de frío
      }
      if (!manifiestoEnCurso) {
        return;
      }
      manifiestoEnCurso.idSucursal = document.getElementById('select-sucursal').value;
      manifiestoEnCurso.idRecolector = document.getElementById('select-recolector').value;
      if (id === 'select-sucursal') {
        manifiestoEnCurso.validacionUbicacion = 'manual_anden';
        manifiestoEnCurso.coordenadasAnden = { lat: null, lng: null, precisionMetros: null };
      }
      persistirManifiesto();
    });
  });

  const btnValidarGps = document.getElementById('btn-validar-gps');
  if (btnValidarGps) {
    btnValidarGps.addEventListener('click', manejarValidarGps);
  }

  const btnAbrirCamara = document.getElementById('btn-abrir-camara');
  if (btnAbrirCamara) {
    btnAbrirCamara.addEventListener('click', manejarAbrirCamara);
  }

  const btnCapturarFoto = document.getElementById('btn-capturar-foto');
  if (btnCapturarFoto) {
    btnCapturarFoto.addEventListener('click', manejarCapturarFoto);
  }

  if ('serviceWorker' in navigator && navigator.serviceWorker.addEventListener) {
    navigator.serviceWorker.addEventListener('message', function (event) {
      if (event.data && event.data.tipo === 'SYNC_COMPLETADO') {
        mostrarNotificacion('Manifiesto ' + event.data.folio + ' sincronizado.', 'ok');
        actualizarTablero();
      }
    });
  }

  document.querySelectorAll('.tab-btn').forEach(function (boton) {
    boton.addEventListener('click', function () {
      if (boton.dataset.view === 'vista-tablero') {
        actualizarTablero();
      }
    });
  });

  actualizarTablero();
}

/**
 * Busca en el catálogo la categoría seleccionada en el formulario.
 */
function buscarCategoriaSeleccionada() {
  const select = document.getElementById('select-categoria');
  if (!select || !select.value) {
    return null;
  }

  return categoriasCache.filter(function (categoria) {
    return categoria.idCategoria === select.value;
  })[0] || null;
}

function sucursalRequiereCadenaFrio() {
  const select = document.getElementById('select-sucursal');
  if (!select || !select.value) {
    return false;
  }

  const cadena = cadenasCache.filter(function (item) {
    return item.idSucursal === select.value;
  })[0];

  return Boolean(cadena && cadena.requiereCadenaFrio === true);
}

/**
 * RN-04 visual: muestra el checkbox cuando la categoría o la sucursal
 * seleccionada requieren refrigeración.
 */
function actualizarVistaCategoria() {
  const categoria = buscarCategoriaSeleccionada();
  const caja = document.getElementById('box-cadena-frio');
  const check = document.getElementById('check-cadena-frio');

  if (!caja) {
    return;
  }

  if ((categoria && categoria.requiereRefrigeracion === true) || sucursalRequiereCadenaFrio()) {
    caja.classList.remove('hidden');
  } else {
    caja.classList.add('hidden');
    if (check) {
      check.checked = false;
    }
  }

  actualizarSemaforoVistaPrevia();
}

/**
 * RN-02 visual: actualiza el semáforo del formulario mientras se captura
 * la fecha de caducidad.
 */
function actualizarSemaforoVistaPrevia() {
  const caja = document.getElementById('alerta-semaforo');
  const input = document.getElementById('input-caducidad');

  if (!caja) {
    return;
  }

  const punto = caja.querySelector('.semaforo-dot');
  const texto = caja.querySelector('span:not(.semaforo-dot)');
  const fecha = input ? input.value : '';

  if (!fecha) {
    if (punto) {
      punto.style.background = 'var(--warning)';
    }
    if (texto) {
      texto.textContent = 'Semáforo sanitario: Pendiente';
    }
    return;
  }

  const resultado = evaluarSemaforoCaducidad(fecha);

  if (punto) {
    if (resultado.estado === 'apto') {
      punto.style.background = 'var(--success)';
    } else if (resultado.estado === 'consumo_inmediato') {
      punto.style.background = 'var(--warning)';
    } else {
      punto.style.background = 'var(--danger)';
    }
  }

  if (!texto) {
    return;
  }

  if (resultado.error) {
    texto.textContent = 'Semáforo sanitario: ' + resultado.error;
  } else if (resultado.estado === 'apto') {
    texto.textContent = 'Semáforo sanitario: Apto (' + resultado.diasRestantes + ' días)';
  } else if (resultado.estado === 'consumo_inmediato') {
    texto.textContent = 'Semáforo sanitario: Consumo inmediato (' + resultado.diasRestantes + ' días)';
  } else {
    texto.textContent = 'Semáforo sanitario: Merma / descarte (caducado)';
  }
}

function mostrarErrorSemaforo(mensaje) {
  mostrarAlertaLote(mensaje, 'error');
}

// Mensaje visible junto al botón "Agregar lote" (los errores ya no pasan inadvertidos)
function mostrarAlertaLote(mensaje, tipo) {
  const formulario = document.getElementById('form-lote');
  if (!formulario) {
    return;
  }

  let alerta = document.getElementById('alerta-lote');
  if (!alerta) {
    alerta = document.createElement('div');
    alerta.id = 'alerta-lote';
    alerta.setAttribute('role', 'alert');
    formulario.appendChild(alerta);
  }

  alerta.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : 'alert-error');
  alerta.textContent = mensaje;
  alerta.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  if (tipo === 'ok') {
    clearTimeout(mostrarAlertaLote.temporizador);
    mostrarAlertaLote.temporizador = setTimeout(function () {
      if (alerta.parentNode) {
        alerta.parentNode.removeChild(alerta);
      }
    }, 4000);
  }
}
function mostrarMensajeCamara(mensaje) {
  const seccion = document.getElementById('seccion-camara');
  if (!seccion) {
    return;
  }

  let parrafo = document.getElementById('mensaje-camara');
  if (!parrafo) {
    parrafo = document.createElement('p');
    parrafo.id = 'mensaje-camara';
    seccion.appendChild(parrafo);
  }

  parrafo.textContent = mensaje;
}

function obtenerCoordenadasSucursal() {
  const select = document.getElementById('select-sucursal');
  if (!select || !select.value) {
    return null;
  }

  const opcion = select.options[select.selectedIndex];
  const lat = Number(opcion.getAttribute('data-lat'));
  const lng = Number(opcion.getAttribute('data-lng'));

  if (!isFinite(lat) || !isFinite(lng)) {
    return null;
  }

  return { lat: lat, lng: lng };
}

// Textos del campo de justificación según RN-01:
// fuera_rango -> justificación escrita; manual_anden -> folio físico de acceso (Plan B).
const TEXTOS_JUSTIFICACION = {
  fuera_rango: {
    etiqueta: 'Justificación de llegada fuera de rango',
    placeholder: 'Ej. El andén de proveedores está en la calle posterior'
  },
  manual_anden: {
    etiqueta: 'Folio físico de acceso de proveedores (Plan B)',
    placeholder: 'Ej. Folio #4821 - Andén subterráneo'
  }
};

// modoJustificacion: null (oculto) | 'fuera_rango' | 'manual_anden'
function mostrarResultadoGps(mensaje, tipo, modoJustificacion) {
  const resultado = document.getElementById('resultado-gps');
  const campoJustificacion = document.getElementById('campo-justificacion-gps');

  if (resultado) {
    resultado.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : tipo === 'info' ? 'alert-info' : 'alert-error');
    resultado.setAttribute('role', 'status');
    resultado.textContent = mensaje;
  }
  if (campoJustificacion) {
    campoJustificacion.classList.toggle('hidden', !modoJustificacion);
  }

  const textos = TEXTOS_JUSTIFICACION[modoJustificacion];
  if (textos) {
    const etiqueta = document.querySelector('label[for="input-justificacion"]');
    const input = document.getElementById('input-justificacion');
    if (etiqueta) {
      etiqueta.textContent = textos.etiqueta;
    }
    if (input) {
      input.placeholder = textos.placeholder;
    }
  }
}

function describirMotivoPlanB(respuesta) {
  const cierre = ' Captura el folio físico de acceso de proveedores para continuar.';

  switch (respuesta.motivo) {
    case 'permiso_denegado':
      return 'El permiso de ubicación está bloqueado. Actívalo en la configuración del navegador y vuelve a validar.' + cierre;
    case 'baja_precision':
      return 'Señal GPS insuficiente: precisión de ±' + respuesta.coords.precisionMetros +
        ' m (se requieren 50 m o menos). Sal a cielo abierto y vuelve a validar.' + cierre;
    case 'no_soportado':
      return 'Este dispositivo no admite geolocalización.' + cierre;
    case 'timeout':
      return 'No se obtuvo señal GPS a tiempo, algo común en andenes subterráneos.' + cierre;
    default:
      return 'No hay señal GPS disponible en este punto.' + cierre;
  }
}

function manejarValidarGps() {
  const coordenadas = obtenerCoordenadasSucursal();
  const boton = document.getElementById('btn-validar-gps');

  if (!coordenadas) {
    mostrarResultadoGps('Selecciona una cadena y sucursal para validar la ubicación.', 'error', null);
    return;
  }

  if (boton) {
    boton.disabled = true;
    boton.textContent = 'Obteniendo ubicación…';
  }
  mostrarResultadoGps('Buscando señal GPS. Esto puede tardar unos segundos.', 'info', null);

  validarLlegadaAnden(coordenadas.lat, coordenadas.lng)
    .then(function (respuesta) {
      console.log('[Negocio] Resultado GPS:', respuesta);
      const coords = respuesta.coords || { lat: null, lng: null, precisionMetros: null };
      ubicacionValidada = { coords: coords, validacion: respuesta.validacion };

      const manifiesto = obtenerOCrearManifiesto();
      if (manifiesto) {
        manifiesto.coordenadasAnden = coords;
        manifiesto.validacionUbicacion = respuesta.validacion;
      }

      if (respuesta.validacion === 'en_anden') {
        mostrarResultadoGps(
          'Ubicación confirmada en el andén (a ' + respuesta.distanciaMetros + ' m de la sucursal, precisión ±' + coords.precisionMetros + ' m).',
          'ok',
          null
        );
      } else if (respuesta.validacion === 'fuera_rango') {
        mostrarResultadoGps(
          'Estás a ' + respuesta.distanciaMetros + ' m de la sucursal (máximo permitido: 150 m). ' +
          'Acércate al andén y vuelve a validar, o escribe una justificación para continuar.',
          'error',
          'fuera_rango'
        );
      } else {
        mostrarResultadoGps(describirMotivoPlanB(respuesta), 'error', 'manual_anden');
      }
    })
    .catch(function (error) {
      console.warn('[Negocio] Error inesperado al validar el GPS:', error);
      ubicacionValidada = {
        coords: { lat: null, lng: null, precisionMetros: null },
        validacion: 'manual_anden'
      };
      mostrarResultadoGps(describirMotivoPlanB({ motivo: 'sin_senal' }), 'error', 'manual_anden');
    })
    .then(function () {
      if (boton) {
        boton.disabled = false;
        boton.textContent = 'Validar Ubicación en Andén';
      }
    });
}

function manejarAbrirCamara() {
  const video = document.getElementById('video-evidencia');
  const contenedor = document.getElementById('contenedor-video');
  if (!video || !contenedor) {
    return;
  }

  if (camaraStream) {
    camaraStream.getTracks().forEach(function (track) {
      track.stop();
    });
    camaraStream = null;
  }

  iniciarCamara(video)
    .then(function (stream) {
      camaraStream = stream;
      contenedor.classList.remove('hidden');
      mostrarMensajeCamara('Cámara activa. Toma la foto de la evidencia.');
    })
    .catch(function (error) {
      console.warn('[Negocio] No se pudo iniciar la cámara:', error);
      mostrarMensajeCamara('No se pudo activar la cámara. Revisa los permisos del navegador.');
    });
}

function manejarCapturarFoto() {
  const video = document.getElementById('video-evidencia');
  const preview = document.getElementById('preview-evidencia');
  const contenedor = document.getElementById('contenedor-video');
  if (!video || !preview) {
    return;
  }

  capturarYComprimir(video, camaraStream)
    .then(function (base64) {
      evidenciaPendiente = base64;
      preview.src = base64;
      preview.classList.remove('hidden');

      const manifiesto = obtenerOCrearManifiesto();
      if (manifiesto) {
        manifiesto.evidenciaFotoBase64 = base64;
      }
      camaraStream = null;
      if (contenedor) {
        contenedor.classList.add('hidden');
      }
      mostrarMensajeCamara('Evidencia capturada y comprimida a 800 px.');
      actualizarAvisoEvidencia();
    })
    .catch(function (error) {
      console.warn('[Negocio] No se pudo capturar la foto:', error);
      camaraStream = null;
      if (contenedor) {
        contenedor.classList.add('hidden');
      }
      mostrarMensajeCamara('No se pudo capturar la foto. Intenta de nuevo.');
    });
}

/**
 * Crea el manifiesto en memoria la primera vez que se captura un lote o se
 * intenta cerrar. Los datos de GPS/los completa Integrante 3 al integrar su
 * módulo; aquí se usa Plan B manual como valor seguro por defecto.
 */
function obtenerOCrearManifiesto() {
  if (manifiestoEnCurso) {
    return manifiestoEnCurso;
  }

  const selectRecolector = document.getElementById('select-recolector');
  const selectSucursal = document.getElementById('select-sucursal');
  const idRecolector = selectRecolector ? selectRecolector.value : '';
  const idSucursal = selectSucursal ? selectSucursal.value : '';

  if (!idRecolector || !idSucursal) {
    return null;
  }

  const inputJustificacion = document.getElementById('input-justificacion');

  // Al iniciar un manifiesto nuevo se limpia cualquier mensaje del cierre anterior.
  const alertaAnterior = document.getElementById('alerta-cierre');
  if (alertaAnterior) {
    alertaAnterior.remove();
  }

  manifiestoEnCurso = {
    folioDonacion: generarFolioDonacion(),
    idSucursal: idSucursal,
    idRecolector: idRecolector,
    timestampLlegada: Date.now(),
    timestampCierre: null,
    coordenadasAnden: ubicacionValidada ? ubicacionValidada.coords : {
      lat: null,
      lng: null,
      precisionMetros: null
    },
    validacionUbicacion: ubicacionValidada ? ubicacionValidada.validacion : 'manual_anden',
    justificacionUbicacion: inputJustificacion ? inputJustificacion.value.trim() : '',
    observacionesRecoleccion: inputJustificacion ? inputJustificacion.value.trim() : '',
    lotes: [],
    evidenciaFotoBase64: evidenciaPendiente,
    estatusSync: 'en_carga'
  };

  return manifiestoEnCurso;
}

function generarFolioDonacion() {
  const ahora = new Date();
  const anio = ahora.getFullYear();
  const mes = String(ahora.getMonth() + 1).padStart(2, '0');
  const dia = String(ahora.getDate()).padStart(2, '0');
  const consecutivo = String(Math.floor(Math.random() * 900) + 100);

  return 'MAN-' + anio + mes + dia + '-' + consecutivo;
}

function generarIdLote() {
  return 'LOTE-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
}

/**
 * RN-02, RN-03 y RN-04: valida el formulario, clasifica el lote y lo agrega
 * al manifiesto en carga.
 */
function manejarAgregarLote(event) {
  event.preventDefault();

  if (categoriasCache.length === 0) {
    mostrarErrorSemaforo('Los catálogos aún se están cargando. Intenta de nuevo.');
    return;
  }

  const idCategoria = document.getElementById('select-categoria').value;
  const categoria = categoriasCache.filter(function (cat) {
    return cat.idCategoria === idCategoria;
  })[0] || null;
  const descripcion = document.getElementById('input-descripcion').value.trim();
  const cajas = Number(document.getElementById('input-cajas').value);
  const fechaCaducidad = document.getElementById('input-caducidad').value;
  const pesoBruto = Number(document.getElementById('input-peso-bruto').value);
  const pesoMerma = Number(document.getElementById('input-peso-merma').value);
  const cadenaFrio = document.getElementById('check-cadena-frio').checked;

  if (!categoria) {
    mostrarErrorSemaforo('Selecciona una categoría válida.');
    return;
  }

  if (!descripcion) {
    mostrarErrorSemaforo('Escribe la descripción del producto.');
    return;
  }

  if (!isFinite(cajas) || cajas <= 0) {
    mostrarErrorSemaforo('La cantidad de cajas debe ser mayor a 0.');
    return;
  }

  if (!fechaCaducidad) {
    mostrarErrorSemaforo('Selecciona la fecha de caducidad.');
    return;
  }

  const semaforo = evaluarSemaforoCaducidad(fechaCaducidad);
  const pesos = calcularPesoNeto(pesoBruto, pesoMerma, semaforo.estado);

  if (!pesos.valido) {
    mostrarErrorSemaforo(pesos.error);
    return;
  }

  const lote = {
    idLote: generarIdLote(),
    idCategoria: idCategoria,
    descripcionProducto: descripcion,
    cantidadCajas: cajas,
    pesoBrutoKg: pesoBruto,
    pesoMermaKg: pesoMerma,
    pesoNetoAprovechableKg: pesos.pesoNetoKg,
    fechaCaducidad: fechaCaducidad,
    estadoSanitario: semaforo.estado,
    cadenaFrioConfirmada: cadenaFrio === true
  };

  const requiereFrio = categoria.requiereRefrigeracion === true || sucursalRequiereCadenaFrio();
  const validacion = validarLote(lote, {
    requiereRefrigeracion: requiereFrio,
    nombreCategoria: categoria.nombreCategoria
  });
  if (!validacion.valido) {
    mostrarErrorSemaforo(validacion.errores.join(' '));
    return;
  }

  const manifiesto = obtenerOCrearManifiesto();
  if (!manifiesto) {
    mostrarErrorSemaforo('Selecciona recolector y sucursal antes de capturar lotes.');
    return;
  }

  manifiesto.lotes.push(lote);
  renderizarLotesEnCarga();

  const formulario = document.getElementById('form-lote');
  if (formulario) {
    formulario.reset();
  }
  actualizarVistaCategoria();
  actualizarSemaforoVistaPrevia();
  const avisoFoto = requiereEvidenciaFoto(manifiesto);
  mostrarAlertaLote(
    'Lote agregado al manifiesto ' + manifiesto.folioDonacion + '.' +
      (avisoFoto.obligatoria && !obtenerEvidenciaActual()
        ? ' Atención: ' + avisoFoto.motivo + ' Se pedirá foto al cerrar.'
        : ''),
    'ok'
  );

  persistirManifiesto().then(function () {
    actualizarTablero();
  });
}

function etiquetaSemaforo(estadoSanitario) {
  if (estadoSanitario === 'apto') {
    return 'APTO';
  }
  if (estadoSanitario === 'consumo_inmediato') {
    return 'CONSUMO INMEDIATO';
  }
  return 'DESCARTE';
}

function renderizarLotesEnCarga() {
  const lista = document.getElementById('lista-lotes');
  if (!lista) {
    return;
  }

  lista.textContent = '';

  const lotes = manifiestoEnCurso && Array.isArray(manifiestoEnCurso.lotes)
    ? manifiestoEnCurso.lotes
    : [];

  if (lotes.length === 0) {
    const vacio = document.createElement('li');
    vacio.textContent = 'Aún no hay lotes en este manifiesto.';
    lista.appendChild(vacio);
    actualizarResumenPesos();
    return;
  }

  lotes.forEach(function (lote) {
    const item = document.createElement('li');

    const detalle = document.createElement('span');
    const categoria = categoriasCache.filter(function (cat) {
      return cat.idCategoria === lote.idCategoria;
    })[0];
    const nombreCategoria = categoria ? categoria.nombreCategoria : lote.idCategoria;
    detalle.textContent = lote.descripcionProducto + ' · ' + nombreCategoria +
      ' · ' + lote.pesoNetoAprovechableKg + ' kg neto';

    const etiqueta = document.createElement('strong');
    etiqueta.textContent = etiquetaSemaforo(lote.estadoSanitario);

    if (lote.estadoSanitario === 'apto') {
      etiqueta.style.color = 'var(--success)';
    } else if (lote.estadoSanitario === 'consumo_inmediato') {
      etiqueta.style.color = 'var(--warning)';
    } else {
      etiqueta.style.color = 'var(--danger)';
    }

    item.appendChild(detalle);
    item.appendChild(etiqueta);
    lista.appendChild(item);
  });

  actualizarResumenPesos();
}

function redondearKg(valor) {
  return Math.round(valor * 10) / 10;
}

function actualizarResumenPesos() {
  const resumen = document.getElementById('resumen-pesos');
  if (!resumen) {
    return;
  }

  const manifiestos = manifiestoEnCurso ? [manifiestoEnCurso] : [];
  const datos = calcularResumenAcopio(manifiestos);

  resumen.textContent =
    'Bruto: ' + redondearKg(datos.totalBrutoKg) + ' kg | ' +
    'Merma: ' + redondearKg(datos.totalMermaKg) + ' kg | ' +
    'Neto Apto: ' + redondearKg(datos.totalAprovechableKg) + ' kg';

  actualizarAvisoEvidencia();
}

/**
 * RN-05 visual: en cuanto el manifiesto requiere foto (merma > 15% del bruto
 * o 0 kg aprovechables) se avisa en la tarjeta de cámara, antes del cierre.
 */
function actualizarAvisoEvidencia() {
  const seccion = document.getElementById('seccion-camara');
  if (!seccion) {
    return;
  }

  let aviso = document.getElementById('aviso-evidencia');
  const lotes = manifiestoEnCurso && Array.isArray(manifiestoEnCurso.lotes) ? manifiestoEnCurso.lotes : [];
  const evidencia = lotes.length > 0 ? requiereEvidenciaFoto(manifiestoEnCurso) : { obligatoria: false };

  if (!evidencia.obligatoria) {
    if (aviso) {
      aviso.remove();
    }
    return;
  }

  if (!aviso) {
    aviso = document.createElement('div');
    aviso.id = 'aviso-evidencia';
    aviso.setAttribute('role', 'alert');
    seccion.insertBefore(aviso, seccion.firstChild);
  }

  const tieneFoto = Boolean(obtenerEvidenciaActual());
  aviso.className = 'alert ' + (tieneFoto ? 'alert-ok' : 'alert-error');
  aviso.textContent = tieneFoto
    ? 'Evidencia fotográfica capturada. Ya puedes cerrar el manifiesto.'
    : 'Foto obligatoria antes de cerrar: ' + evidencia.motivo;
}

/**
 * Guarda el borrador del manifiesto en IndexedDB. Si el módulo de persistencia
 * todavía no está implementado, se avisa en consola y la captura continúa en
 * memoria para no bloquear el trabajo de campo.
 */
function persistirManifiesto() {
  if (!manifiestoEnCurso) {
    return Promise.resolve(false);
  }

  return guardarManifiesto(manifiestoEnCurso)
    .then(function () {
      return true;
    })
    .catch(function (error) {
      console.warn('[Negocio] No se pudo guardar el borrador en IndexedDB:', error);
      return false;
    });
}

/**
 * Toma la evidencia que el módulo de cámara (Integrante 3) dejó en la vista
 * previa. También admite que ya esté guardada en el manifiesto.
 */
function obtenerEvidenciaActual() {
  if (evidenciaPendiente) {
    return evidenciaPendiente;
  }

  if (manifiestoEnCurso && manifiestoEnCurso.evidenciaFotoBase64) {
    return manifiestoEnCurso.evidenciaFotoBase64;
  }

  const preview = document.getElementById('preview-evidencia');
  if (preview && preview.src && preview.src.indexOf('data:image') === 0) {
    return preview.src;
  }

  return null;
}

function mostrarAlertaCierre(mensaje, tipo) {
  const boton = document.getElementById('btn-cerrar-manifiesto');
  if (!boton || !boton.parentNode) {
    return;
  }

  let alerta = document.getElementById('alerta-cierre');
  if (!alerta) {
    alerta = document.createElement('div');
    alerta.id = 'alerta-cierre';
    boton.parentNode.insertBefore(alerta, boton);
  }

  alerta.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : 'alert-error');
  alerta.textContent = mensaje;
}

function mostrarNotificacion(mensaje, tipo) {
  let contenedor = document.getElementById('notificaciones-app');
  if (!contenedor) {
    contenedor = document.createElement('div');
    contenedor.id = 'notificaciones-app';
    contenedor.style.position = 'fixed';
    contenedor.style.top = '12px';
    contenedor.style.right = '12px';
    contenedor.style.zIndex = '9999';
    contenedor.style.maxWidth = '320px';
    document.body.appendChild(contenedor);
  }

  const alerta = document.createElement('div');
  alerta.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : 'alert-error');
  alerta.style.marginBottom = '8px';
  alerta.textContent = mensaje;
  contenedor.appendChild(alerta);

  setTimeout(function () {
    if (alerta.parentNode) {
      alerta.parentNode.removeChild(alerta);
    }
  }, 6000);
}

/**
 * RN-05 y RN-07: cierra el manifiesto. Exige evidencia fotográfica cuando la
 * merma supera el 15% o cuando la entrega queda en 0 kg. Al cerrar, pasa a
 * 'pendiente' en el Outbox.
 */
function manejarCerrarManifiesto() {
  const manifiesto = obtenerOCrearManifiesto();
  if (!manifiesto) {
    mostrarAlertaCierre('Selecciona recolector y sucursal para iniciar el manifiesto.', 'error');
    return;
  }

  const inputJustificacion = document.getElementById('input-justificacion');
  const justificacion = inputJustificacion ? inputJustificacion.value.trim() : '';
  manifiesto.justificacionUbicacion = justificacion;
  manifiesto.observacionesRecoleccion = justificacion;

  if (manifiesto.validacionUbicacion !== 'en_anden' && !justificacion) {
    mostrarAlertaCierre(
      manifiesto.validacionUbicacion === 'fuera_rango'
        ? 'No se puede cerrar: la llegada quedó fuera de rango. Escribe la justificación de ubicación.'
        : 'No se puede cerrar: valida la ubicación en el andén o captura el folio físico de acceso (Plan B).',
      'error'
    );
    const campoJustificacion = document.getElementById('campo-justificacion-gps');
    if (campoJustificacion) {
      campoJustificacion.classList.remove('hidden');
      mostrarResultadoGps(
        manifiesto.validacionUbicacion === 'fuera_rango'
          ? 'Ubicación fuera de rango: se requiere justificación escrita.'
          : 'Sin validación GPS: captura el folio físico de acceso de proveedores.',
        'error',
        manifiesto.validacionUbicacion === 'fuera_rango' ? 'fuera_rango' : 'manual_anden'
      );
      document.getElementById('input-justificacion').focus();
    }
    return;
  }

  manifiesto.evidenciaFotoBase64 = obtenerEvidenciaActual();

  const evidencia = requiereEvidenciaFoto(manifiesto);
  if (evidencia.obligatoria && !manifiesto.evidenciaFotoBase64) {
    mostrarAlertaCierre(
      'No se puede cerrar: se requiere evidencia fotográfica. ' + evidencia.motivo,
      'error'
    );
    return;
  }

  manifiesto.timestampCierre = Date.now();
  manifiesto.estatusSync = 'pendiente';

  const boton = document.getElementById('btn-cerrar-manifiesto');
  if (boton) {
    boton.disabled = true;
  }

  guardarManifiesto(manifiesto)
    .then(function () {
      mostrarAlertaCierre(
        'Manifiesto ' + manifiesto.folioDonacion + ' cerrado y enviado al Outbox.',
        'ok'
      );
      reiniciarManifiesto();
      actualizarTablero();

      encolarSincronizacion()
        .then(function (registrado) {
          console.log('[Negocio] Sincronización encolada:', registrado);
          mostrarNotificacion(
            navigator.onLine
              ? 'Enviando manifiesto al servidor…'
              : 'Sin conexión: el manifiesto se enviará automáticamente al recuperar la señal.',
            'ok'
          );
        })
        .catch(function (error) {
          console.warn('[Negocio] No se pudo encolar la sincronización:', error);
          mostrarNotificacion('No se pudo programar la sincronización.', 'error');
        });
    })
    .catch(function (error) {
      manifiesto.estatusSync = 'en_carga';
      manifiesto.timestampCierre = null;
      console.error('[Negocio] No se pudo cerrar el manifiesto:', error);
      mostrarAlertaCierre(
        'No se pudo guardar el manifiesto. Revisa el módulo de persistencia e intenta de nuevo.',
        'error'
      );
    })
    .then(function () {
      if (boton) {
        boton.disabled = false;
      }
    });
}

function reiniciarManifiesto() {
  manifiestoEnCurso = null;

  const lista = document.getElementById('lista-lotes');
  if (lista) {
    lista.textContent = '';
  }

  actualizarResumenPesos();

  const formulario = document.getElementById('form-lote');
  if (formulario) {
    formulario.reset();
  }

  const check = document.getElementById('check-cadena-frio');
  if (check) {
    check.checked = false;
  }

  actualizarVistaCategoria();
  actualizarSemaforoVistaPrevia();

  const preview = document.getElementById('preview-evidencia');
  if (preview) {
    preview.removeAttribute('src');
    preview.classList.add('hidden');
  }

  const contenedorVideo = document.getElementById('contenedor-video');
  if (contenedorVideo) {
    contenedorVideo.classList.add('hidden');
  }

  const mensajeCamara = document.getElementById('mensaje-camara');
  if (mensajeCamara) {
    mensajeCamara.textContent = '';
  }

  const resultadoGps = document.getElementById('resultado-gps');
  if (resultadoGps) {
    resultadoGps.classList.add('hidden');
  }

  const campoJustificacion = document.getElementById('campo-justificacion-gps');
  if (campoJustificacion) {
    campoJustificacion.classList.add('hidden');
  }

  const inputJustificacion = document.getElementById('input-justificacion');
  if (inputJustificacion) {
    inputJustificacion.value = '';
  }

  camaraStream = null;
  evidenciaPendiente = null;
  ubicacionValidada = null;
}

/**
 * Carga los manifiestos locales y sincronizados con Promise.all y pinta el
 * tablero. Si IndexedDB aún no está implementado, muestra el manifiesto en
 * memoria y registra el aviso en consola.
 */
function actualizarTablero() {
  const contenedor = document.getElementById('contenedor-tablero');
  if (!contenedor) {
    return;
  }

  contenedor.textContent = 'Cargando métricas de acopio...';

  fetch('./api/manifiestos?consulta=' + Date.now())
    .catch(function () {
      return null;
    });

  Promise.all([
    obtenerManifiestosPorEstado('en_carga'),
    obtenerManifiestosPorEstado('pendiente'),
    obtenerManifiestosPorEstado('sincronizado')
  ])
    .then(function (resultados) {
      const enCarga = Array.isArray(resultados[0]) ? resultados[0] : [];
      const pendientes = Array.isArray(resultados[1]) ? resultados[1] : [];
      const sincronizados = Array.isArray(resultados[2]) ? resultados[2] : [];
      const todos = enCarga.concat(pendientes, sincronizados);

      renderizarTableroAcopio(contenedor, todos);
    })
    .catch(function (error) {
      console.warn('[Tablero] No se pudo leer IndexedDB. Se muestra el manifiesto en memoria:', error);
      const enMemoria = manifiestoEnCurso ? [manifiestoEnCurso] : [];
      renderizarTableroAcopio(contenedor, enMemoria);
    });
}
