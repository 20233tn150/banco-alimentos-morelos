// INTEGRANTE 3: Módulo de Geolocalización y Plan B (RN-01)
// RESTRICCIÓN: Cero async/await. Solo Promises.

export function validarLlegadaAnden(latTienda, lngTienda) {
  return new Promise((resolve) => {
    // TODO Integrante 3: Obtener GPS (accuracy <= 50m), calcular distancia Haversine (<= 150m)
    // Si falla o hay baja precisión, resolver con { validacion: 'plan_b_manual', coords: null, distanciaMetros: null }
    resolve({ validacion: 'plan_b_manual', coords: null, distanciaMetros: null });
  });
}
