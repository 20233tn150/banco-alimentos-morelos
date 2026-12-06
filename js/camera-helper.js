// INTEGRANTE 3: Módulo de Cámara, Compresión Canvas 800px y Liberación (RN-05, RN-06)
// RESTRICCIÓN: Cero async/await. Solo Promises.
// Debe invocarse únicamente tras aceptar la tarjeta de Pre-Permiso de cámara.

const ANCHO_MAXIMO_PX = 800;
const CALIDAD_JPEG = 0.7;

export function iniciarCamara(videoElement) {
  return new Promise((resolve, reject) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      reject(new Error('CAMARA_NO_SOPORTADA'));
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((stream) => {
        videoElement.srcObject = stream;
        videoElement.setAttribute('playsinline', '');
        videoElement.muted = true;
        const reproduccion = videoElement.play();
        const listo = reproduccion && typeof reproduccion.then === 'function'
          ? reproduccion
          : Promise.resolve();
        return listo.then(() => resolve(stream)).catch((err) => {
          detenerStream(stream);
          reject(err);
        });
      })
      .catch(reject);
  });
}

function detenerStream(stream) {
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
  }
}

export function capturarYComprimir(videoElement, stream) {
  return new Promise((resolve, reject) => {
    try {
      const anchoOrigen = videoElement.videoWidth;
      const altoOrigen = videoElement.videoHeight;
      if (!anchoOrigen || !altoOrigen) {
        throw new Error('VIDEO_SIN_FRAMES');
      }

      const escala = Math.min(1, ANCHO_MAXIMO_PX / anchoOrigen);
      const canvas = document.createElement('canvas'); // oculto: nunca se agrega al DOM
      canvas.width = Math.round(anchoOrigen * escala);
      canvas.height = Math.round(altoOrigen * escala);
      canvas.getContext('2d').drawImage(videoElement, 0, 0, canvas.width, canvas.height);

      const base64 = canvas.toDataURL('image/jpeg', CALIDAD_JPEG);
      resolve(base64);
    } catch (err) {
      reject(err);
    } finally {
      // Libera la cámara siempre, con éxito o error
      detenerStream(stream);
      videoElement.srcObject = null;
    }
  });
}
