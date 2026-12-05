// INTEGRANTE 3: Módulo de Cámara, Compresión Canvas 800px y Liberación (RN-05, RN-06)
// RESTRICCIÓN: Cero async/await. Solo Promises.

export function iniciarCamara(videoElement) {
  return new Promise((resolve, reject) => {
    // TODO Integrante 3: Invocar navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    reject(new Error('iniciarCamara pendiente de implementar por Integrante 3'));
  });
}

export function capturarYComprimir(videoElement, stream) {
  return new Promise((resolve, reject) => {
    // TODO Integrante 3: Redimensionar en <canvas> a max 800px ancho, JPEG calidad 0.7 y ejecutar track.stop()
    reject(new Error('capturarYComprimir pendiente de implementar por Integrante 3'));
  });
}
