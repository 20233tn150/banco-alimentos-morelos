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
let manifiestoEnCurso = null;

document.addEventListener('DOMContentLoaded', () => {
  registrarServiceWorker();
  configurarInstalacionPWA();
  configurarEstadoRed();
  configurarNavegacion();
  configurarModuloNegocio();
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
    fetch('./data/recolectores.json').then((r) => r.json()),
    fetch('./data/cadenas.json').then((r) => r.json()),
    fetch('./data/categorias.json').then((r) => r.json())
  ])
    .then(([recolectores, cadenas, categorias]) => {
      const selRec = document.getElementById('select-recolector');
      recolectores.forEach((r) => {
        selRec.innerHTML += `<option value="${r.idRecolector}">${r.nombreCompleto} - ${r.numeroUnidad}</option>`;
      });

      const selSuc = document.getElementById('select-sucursal');
      cadenas.forEach((c) => {
        selSuc.innerHTML += `<option value="${c.idSucursal}" data-lat="${c.latitudAnden}" data-lng="${c.longitudAnden}">${c.nombreCadena} (${c.sucursal})</option>`;
      });

      const selCat = document.getElementById('select-categoria');
      categorias.forEach((cat) => {
        selCat.innerHTML += `<option value="${cat.idCategoria}" data-frio="${cat.requiereRefrigeracion}">${cat.nombreCategoria}</option>`;
      });

      categoriasCache = Array.isArray(categorias) ? categorias : [];

      Promise.all([
        guardarCatalogo(STORES.CADENAS, cadenas).catch((err) => {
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

/**
 * RN-04 visual: muestra el checkbox de cadena de frío solo cuando la
 * categoría seleccionada requiere refrigeración.
 */
function actualizarVistaCategoria() {
  const categoria = buscarCategoriaSeleccionada();
  const caja = document.getElementById('box-cadena-frio');
  const check = document.getElementById('check-cadena-frio');

  if (!caja) {
    return;
  }

  if (categoria && categoria.requiereRefrigeracion === true) {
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

  const categoria = buscarCategoriaSeleccionada();
  const resultado = evaluarSemaforoCaducidad(fecha, categoria ? categoria.diasMinimosVigencia : 3);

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

function mostrarResultadoGps(mensaje, tipo, mostrarJustificacion) {
  const resultado = document.getElementById('resultado-gps');
  const campoJustificacion = document.getElementById('campo-justificacion-gps');

  if (resultado) {
    resultado.className = 'alert ' + (tipo === 'ok' ? 'alert-ok' : tipo === 'info' ? 'alert-info' : 'alert-error');
    resultado.setAttribute('role', 'status');
    resultado.textContent = mensaje;
  }
  if (campoJustificacion) {
    campoJustificacion.classList.toggle('hidden', !mostrarJustificacion);
  }
}

function describirMotivoPlanB(respuesta) {
  const base = 'No se pudo confirmar tu ubicación automáticamente. ';
  const cierre = ' Registra el folio físico de acceso del andén en el campo de abajo para continuar.';

  switch (respuesta.motivo) {
    case 'permiso_denegado':
      return base + 'El permiso de ubicación está bloqueado en el navegador. Actívalo en la configuración del sitio o usa el folio físico.' + cierre;
    case 'baja_precision':
      return base + 'La señal GPS es débil (precisión ±' + respuesta.coords.precisionMetros + ' m; se requieren 50 m o menos).' + cierre;
    case 'no_soportado':
      return base + 'Este dispositivo no admite geolocalización.' + cierre;
    case 'timeout':
      return base + 'Se agotó el tiempo de espera de la señal GPS.' + cierre;
    default:
      return base + 'No hay señal GPS disponible, por ejemplo en un andén subterráneo.' + cierre;
  }
}

function manejarValidarGps() {
  const coordenadas = obtenerCoordenadasSucursal();
  const boton = document.getElementById('btn-validar-gps');

  if (!coordenadas) {
    mostrarResultadoGps('Selecciona una cadena y sucursal para validar la ubicación.', 'error', false);
    return;
  }

  if (boton) {
    boton.disabled = true;
    boton.textContent = 'Obteniendo ubicación…';
  }
  mostrarResultadoGps('Buscando señal GPS. Esto puede tardar unos segundos.', 'info', false);

  validarLlegadaAnden(coordenadas.lat, coordenadas.lng)
    .then(function (respuesta) {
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
          false
        );
      } else if (respuesta.validacion === 'fuera_rango') {
        mostrarResultadoGps(
          'Estás a ' + respuesta.distanciaMetros + ' m de la sucursal (máximo permitido: 150 m). ' +
          'Acércate al andén y vuelve a validar, o registra el folio físico de acceso para continuar.',
          'error',
          true
        );
      } else {
        mostrarResultadoGps(describirMotivoPlanB(respuesta), 'error', true);
      }
    })
    .catch(function (error) {
      console.warn('[Negocio] Error inesperado al validar el GPS:', error);
      ubicacionValidada = {
        coords: { lat: null, lng: null, precisionMetros: null },
        validacion: 'manual_anden'
      };
      mostrarResultadoGps(describirMotivoPlanB({ motivo: 'sin_senal' }), 'error', true);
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

  const semaforo = evaluarSemaforoCaducidad(fechaCaducidad, categoria.diasMinimosVigencia);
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

  const validacion = validarLote(lote, categoria);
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
  mostrarAlertaLote('Lote agregado al manifiesto ' + manifiesto.folioDonacion + '.', 'ok');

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
      'Debes justificar la ubicación con el folio físico del andén para cerrar el manifiesto.',
      'error'
    );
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
            registrado
              ? 'Sincronización programada.'
              : 'Sin conexión: se sincronizará al volver en línea.',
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
