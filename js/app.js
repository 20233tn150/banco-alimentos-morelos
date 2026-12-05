// ORQUESTADOR PRINCIPAL - Registro de SW, Instalabilidad y Navegación (Integrante 1 + Equipo)
// RESTRICCIÓN: Cero async/await.

let deferredPrompt = null;

document.addEventListener('DOMContentLoaded', () => {
  registrarServiceWorker();
  configurarInstalacionPWA();
  configurarEstadoRed();
  configurarNavegacion();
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
  Promise.all([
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
    })
    .catch((err) => console.error('Error cargando catálogos:', err));
}
