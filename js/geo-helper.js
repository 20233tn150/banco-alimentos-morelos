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

const PAUSA_REINTENTO_MS = 1000;

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Una lectura de getCurrentPosition envuelta en Promise.
function leerPosicion(timeoutMs) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 0
    });
  });
}

// Mejor lectura GPS disponible: la primera lectura suele ser imprecisa, así que
// se repite getCurrentPosition hasta lograr <= 50 m o agotar TIMEOUT_GPS_MS.
// Resuelve con la mejor posición obtenida; rechaza con { motivo } si no hubo ninguna.
function obtenerPosicion() {
  if (!('geolocation' in navigator)) {
    return Promise.reject({ motivo: 'no_soportado' });
  }

  const limite = Date.now() + TIMEOUT_GPS_MS;
  let mejor = null;

  const intentar = () => {
    const restante = limite - Date.now();
    if (restante <= 0) {
      return mejor ? Promise.resolve(mejor) : Promise.reject({ motivo: 'timeout' });
    }
    return leerPosicion(restante)
      .then((pos) => {
        if (!mejor || pos.coords.accuracy < mejor.coords.accuracy) mejor = pos;
        if (pos.coords.accuracy <= PRECISION_MAXIMA_METROS) return mejor;
        return esperar(PAUSA_REINTENTO_MS).then(intentar);
      })
      .catch((err) => {
        if (err && err.motivo) throw err;
        if (mejor) return mejor;
        // code: 1 PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT
        throw { motivo: err && err.code === 1 ? 'permiso_denegado' : err && err.code === 2 ? 'sin_senal' : 'timeout' };
      });
  };

  return intentar();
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