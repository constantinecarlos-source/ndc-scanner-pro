/**
 * @module core/compatibility
 * Documented IV Solution Compatibility Checker.
 *
 * CRITICAL SAFETY RULES:
 * 1. Strictly differentiates:
 *    - Diluent compatibility (primary infusion vehicle from official FDA SPL)
 *    - Y-site compatibility (co-administration via Y-connector — requires ASHP/Trissel's/SPL verification)
 *    - Same-container admixture compatibility (mixing two drugs in one IV bag/syringe)
 * 2. NEVER infers compatibility from absence of incompatibility data!
 *    Unknown entries MUST explicitly return status = 'UNCONFIRMED' ("Dato no confirmado. Consultar etiqueta oficial, ASHP Injectable Drug Information o farmacéutico.").
 */

export const COMPATIBILITY_MODES = {
  DILUENT: {
    id: 'diluent',
    label: 'Diluyente de Infusión',
    description: 'Compatibilidad del medicamento diluido en la solución IV principal según SPL oficial del fabricante.',
  },
  YSITE: {
    id: 'ysite',
    label: 'Compatibilidad Y-Site',
    description: 'Coadministración simultánea en conexión en Y. Requiere evidencia específica (ASHP Injectable Drug Information / etiqueta).',
  },
  ADMIXTURE: {
    id: 'admixture',
    label: 'Mezcla en Mismo Recipiente',
    description: 'Combinación física de dos medicamentos en la misma bolsa o jeringa. Generalmente NO recomendada salvo documentación expresa.',
  },
};

export const STANDARD_SOLUTIONS = [
  { id: 'NSS', name: 'NSS 0.9% (0.9% Sodium Chloride)' },
  { id: 'D5W', name: 'D5W (5% Dextrose in Water)' },
  { id: 'LR', name: "Lactated Ringer's (LR)" },
  { id: 'SWFI', name: 'SWFI (Sterile Water for Injection — reconstitución)' },
  { id: 'D5NS', name: 'D5NS (5% Dextrose / 0.9% NaCl)' },
  { id: 'D5_045NS', name: 'D5 0.45% NaCl' },
];

/**
 * Evaluates documented compatibility of a drug monograph with a selected solution and mode.
 * @param {object} monograph Drug monograph from library
 * @param {string} solutionId One of STANDARD_SOLUTIONS ids ('NSS','D5W','LR','SWFI','D5NS','D5_045NS')
 * @param {'diluent'|'ysite'|'admixture'} mode
 * @returns {{ status: 'COMPATIBLE'|'INCOMPATIBLE'|'CONDITIONAL'|'UNCONFIRMED', label: string, detail: string, source: string }}
 */
export function checkCompatibility(monograph, solutionId, mode = 'diluent') {
  if (!monograph) {
    return {
      status: 'UNCONFIRMED',
      label: 'Dato no confirmado',
      detail: 'Selecciona un medicamento verificado. Nunca deducir compatibilidad por ausencia de información.',
      source: 'Sin ficha seleccionada',
    };
  }

  const compat = monograph.compatibility || {};
  const modeMap = compat[mode] || {};
  const entry = modeMap[solutionId];

  if (!entry) {
    const modeLabel = COMPATIBILITY_MODES[mode.toUpperCase()]?.label || mode;
    return {
      status: 'UNCONFIRMED',
      label: 'Dato no confirmado',
      detail: `No existe dato verificado en esta ficha para ${monograph.genericName} (${monograph.manufacturer}) con ${solutionId} en modalidad "${modeLabel}". Dato no confirmado. Consultar etiqueta oficial, ASHP Injectable Drug Information o farmacéutico.`,
      source: 'Sin evidencia documentada en ficha local',
    };
  }

  return {
    status: entry.status,
    label:
      entry.status === 'COMPATIBLE'
        ? 'Compatible (Documentado)'
        : entry.status === 'INCOMPATIBLE'
          ? 'INCOMPATIBLE (No usar)'
          : entry.status === 'CONDITIONAL'
            ? 'Condicional / Restricciones'
            : 'Dato no confirmado',
    detail: entry.note,
    source: entry.source || monograph.source?.citation || 'Etiqueta oficial SPL',
  };
}
