// INTEGRANTE 4: Reglas de Negocio Sanitarias y Pesos (RN-02, RN-03, RN-04, RN-05)
// Funciones puras: no usan DOM, IndexedDB ni red, por lo que se pueden probar
// de forma aislada. Restricción del proyecto: cero async/await.

const MS_POR_DIA = 24 * 60 * 60 * 1000;
const PORCENTAJE_MAXIMO_MERMA = 0.15;
const DIAS_CONSUMO_INMEDIATO_MAX = 2;
const DIAS_MINIMOS_APTO = 3;

/**
 * Convierte una fecha (Date o texto 'YYYY-MM-DD') a una fecha local a medianoche.
 * Devuelve null cuando la fecha no es válida.
 */
function normalizarFechaLocal(fecha) {
  if (fecha instanceof Date) {
    if (isNaN(fecha.getTime())) {
      return null;
    }
    return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  }

  if (typeof fecha !== 'string') {
    return null;
  }

  const texto = fecha.trim();
  if (!texto) {
    return null;
  }

  const partes = texto.split('-');
  if (partes.length === 3) {
    const anio = Number(partes[0]);
    const mes = Number(partes[1]) - 1;
    const dia = Number(partes[2]);

    if (!isFinite(anio) || !isFinite(mes) || !isFinite(dia)) {
      return null;
    }

    const fechaLocal = new Date(anio, mes, dia);
    const esValida = fechaLocal.getFullYear() === anio &&
      fechaLocal.getMonth() === mes &&
      fechaLocal.getDate() === dia;

    return esValida ? fechaLocal : null;
  }

  const fechaAlterna = new Date(texto);
  if (isNaN(fechaAlterna.getTime())) {
    return null;
  }

  return new Date(fechaAlterna.getFullYear(), fechaAlterna.getMonth(), fechaAlterna.getDate());
}

/**
 * Calcula cuántos días completos faltan entre hoy y la fecha de caducidad.
 * Puede devolver un número negativo si el producto ya caducó.
 */
function calcularDiasRestantes(fechaCaducidad) {
  const fechaObjetivo = normalizarFechaLocal(fechaCaducidad);
  if (!fechaObjetivo) {
    return null;
  }

  const ahora = new Date();
  const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());

  return Math.round((fechaObjetivo.getTime() - hoy.getTime()) / MS_POR_DIA);
}

/**
 * RN-02: Clasifica un lote según los días de vigencia.
 * - Menos de 0 días: 'merma_descarte' (no suma al peso aprovechable).
 * - De 0 a 2 días: 'consumo_inmediato' (alerta naranja).
 * - 3 días o más: 'apto' (verde).
 *
 * @param {string|Date} fechaCaducidad Fecha de caducidad del lote.
 * @returns {{ estado: string, diasRestantes: number|null, error: string|null }}
 */
export function evaluarSemaforoCaducidad(fechaCaducidad) {
  const diasRestantes = calcularDiasRestantes(fechaCaducidad);

  if (diasRestantes === null) {
    return {
      estado: 'merma_descarte',
      diasRestantes: null,
      error: 'Fecha de caducidad inválida.'
    };
  }

  if (diasRestantes < 0) {
    return { estado: 'merma_descarte', diasRestantes: diasRestantes, error: null };
  }

  if (diasRestantes <= DIAS_CONSUMO_INMEDIATO_MAX) {
    return { estado: 'consumo_inmediato', diasRestantes: diasRestantes, error: null };
  }

  if (diasRestantes >= DIAS_MINIMOS_APTO) {
    return { estado: 'apto', diasRestantes: diasRestantes, error: null };
  }

  return { estado: 'consumo_inmediato', diasRestantes: diasRestantes, error: null };
}

/**
 * RN-02 y RN-03: Calcula el peso neto aprovechable de un lote.
 * Bloquea capturas con peso bruto <= 0, merma negativa o merma mayor al bruto.
 * Si el estado es 'merma_descarte', el peso aprovechable siempre es 0.
 *
 * @param {number} brutoKg Peso bruto capturado.
 * @param {number} mermaKg Peso de merma capturado.
 * @param {string} estadoSanitario Estado devuelto por evaluarSemaforoCaducidad.
 * @returns {{ valido: boolean, pesoNetoKg: number, error: string|null }}
 */
export function calcularPesoNeto(brutoKg, mermaKg, estadoSanitario) {
  const pesoBruto = Number(brutoKg);
  const pesoMerma = Number(mermaKg);

  if (!isFinite(pesoBruto) || pesoBruto <= 0) {
    return {
      valido: false,
      pesoNetoKg: 0,
      error: 'El peso bruto debe ser mayor a 0 kg.'
    };
  }

  if (!isFinite(pesoMerma) || pesoMerma < 0) {
    return {
      valido: false,
      pesoNetoKg: 0,
      error: 'El peso de merma no puede ser negativo.'
    };
  }

  if (pesoMerma > pesoBruto) {
    return {
      valido: false,
      pesoNetoKg: 0,
      error: 'La merma no puede superar el peso bruto.'
    };
  }

  if (estadoSanitario === 'merma_descarte') {
    return { valido: true, pesoNetoKg: 0, error: null };
  }

  const pesoNeto = Math.round((pesoBruto - pesoMerma) * 100) / 100;
  return { valido: true, pesoNetoKg: pesoNeto, error: null };
}

/**
 * RN-04: Valida las reglas de un lote antes de guardarlo.
 * Si la categoría requiere refrigeración, exige confirmar la cadena de frío.
 *
 * @param {object} lote Lote capturado por el brigadista.
 * @param {object} categoriaObj Categoría del catálogo (data/categorias.json).
 * @returns {{ valido: boolean, errores: string[] }}
 */
export function validarLote(lote, categoriaObj) {
  const errores = [];

  if (!lote || typeof lote !== 'object') {
    errores.push('El lote es obligatorio.');
    return { valido: false, errores: errores };
  }

  if (!categoriaObj || typeof categoriaObj !== 'object') {
    errores.push('Categoría no válida: no se puede validar la cadena de frío.');
    return { valido: false, errores: errores };
  }

  if (categoriaObj &&
      categoriaObj.requiereRefrigeracion === true &&
      lote.cadenaFrioConfirmada !== true) {
    const nombre = categoriaObj.nombreCategoria || categoriaObj.idCategoria || 'esta categoría';
    errores.push('Debes confirmar la cadena de frío para ' + nombre + '.');
  }

  return { valido: errores.length === 0, errores: errores };
}

/**
 * RN-05: Determina si el manifiesto necesita evidencia fotográfica obligatoria.
 * Se exige cuando la merma supera el 15% del peso bruto total o cuando el
 * manifiesto se cierra con 0 kg aprovechables ("sin mercancía disponible").
 *
 * @param {object} manifiesto Manifiesto con su arreglo de lotes.
 * @returns {{ obligatoria: boolean, motivo: string|null }}
 */
export function requiereEvidenciaFoto(manifiesto) {
  const lotes = manifiesto && Array.isArray(manifiesto.lotes) ? manifiesto.lotes : [];
  let pesoBrutoTotal = 0;
  let pesoMermaTotal = 0;
  let pesoAprovechableTotal = 0;

  lotes.forEach(function (lote) {
    const bruto = Number(lote.pesoBrutoKg);
    const merma = Number(lote.pesoMermaKg);

    if (isFinite(bruto)) {
      pesoBrutoTotal += bruto;
    }

    if (isFinite(merma)) {
      pesoMermaTotal += merma;
    }

    const calculo = calcularPesoNeto(bruto, merma, lote.estadoSanitario);
    if (calculo.valido) {
      pesoAprovechableTotal += calculo.pesoNetoKg;
    }
  });

  if (pesoAprovechableTotal <= 0) {
    return {
      obligatoria: true,
      motivo: 'Entrega sin mercancía disponible (0 kg donados).'
    };
  }

  if (pesoBrutoTotal > 0 && pesoMermaTotal > pesoBrutoTotal * PORCENTAJE_MAXIMO_MERMA) {
    return {
      obligatoria: true,
      motivo: 'La merma supera el 15% del peso bruto total.'
    };
  }

  return { obligatoria: false, motivo: null };
}
