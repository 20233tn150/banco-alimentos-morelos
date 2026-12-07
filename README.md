# BancoAlimentos Morelos

PWA offline-first para la trazabilidad de recolección de alimentos perecederos y el control de mermas en bancos de alimentos.

## Restricciones

- 100% JavaScript Vanilla. Sin frameworks ni librerías externas.
- Cero `async/await`: toda la asincronía usa `new Promise()`, `.then()`, `.catch()` y `Promise.all()`.
- Módulos ES con importaciones relativas (`./`), compatibles con GitHub Pages sobre HTTPS.

## Módulos

| Integrante | Responsabilidad | Archivos |
|---|---|---|
| 1 | App Shell, instalación, Service Worker y caché | `index.html`, `manifest.json`, `css/styles.css`, `sw.js` |
| 2 | IndexedDB y Outbox | `js/db-helper.js`, `data/*.json` |
| 3 | GPS, cámara y sincronización | `js/geo-helper.js`, `js/camera-helper.js`, `js/sync-helper.js`, `sw.js` |
| 4 | Reglas sanitarias y tablero | `js/business-rules.js`, `js/dashboard-ui.js`, `js/app.js` |

## IndexedDB

Base de datos: `BancoAlimentosMorelosDB`, versión 1.

| Store | keyPath | Índice | Uso |
|---|---|---|---|
| `cadenas_tiendas` | `idSucursal` | — | Catálogo de sucursales activas (`activa`) con `requiereCadenaFrio` |
| `categorias_alimento` | `idCategoria` | — | Catálogo de categorías |
| `outbox_donaciones` | `folioDonacion` | `estatusSync` | Manifiestos completos con lotes y evidencia |
| `bitacora_acopio` | `idRegistro` (autoincrement) | — | Auditoría de cambios de estado |

Transiciones permitidas: `en_carga → en_carga | pendiente`, `pendiente → pendiente | sincronizado`, `sincronizado →` inmutable.

## Reglas sanitarias

| Regla | Descripción | Implementación |
|---|---|---|
| RN-01 | GPS del andén: precisión ≤ 50 m, radio ≤ 150 m; fuera de radio exige justificación escrita (`fuera_rango`); si falla o la precisión es baja, Plan B `manual_anden` con folio físico | `js/geo-helper.js`, `js/app.js` |
| RN-02 | Semáforo: caducado → `merma_descarte`; 0 a días mínimos−1 → `consumo_inmediato`; días mínimos o más → `apto` | `js/business-rules.js` |
| RN-03 | Neto = bruto − merma; se bloquea bruto ≤ 0, merma negativa y merma > bruto | `js/business-rules.js` |
| RN-04 | Categorías con `requiereRefrigeracion` exigen confirmar cadena de frío | `js/business-rules.js`, `js/app.js` |
| RN-05 | Foto obligatoria si la merma supera el 15% del bruto o si quedan 0 kg aprovechables | `js/business-rules.js` |
| RN-06 | Foto comprimida en canvas oculto a 800 px, JPEG 0.7 y `track.stop()` | `js/camera-helper.js` |
| RN-07 | Múltiples lotes por manifiesto; cierre a `pendiente`; `sincronizado` es inmutable | `js/db-helper.js`, `js/app.js`, `sw.js` |

## Caché y sincronización

- **App Shell:** `Cache First`, caché `bam-shell-v9`, precaché de vistas, estilos, iconos y módulos JS.
- **Catálogos:** `Cache First` con TTL de 24 h bajo `bam-catalogos-v3`, controlado por `x-sw-timestamp`.
- **Manifiestos:** `Network First` con fallback a caché en `bam-manifiestos-v2`. La respuesta consolidada de `./api/manifiestos` se recorta a los **30 manifiestos más recientes** antes de cachearse; el FIFO de 30 entradas sigue protegiendo consultas con varias URLs. El tablero actual se alimenta de IndexedDB; sin backend el SW responde un mock vacío.
- **Background Sync:** tag `sync-manifiestos`, notificación `postMessage({ tipo: 'SYNC_COMPLETADO', folio })` y respaldo `SYNC_MANUAL` para Safari/iOS.

## Instalación

- Android/Chrome: el evento `beforeinstallprompt` habilita el botón “Instalar App”.
- iOS/Safari: guía manual Compartir → Agregar a pantalla de inicio, con `mobile-web-app-capable` e iconos de 192 y 512 px.

## Pruebas

```powershell
node --check js/app.js
node --check js/business-rules.js
node --check js/dashboard-ui.js
node --check js/db-helper.js
node --check js/geo-helper.js
node --check js/camera-helper.js
node --check js/sync-helper.js
node --check sw.js
```

Prueba manual mínima: instalar la PWA, activar modo avión, validar GPS o Plan B, capturar un lote apto y uno caducado, tomar foto cuando la merma supere el 15%, cerrar el manifiesto, verificar `pendiente`, volver online y confirmar `sincronizado` en el tablero.
