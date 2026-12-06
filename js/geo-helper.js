// INTEGRANTE 3: Módulo de Geolocalización y Plan B (RN-01)
// RESTRICCIÓN: Cero async/await. Solo Promises.
// Debe invocarse únicamente tras aceptar la tarjeta de Pre-Permiso GPS.

const RADIO_MAXIMO_METROS = 150;
const PRECISION_MAXIMA_METROS = 50;
const TIMEOUT_GPS_MS = 15000;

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

function obtenerPosicion() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('GEOLOCATION_NO_SOPORTADA'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: TIMEOUT_GPS_MS,
      maximumAge: 0
    });
  });
}

export function validarLlegadaAnden(latTienda, lngTienda) {
  const planB = { validacion: 'plan_b_manual', coords: null, distanciaMetros: null };

  return obtenerPosicion()
    .then((pos) => {
      const precision = pos.coords.accuracy;
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const coords = { lat, lng, precisionMetros: Math.round(precision) };

      // Precisión insuficiente (p. ej. andén subterráneo): Plan B con folio físico
      if (precision > PRECISION_MAXIMA_METROS) {
        return { validacion: 'plan_b_manual', coords, distanciaMetros: null };
      }

      const distanciaMetros = Math.round(calcularDistanciaMetros(lat, lng, latTienda, lngTienda));
      const validacion = distanciaMetros > RADIO_MAXIMO_METROS ? 'fuera_rango' : 'en_anden';
      return { validacion, coords, distanciaMetros };
    })
    // Permiso denegado, TIMEOUT, POSITION_UNAVAILABLE o API no soportada
    .catch(() => planB);
}
