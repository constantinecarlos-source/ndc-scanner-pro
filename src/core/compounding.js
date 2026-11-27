/**
 * @module core/compounding
 * Multi-Dose Sterile Compounding Worksheet Generator & Materials Checklist.
 * Respects Single-Dose Vial (SDV) restrictions, USP <797> / <800>, and internal protocols.
 */

import { calculateIvPreparation } from './iv-calculator.js';

export const FREQUENCY_OPTIONS = [
  { id: 'q24h', label: 'Cada 24 horas (q24h / 1x día)', dosesPerDay: 1 },
  { id: 'q12h', label: 'Cada 12 horas (q12h / 2x día)', dosesPerDay: 2 },
  { id: 'q8h', label: 'Cada 8 horas (q8h / 3x día)', dosesPerDay: 3 },
  { id: 'q6h', label: 'Cada 6 horas (q6h / 4x día)', dosesPerDay: 4 },
  { id: 'q4h', label: 'Cada 4 horas (q4h / 6x día)', dosesPerDay: 6 },
  { id: 'q48h', label: 'Cada 48 horas (q48h)', dosesPerDay: 0.5 },
  { id: 'custom', label: 'Cantidad fija de dosis (manual)', dosesPerDay: null },
];

/**
 * Computes total doses from frequency & days, or explicit manual dose count.
 * @param {{ frequencyId: string, days?: number, explicitDoses?: number }} params
 * @returns {number}
 */
export function resolveBatchDoseCount({ frequencyId, days = 1, explicitDoses = null }) {
  if (explicitDoses != null && Number(explicitDoses) > 0) {
    return Math.floor(Number(explicitDoses));
  }
  const freq = FREQUENCY_OPTIONS.find((f) => f.id === frequencyId);
  if (!freq || !freq.dosesPerDay) return 0;
  const d = Number(days);
  if (!Number.isFinite(d) || d <= 0) return 0;
  return Math.ceil(freq.dosesPerDay * d);
}

/**
 * Generates a complete multi-dose compounding preparation worksheet and sterile supplies checklist.
 * @param {object} params
 * @returns {{ ok: boolean, errors: string[], worksheet?: object }}
 */
export function generateCompoundingWorksheet(params) {
  const numDoses = resolveBatchDoseCount({
    frequencyId: params.frequencyId || 'custom',
    days: params.days,
    explicitDoses: params.explicitDoses,
  });

  if (!numDoses || numDoses < 1) {
    return {
      ok: false,
      errors: ['Indica una frecuencia y número de días válidos, o un número explícito de dosis (>= 1).'],
    };
  }

  const calc = calculateIvPreparation({
    ...params,
    numberOfDoses: numDoses,
  });

  if (!calc.ok) {
    return { ok: false, errors: calc.errors };
  }

  const r = calc.result;
  const syringeSizeMl = chooseAppropriateSyringe(r.reconstitution.drawVolumeMl);
  const reconSyringeSizeMl = r.reconstitution.diluentPerVialMl > 0
    ? chooseAppropriateSyringe(r.reconstitution.diluentPerVialMl)
    : null;

  const isHazardous = Boolean(params.isHazardousNiosh);
  const filterRequirement = params.filterRequirement || null;
  const protectFromLight = Boolean(params.protectFromLight);

  const checklist = [
    {
      category: 'Medicamento',
      item: `${params.drugName || 'Medicamento'} (${params.manufacturer || 'confirmar fabricante'})${params.ndc ? ` · NDC ${params.ndc}` : ''}`,
      quantity: r.courseTotals.totalVialsForCourse != null
        ? `${r.courseTotals.totalVialsForCourse} vial(es) (${r.vials.vialType})`
        : 'Confirmar cantidad de viales',
      checked: false,
    },
    ...(r.courseTotals.totalReconDiluentMl > 0
      ? [{
          category: 'Reconstitución',
          item: `Diluyente de reconstitución: ${params.reconstitutionDiluent || 'Según etiqueta oficial'}`,
          quantity: `${r.courseTotals.totalReconDiluentMl} mL totales (${r.reconstitution.diluentPerVialMl} mL/vial)`,
          checked: false,
        }]
      : []),
    {
      category: 'Bolsas IV / Piggyback',
      item: `${params.dilutionSolution || 'Diluyente compatible confirmado'} · bolsa nominal ${r.volume.nominalBagMl} mL`,
      quantity: `${r.courseTotals.totalBags} bolsa(s)`,
      checked: false,
    },
    {
      category: 'Jeringas y Agujas',
      item: `Jeringa estéril de ${syringeSizeMl} mL para extracción de dosis (${r.reconstitution.drawVolumeMl} mL/dosis)`,
      quantity: `${numDoses} unidad(es) + agujas/dispensadores estériles`,
      checked: false,
    },
    ...(reconSyringeSizeMl
      ? [{
          category: 'Jeringas y Agujas',
          item: `Jeringa estéril de ${reconSyringeSizeMl} mL para reconstitución`,
          quantity: `Según técnica aséptica institucional`,
          checked: false,
        }]
      : []),
    {
      category: 'Asepsia y Etiquetado',
      item: 'Gasas con alcohol isopropílico estéril 70%, tapones estériles tamper-evident y etiquetas de farmacia (con BUD validado)',
      quantity: `${numDoses} juegos de etiquetado`,
      checked: false,
    },
  ];

  if (filterRequirement) {
    checklist.push({
      category: 'Filtración',
      item: `Filtro requerido: ${filterRequirement}`,
      quantity: 'Confirmar por dosis/set de infusión',
      checked: false,
    });
  }

  if (protectFromLight) {
    checklist.push({
      category: 'Protección de Luz',
      item: 'Bolsas ámbar / cubiertas opacas protectoras de luz UV',
      quantity: `${numDoses} cubiertas`,
      checked: false,
    });
  }

  if (isHazardous) {
    checklist.push({
      category: 'USP <800> Medicamento Peligroso (NIOSH)',
      item: 'CSTD (Sistema cerrado de transferencia), doble guante ASTM D6978, bata impermeable HD, cabina C-PEC presión negativa',
      quantity: 'Obligatorio en todo el proceso',
      checked: false,
    });
  }

  const compoundingWarnings = [
    ...calc.alerts.map((a) => a.message),
    ...calc.warnings,
    'Verificar fecha de expiración comercial de cada vial y bolsa antes de iniciar la preparación.',
    'Respetar estrictamente el BUD asignado bajo USP <797> (no exceder estabilidad fisicoquímica ni límite microbiológico).',
  ];

  if (isHazardous) {
    compoundingWarnings.unshift(
      'MEDICAMENTO PELIGROSO (NIOSH / USP <800>): Preparar exclusivamente en área de contención negativa con EPP completo y CSTD.'
    );
  }

  return {
    ok: true,
    errors: [],
    worksheet: {
      generatedAt: new Date().toISOString(),
      drugName: params.drugName || 'Medicamento',
      manufacturer: params.manufacturer || 'No especificado',
      ndc: params.ndc || null,
      frequencyLabel: FREQUENCY_OPTIONS.find((f) => f.id === params.frequencyId)?.label || 'Personalizada',
      days: params.days || null,
      numberOfDoses: numDoses,
      calculation: r,
      checklist,
      warnings: compoundingWarnings,
    },
  };
}

/**
 * Selects standard sterile syringe size (minimum size >= draw volume with comfortable graduation margin).
 * @param {number} volumeMl
 * @returns {number}
 */
function chooseAppropriateSyringe(volumeMl) {
  const sizes = [1, 3, 5, 10, 20, 30, 60];
  for (const s of sizes) {
    if (volumeMl <= s) return s;
  }
  return 60;
}
