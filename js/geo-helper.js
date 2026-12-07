// INTEGRANTE 3: Módulo de Geolocalización y Plan B (RN-01)
// RESTRICCIÓN: Cero async/await. Solo Promises.
// Debe invocarse únicamente tras aceptar la tarjeta de Pre-Permiso GPS.

const RADIO_MAXIMO_METROS = 150;
const PRECISION_MAXIMA_METROS = 50;
const TIMEOUT_GPS_MS = 12000; // tiempo máximo para afinar la señal

function aRadianes(grados) {
  return (grados * Math.PI) / 180;
}

// Fórmula de Haversine: distancia en metros entre dos coordenadas
export function calcularDistanciaMetros(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = aRadianes(lat2 - lat1);
  const dLng = aRadianes(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(aRadianes(lat1)) * Math.cos(aRadianes(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Mejor lectura GPS disponible: se escucha la señal hasta lograr <= 50 m o agotar el tiempo.
// Resuelve con la mejor posición obtenida; rechaza con { motivo } si no hubo ninguna.
function obtenerPosicion() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject({ motivo: 'no_soportado' });
      return;
    }

    let mejor = null;
    let ultimoError = null;
    let terminado = false;
    let watchId = null;
    let temporizador = null;

    const terminar = () => {
      if (terminado) return;
      terminado = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(temporizador);
      if (mejor) {
        resolve(mejor);
      } else {
        reject({ motivo: ultimoError === 1 ? 'permiso_denegado' : ultimoError === 2 ? 'sin_senal' : 'timeout' });
      }
    };

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!mejor || pos.coords.accuracy < mejor.coords.accuracy) mejor = pos;
        if (pos.coords.accuracy <= PRECISION_MAXIMA_METROS) terminar();
      },
      (err) => {
        ultimoError = err.code;
        if (err.code === 1) terminar(); // permiso denegado: no tiene caso seguir esperando
      },
      { enableHighAccuracy: true, timeout: TIMEOUT_GPS_MS, maximumAge: 0 }
    );
    temporizador = setTimeout(terminar, TIMEOUT_GPS_MS);
  });
}

// Resuelve siempre: nunca rechaza. 'motivo' explica por qué se activó el Plan B.
export function validarLlegadaAnden(latTienda, lngTienda) {
  return obtenerPosicion()
    .then((pos) => {
      const precision = pos.coords.accuracy;
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const coords = { lat, lng, precisionMetros: Math.round(precision) };

      // Precisión insuficiente (p. ej. andén subterráneo o equipo sin GPS): Plan B con folio físico
      if (precision > PRECISION_MAXIMA_METROS) {
        return { validacion: 'manual_anden', motivo: 'baja_precision', coords, distanciaMetros: null };
      }

      const distanciaMetros = Math.round(calcularDistanciaMetros(lat, lng, latTienda, lngTienda));
      const validacion = distanciaMetros > RADIO_MAXIMO_METROS ? 'fuera_rango' : 'en_anden';
      return { validacion, motivo: null, coords, distanciaMetros };
    })
    .catch((err) => ({
      validacion: 'manual_anden',
      motivo: (err && err.motivo) || 'sin_senal',
      coords: null,
      distanciaMetros: null
    }));
}