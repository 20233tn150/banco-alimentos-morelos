// INTEGRANTE 4: Tablero de Acopio y Distribución por Categoría.
// Consolida los manifiestos de IndexedDB (locales y sincronizados) y muestra
// kilogramos aprovechables contra merma, desglosados por categoría.
// Restricción del proyecto: cero async/await y sin librerías de gráficos.

import { calcularPesoNeto } from './business-rules.js';

const CATEGORIAS_BASE = [
  { idCategoria: 'lacteos', nombreCategoria: 'Lácteos' },
  { idCategoria: 'panaderia', nombreCategoria: 'Panadería' },
  { idCategoria: 'frutas_verduras', nombreCategoria: 'Frutas y Verduras' },
  { idCategoria: 'abarrotes', nombreCategoria: 'Abarrotes' },
  { idCategoria: 'carnicos', nombreCategoria: 'Cárnicos' }
];

/**
 * Une las variantes que pueden venir en los datos ('frutas' o 'frutas_verduras')
 * y asigna 'sin_categoria' cuando el lote no trae identificador.
 */
function normalizarIdCategoria(idCategoria) {
  if (!idCategoria) {
    return 'sin_categoria';
  }
  if (idCategoria === 'frutas') {
    return 'frutas_verduras';
  }
  return idCategoria;
}

function nombreCategoriaPorDefecto(idCategoria) {
  if (idCategoria === 'sin_categoria') {
    return 'Sin categoría';
  }
  return idCategoria;
}

function crearFilaCategoria(idCategoria, nombreCategoria) {
  return {
    idCategoria: idCategoria,
    nombreCategoria: nombreCategoria,
    cantidadLotes: 0,
    pesoBrutoKg: 0,
    pesoMermaKg: 0,
    pesoAprovechableKg: 0
  };
}

function obtenerFilaCategoria(filas, idCategoria, nombreCategoria) {
  const filaExistente = filas.filter(function (fila) {
    return fila.idCategoria === idCategoria;
  })[0];

  if (filaExistente) {
    return filaExistente;
  }

  const filaNueva = crearFilaCategoria(idCategoria, nombreCategoria);
  filas.push(filaNueva);
  return filaNueva;
}

function aNumero(valor) {
  const numero = Number(valor);
  return isFinite(numero) ? numero : 0;
}

function redondearKg(valor) {
  return Math.round(valor * 10) / 10;
}

/**
 * Calcula los totales del acopio sin tocar el DOM (útil para probar la lógica).
 *
 * @param {Array<object>} manifiestos Manifiestos locales y sincronizados.
 * @returns {object} Resumen con totales globales, por estado y por categoría.
 */
export function calcularResumenAcopio(manifiestos) {
  const lista = Array.isArray(manifiestos) ? manifiestos : [];

  const resumen = {
    totalManifiestos: lista.length,
    porEstado: {
      en_carga: 0,
      pendiente: 0,
      sincronizado: 0
    },
    totalBrutoKg: 0,
    totalMermaKg: 0,
    totalAprovechableKg: 0,
    categorias: CATEGORIAS_BASE.map(function (categoria) {
      return crearFilaCategoria(categoria.idCategoria, categoria.nombreCategoria);
    })
  };

  lista.forEach(function (manifiesto) {
    if (!manifiesto) {
      return;
    }

    const estado = manifiesto.estatusSync;
    if (Object.prototype.hasOwnProperty.call(resumen.porEstado, estado)) {
      resumen.porEstado[estado] += 1;
    }

    const lotes = Array.isArray(manifiesto.lotes) ? manifiesto.lotes : [];

    lotes.forEach(function (lote) {
      const idCategoria = normalizarIdCategoria(lote.idCategoria);
      const fila = obtenerFilaCategoria(
        resumen.categorias,
        idCategoria,
        nombreCategoriaPorDefecto(idCategoria)
      );

      const bruto = aNumero(lote.pesoBrutoKg);
      const merma = aNumero(lote.pesoMermaKg);
      const calculo = calcularPesoNeto(bruto, merma, lote.estadoSanitario);
      const neto = calculo.valido ? calculo.pesoNetoKg : 0;

      fila.cantidadLotes += 1;
      fila.pesoBrutoKg += bruto;
      fila.pesoMermaKg += merma;
      fila.pesoAprovechableKg += neto;

      resumen.totalBrutoKg += bruto;
      resumen.totalMermaKg += merma;
      resumen.totalAprovechableKg += neto;
    });
  });

  return resumen;
}

function crearParrafo(texto, clase) {
  const parrafo = document.createElement('p');
  if (clase) {
    parrafo.className = clase;
  }
  parrafo.textContent = texto;
  return parrafo;
}

function crearLineaCategoria(fila) {
  const item = document.createElement('li');

  const nombre = document.createElement('strong');
  const sufijo = fila.cantidadLotes === 1 ? ' lote' : ' lotes';
  nombre.textContent = fila.nombreCategoria + ' (' + fila.cantidadLotes + sufijo + ')';

  const valores = document.createElement('span');
  valores.textContent =
    'Apto: ' + redondearKg(fila.pesoAprovechableKg) + ' kg · ' +
    'Merma: ' + redondearKg(fila.pesoMermaKg) + ' kg';

  item.appendChild(nombre);
  item.appendChild(valores);
  return item;
}

/**
 * Dibuja el tablero de acopio dentro del contenedor indicado.
 * Reutiliza las clases del App Shell (.resumen-pesos y .lotes-list).
 *
 * @param {HTMLElement} contenedor Contenedor #contenedor-tablero.
 * @param {Array<object>} manifiestos Manifiestos a consolidar.
 */
export function renderizarTableroAcopio(contenedor, manifiestos) {
  if (!contenedor) {
    return;
  }

  const resumen = calcularResumenAcopio(manifiestos);
  contenedor.textContent = '';

  if (resumen.totalManifiestos === 0) {
    contenedor.appendChild(crearParrafo(
      'Aún no hay manifiestos registrados. Captura lotes para ver el consolidado por categoría.',
      'resumen-pesos'
    ));
    return;
  }

  contenedor.appendChild(crearParrafo(
    'Total aprovechable: ' + redondearKg(resumen.totalAprovechableKg) + ' kg · ' +
    'Merma: ' + redondearKg(resumen.totalMermaKg) + ' kg · ' +
    'Bruto: ' + redondearKg(resumen.totalBrutoKg) + ' kg',
    'resumen-pesos'
  ));

  contenedor.appendChild(crearParrafo(
    'Manifiestos: ' + resumen.totalManifiestos +
    ' (en carga: ' + resumen.porEstado.en_carga +
    ' · pendientes: ' + resumen.porEstado.pendiente +
    ' · sincronizados: ' + resumen.porEstado.sincronizado + ')',
    'resumen-pesos'
  ));

  const titulo = document.createElement('p');
  const tituloFuerte = document.createElement('strong');
  tituloFuerte.textContent = 'Desglose por categoría';
  titulo.appendChild(tituloFuerte);
  contenedor.appendChild(titulo);

  const lista = document.createElement('ul');
  lista.className = 'lotes-list';

  resumen.categorias.forEach(function (fila) {
    if (fila.cantidadLotes > 0) {
      lista.appendChild(crearLineaCategoria(fila));
    }
  });

  if (lista.children.length === 0) {
    contenedor.appendChild(crearParrafo(
      'Los manifiestos todavía no tienen lotes registrados.',
      'resumen-pesos'
    ));
  } else {
    contenedor.appendChild(lista);
  }
}
