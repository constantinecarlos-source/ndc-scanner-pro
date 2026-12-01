/**
 * @module core/mtx-bicarb
 * High-Dose Methotrexate + Dextrose (D5W) + Sodium Bicarbonate (NaHCO3) IV Admixture Calculator.
 *
 * Supports:
 * - Single-bag preparation (MTX dose in mg or g, MTX conc mg/mL, D5W mL, NaHCO3 mEq/L, NaHCO3 stock conc mEq/mL, infusion hours)
 * - Multi-bag / split-hours continuous infusion (e.g., 23.5 hr split into 16 hr + 7.5 hr, or 8 hr + 8 hr + 7.5 hr)
 * - Exact pharmacy formula matching verified compounding workflow:
 *     MTX volume (mL)        = MTX dose (mg) / MTX concentration (mg/mL)
 *     Subtotal (MTX + D5W)   = MTX volume (mL) + D5W volume (mL)
 *     NaHCO3 required (mEq)  = Base Volume (mL) * (NaHCO3 mEq/L / 1000)
 *     NaHCO3 volume (mL)     = NaHCO3 required (mEq) / NaHCO3 stock concentration (mEq/mL)
 *     Final Total Volume (mL)= MTX volume + D5W volume + NaHCO3 volume
 * - Optional calculation base: 'mtx_plus_d5w' (default institutional standard), 'd5w_only'
 * - Vials needed for preservative-free MTX (e.g. 1,000 mg/40 mL, 250 mg/10 mL, 50 mg/2 mL) & NaHCO3 (50 mEq/50 mL)
 * - Mandatory NIOSH 2024 Table 1 / USP <800> & Preservative-Free MTX safety guardrails.
 *
 * ZERO patient identifiers (PHI) stored or handled.
 */

export const MTX_DEFAULTS = {
  mtxConcMgPerMl: 25,           // Standard Preservative-Free Methotrexate Injection 25 mg/mL
  bicarbConcMeqPerMl: 1,        // Standard Sodium Bicarbonate 8.4% = 1 mEq/mL (4.2% = 0.5 mEq/mL)
  bicarbMeqPerLiter: 40,        // Common presets: 30, 40, 50 mEq/L
  mtxVialMg: 1000,              // 1,000 mg / 40 mL PF SDV
  bicarbVialMeq: 50,            // 50 mEq / 50 mL (8.4%)
  baseMode: 'mtx_plus_d5w',     // Default: (MTX mL + D5W mL) * (mEq/L / 1000)
};

export const MTX_VIAL_PRESETS = [
  { mg: 1000, ml: 40, label: '1,000 mg / 40 mL (1 g · 25 mg/mL PF SDV)' },
  { mg: 250, ml: 10, label: '250 mg / 10 mL (25 mg/mL PF SDV)' },
  { mg: 50, ml: 2, label: '50 mg / 2 mL (25 mg/mL PF SDV)' },
];

export const BICARB_STOCK_PRESETS = [
  { meqPerMl: 1, vialMeq: 50, label: '8.4% Sodium Bicarbonate (1 mEq/mL · vial 50 mEq/50 mL)' },
  { meqPerMl: 0.5, vialMeq: 5, label: '4.2% Sodium Bicarbonate (0.5 mEq/mL · pediátrico/infante)' },
];

function roundTo(n, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/**
 * Normalizes MTX dose to mg (accepts mg or g).
 */
export function normalizeMtxDoseMg(doseValue, doseUnit = 'mg') {
  const val = Number(doseValue);
  if (!Number.isFinite(val) || val <= 0) return null;
  const u = String(doseUnit || 'mg').trim().toLowerCase();
  if (u === 'g' || u === 'gm') return Number((val * 1000).toPrecision(12));
  if (u === 'mg') return val;
  return null;
}

/**
 * Calculates a single Methotrexate + D5W + Sodium Bicarbonate preparation bag.
 *
 * @param {object} input
 * @param {number} input.mtxDoseValue Methotrexate dose numeric value
 * @param {'mg'|'g'} [input.mtxDoseUnit='mg'] Methotrexate dose unit
 * @param {number} [input.mtxConcMgPerMl=25] Methotrexate vial concentration (mg/mL)
 * @param {number} input.d5wVolumeMl Volume of D5W (mL)
 * @param {number} input.bicarbMeqPerLiter Ordered Sodium Bicarbonate concentration (mEq/L, e.g. 30 or 40)
 * @param {number} [input.bicarbConcMeqPerMl=1] Sodium Bicarbonate stock concentration (mEq/mL: 1 for 8.4%, 0.5 for 4.2%)
 * @param {number|null} [input.infusionHours=null] Planned infusion duration (hours)
 * @param {'mtx_plus_d5w'|'d5w_only'} [input.baseMode='mtx_plus_d5w'] Volume base for mEq/L calculation
 * @param {number} [input.mtxVialMg=1000] MTX vial strength (mg) for vial count
 * @param {number} [input.bicarbVialMeq=50] NaHCO3 vial content (mEq) for vial count
 * @returns {{ ok: boolean, errors: string[], alerts: Array<{severity:'danger'|'warning'|'info', message:string}>, result?: object }}
 */
export function calculateMtxBicarbSingle(input) {
  const errors = [];
  const alerts = [];

  const mtxDoseMg = normalizeMtxDoseMg(input?.mtxDoseValue, input?.mtxDoseUnit || 'mg');
  const mtxConc = Number(input?.mtxConcMgPerMl ?? MTX_DEFAULTS.mtxConcMgPerMl);
  const d5wMl = Number(input?.d5wVolumeMl);
  const bicarbMeqPerL = Number(input?.bicarbMeqPerLiter);
  const bicarbStock = Number(input?.bicarbConcMeqPerMl ?? MTX_DEFAULTS.bicarbConcMeqPerMl);
  const infHours = input?.infusionHours !== '' && input?.infusionHours != null ? Number(input.infusionHours) : null;
  const baseMode = input?.baseMode === 'd5w_only' ? 'd5w_only' : 'mtx_plus_d5w';
  const mtxVialMg = Number(input?.mtxVialMg ?? MTX_DEFAULTS.mtxVialMg);
  const bicarbVialMeq = Number(input?.bicarbVialMeq ?? MTX_DEFAULTS.bicarbVialMeq);

  if (!mtxDoseMg) errors.push('Ingresa una dosis válida de Methotrexate (> 0 mg o g).');
  if (!Number.isFinite(mtxConc) || mtxConc <= 0) errors.push('La concentración de Methotrexate debe ser > 0 mg/mL (estándar: 25 mg/mL).');
  if (!Number.isFinite(d5wMl) || d5wMl < 0) errors.push('El volumen de D5W debe ser un número válido (>= 0 mL).');
  if (!Number.isFinite(bicarbMeqPerL) || bicarbMeqPerL < 0) errors.push('La concentración de NaHCO3 (mEq/L) debe ser >= 0.');
  if (!Number.isFinite(bicarbStock) || bicarbStock <= 0) errors.push('La concentración stock de NaHCO3 (mEq/mL) debe ser > 0.');
  if (infHours !== null && (!Number.isFinite(infHours) || infHours <= 0)) {
    errors.push('El tiempo de infusión (horas) debe ser > 0.');
  }

  if (errors.length) return { ok: false, errors, alerts };

  // Core pharmaceutical calculations
  const mtxVolumeMlRaw = mtxDoseMg / mtxConc;
  const mtxVolumeMl = roundTo(mtxVolumeMlRaw, 2);

  const subtotalMtxD5wRaw = mtxVolumeMlRaw + d5wMl;
  const subtotalMtxD5wMl = roundTo(subtotalMtxD5wRaw, 2);

  const bicarbBaseVolumeRaw = baseMode === 'd5w_only' ? d5wMl : subtotalMtxD5wRaw;
  const bicarbBaseVolumeMl = roundTo(bicarbBaseVolumeRaw, 2);

  const bicarbFactorPerMl = bicarbMeqPerL / 1000; // e.g. 40 mEq/L = 0.04 mEq/mL
  const bicarbMeqRaw = bicarbBaseVolumeRaw * bicarbFactorPerMl;
  const bicarbMeq = roundTo(bicarbMeqRaw, 3);

  const bicarbVolumeMlRaw = bicarbMeqRaw / bicarbStock;
  const bicarbVolumeMl = roundTo(bicarbVolumeMlRaw, 3);

  const finalTotalVolumeRaw = subtotalMtxD5wRaw + bicarbVolumeMlRaw;
  const finalTotalVolumeMl = roundTo(finalTotalVolumeRaw, 2);

  const finalMtxConcMgPerMl = finalTotalVolumeRaw > 0 ? roundTo(mtxDoseMg / finalTotalVolumeRaw, 3) : null;

  // Infusion rates (clearly distinguishing total final volume vs subtotal vs D5W-only)
  const rateTotalMlPerHr = infHours ? roundTo(finalTotalVolumeRaw / infHours, 2) : null;
  const rateSubtotalMlPerHr = infHours ? roundTo(subtotalMtxD5wRaw / infHours, 2) : null;
  const rateD5wOnlyMlPerHr = infHours && d5wMl > 0 ? roundTo(d5wMl / infHours, 2) : null;

  // Vial counts (never auto-reuses SDV leftovers across separate preparations)
  const mtxVialsNeeded = mtxVialMg > 0 ? Math.ceil((mtxDoseMg / mtxVialMg) - 1e-9) : null;
  const bicarbVialsNeeded = bicarbVialMeq > 0 && bicarbMeqRaw > 0 ? Math.ceil((bicarbMeqRaw / bicarbVialMeq) - 1e-9) : 0;

  // Clinical & USP <800> Safety Guardrails
  alerts.push({
    severity: 'danger',
    message:
      '☣ MEDICAMENTO PELIGROSO NIOSH 2024 (TABLA 1) · USP <800>: Methotrexate requiere cabina C-PEC presión negativa, doble guante ASTM D6978, bata HD y CSTD.',
  });

  if (mtxDoseMg >= 500) {
    alerts.push({
      severity: 'danger',
      message:
        'ALTA DOSIS DE METHOTREXATE: Utilizar EXCLUSIVAMENTE Methotrexate LIBRE DE PRESERVATIVOS (Preservative-Free). Prohibido usar presentaciones con alcohol bencílico.',
    });
  }

  if (bicarbMeqPerL > 100) {
    alerts.push({
      severity: 'warning',
      message: `ALERTA DE VERIFICACIÓN: ${bicarbMeqPerL} mEq/L de NaHCO3 es inusualmente alto (habitual 30–50 mEq/L). Confirma la orden médica y osmolaridad.`,
    });
  }

  if (mtxVolumeMl > 2000) {
    alerts.push({
      severity: 'danger',
      message: `ALERTA DE VERIFICACIÓN: Volumen de Methotrexate muy alto (${mtxVolumeMl} mL). Verifica unidades (mg vs g) y concentración (${mtxConc} mg/mL).`,
    });
  }

  if (bicarbStock !== 1) {
    alerts.push({
      severity: 'warning',
      message: `Stock de NaHCO3 seleccionado: ${bicarbStock} mEq/mL (NO es 8.4% = 1 mEq/mL). El volumen en mL (${bicarbVolumeMl} mL) difiere de los mEq (${bicarbMeq} mEq). Verifica el vial físico.`,
    });
  }

  return {
    ok: true,
    errors: [],
    alerts,
    result: {
      mtxDoseMg: roundTo(mtxDoseMg, 2),
      mtxDoseGrams: roundTo(mtxDoseMg / 1000, 4),
      mtxConcMgPerMl: mtxConc,
      mtxVolumeMl,
      d5wVolumeMl: roundTo(d5wMl, 2),
      subtotalMtxD5wMl,
      baseMode,
      bicarbBaseVolumeMl,
      bicarbMeqPerLiter: bicarbMeqPerL,
      bicarbFactorPerMl: roundTo(bicarbFactorPerMl, 5),
      bicarbConcMeqPerMl: bicarbStock,
      bicarbMeq,
      bicarbVolumeMl,
      finalTotalVolumeMl,
      finalMtxConcMgPerMl,
      infusionHours: infHours,
      rateTotalMlPerHr,
      rateSubtotalMlPerHr,
      rateD5wOnlyMlPerHr,
      mtxVialsNeeded,
      mtxVialMg,
      bicarbVialsNeeded,
      bicarbVialMeq,
    },
  };
}

/**
 * Calculates a multi-bag split-hours Methotrexate + D5W + NaHCO3 infusion
 * (e.g. Total 23.5 hr split into [16, 7.5] hr or [8, 8, 7.5] hr!).
 *
 * Matches exact proportional pharmacy math:
 *   bagMtxMl  = totalMtxMl  * (bagHours / totalHours)
 *   bagD5wMl  = totalD5wMl  * (bagHours / totalHours)
 *   bagSubMl  = bagMtxMl + bagD5wMl
 *   bagBicarb = bagBaseMl * (bicarbMeqPerL / 1000) / bicarbStock
 *
 * @param {object} input
 * @param {number} input.totalMtxDoseValue Total MTX dose for entire infusion
 * @param {'mg'|'g'} [input.totalMtxDoseUnit='mg']
 * @param {number} [input.mtxConcMgPerMl=25]
 * @param {number} input.totalD5wVolumeMl Total D5W volume for entire infusion (mL)
 * @param {number} input.totalInfusionHours Total ordered infusion hours (e.g. 23.5)
 * @param {number[]} input.bagHoursList Array of hours per bag (e.g. [16, 7.5] or [8, 8, 7.5])
 * @param {number} input.bicarbMeqPerLiter Ordered NaHCO3 concentration (mEq/L)
 * @param {number} [input.bicarbConcMeqPerMl=1]
 * @param {'mtx_plus_d5w'|'d5w_only'} [input.baseMode='mtx_plus_d5w']
 * @param {number} [input.mtxVialMg=1000]
 * @param {number} [input.bicarbVialMeq=50]
 */
export function calculateMtxBicarbSplitBags(input) {
  const errors = [];
  const alerts = [];

  const totalMtxMg = normalizeMtxDoseMg(input?.totalMtxDoseValue, input?.totalMtxDoseUnit || 'mg');
  const mtxConc = Number(input?.mtxConcMgPerMl ?? MTX_DEFAULTS.mtxConcMgPerMl);
  const totalD5wMl = Number(input?.totalD5wVolumeMl);
  const totalHours = Number(input?.totalInfusionHours);
  const bicarbMeqPerL = Number(input?.bicarbMeqPerLiter);
  const bicarbStock = Number(input?.bicarbConcMeqPerMl ?? MTX_DEFAULTS.bicarbConcMeqPerMl);
  const baseMode = input?.baseMode === 'd5w_only' ? 'd5w_only' : 'mtx_plus_d5w';
  const mtxVialMg = Number(input?.mtxVialMg ?? MTX_DEFAULTS.mtxVialMg);
  const bicarbVialMeq = Number(input?.bicarbVialMeq ?? MTX_DEFAULTS.bicarbVialMeq);
  const bagHoursList = Array.isArray(input?.bagHoursList)
    ? input.bagHoursList.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];

  if (!totalMtxMg) errors.push('Ingresa una dosis total válida de Methotrexate (> 0).');
  if (!Number.isFinite(mtxConc) || mtxConc <= 0) errors.push('La concentración de Methotrexate debe ser > 0 mg/mL.');
  if (!Number.isFinite(totalD5wMl) || totalD5wMl < 0) errors.push('El volumen total de D5W debe ser >= 0 mL.');
  if (!Number.isFinite(totalHours) || totalHours <= 0) errors.push('Las horas totales de infusión deben ser > 0.');
  if (!Number.isFinite(bicarbMeqPerL) || bicarbMeqPerL < 0) errors.push('Los mEq/L de NaHCO3 deben ser >= 0.');
  if (!bagHoursList.length) errors.push('Agrega al menos una bolsa con horas válidas (> 0).');

  if (errors.length) return { ok: false, errors, alerts };

  const sumBagHours = roundTo(bagHoursList.reduce((acc, h) => acc + h, 0), 3);
  const hoursDelta = roundTo(sumBagHours - totalHours, 3);

  if (Math.abs(hoursDelta) > 0.01) {
    alerts.push({
      severity: 'warning',
      message: `ATENCIÓN: La suma de horas de las bolsas (${sumBagHours} h) NO coincide con el total ordenado (${totalHours} h; diferencia: ${hoursDelta > 0 ? '+' : ''}${hoursDelta} h). Verifica la partición antes de preparar.`,
    });
  }

  const totalMtxMlRaw = totalMtxMg / mtxConc;
  const bags = bagHoursList.map((bagHours, idx) => {
    const ratio = bagHours / totalHours;
    const bagMtxMgRaw = totalMtxMg * ratio;
    const bagD5wRaw = totalD5wMl * ratio;

    const single = calculateMtxBicarbSingle({
      mtxDoseValue: bagMtxMgRaw,
      mtxDoseUnit: 'mg',
      mtxConcMgPerMl: mtxConc,
      d5wVolumeMl: bagD5wRaw,
      bicarbMeqPerLiter: bicarbMeqPerL,
      bicarbConcMeqPerMl: bicarbStock,
      infusionHours: bagHours,
      baseMode,
      mtxVialMg,
      bicarbVialMeq,
    });

    return {
      bagNumber: idx + 1,
      bagHours,
      fractionPercent: roundTo(ratio * 100, 2),
      ...single.result,
    };
  });

  // Overall totals across entire infusion
  const overall = calculateMtxBicarbSingle({
    mtxDoseValue: totalMtxMg,
    mtxDoseUnit: 'mg',
    mtxConcMgPerMl: mtxConc,
    d5wVolumeMl: totalD5wMl,
    bicarbMeqPerLiter: bicarbMeqPerL,
    bicarbConcMeqPerMl: bicarbStock,
    infusionHours: totalHours,
    baseMode,
    mtxVialMg,
    bicarbVialMeq,
  });

  return {
    ok: true,
    errors: [],
    alerts: [...alerts, ...overall.alerts],
    result: {
      totalHours,
      sumBagHours,
      hoursMatchExact: Math.abs(hoursDelta) <= 0.01,
      totalMtxVolumeMl: roundTo(totalMtxMlRaw, 2),
      overall: overall.result,
      bags,
    },
  };
}

/**
 * Generates clean plain-text compounding summary ready to copy for CPR+ / CareTend or pharmacy worksheet.
 * Contains ZERO patient PHI.
 */
export function formatMtxCompoundingNote(calcResult, isSplit = false) {
  if (!calcResult) return '';
  if (!isSplit) {
    const r = calcResult;
    const lines = [
      `METHOTREXATE (PF) ${r.mtxDoseMg} mg (${r.mtxDoseGrams} g) + D5W + NaHCO3 ${r.bicarbMeqPerLiter} mEq/L`,
      `Methotrexate (${r.mtxConcMgPerMl} mg/mL PF): ${r.mtxVolumeMl} mL${r.mtxVialsNeeded ? ` (${r.mtxVialsNeeded} vial(es) de ${r.mtxVialMg} mg)` : ''}`,
      `D5W: ${r.d5wVolumeMl} mL | Subtotal (MTX + D5W): ${r.subtotalMtxD5wMl} mL`,
      `NaHCO3 (${r.bicarbMeqPerLiter} mEq/L sobre ${r.bicarbBaseVolumeMl} mL): ${r.bicarbMeq} mEq = ${r.bicarbVolumeMl} mL (${r.bicarbConcMeqPerMl} mEq/mL)`,
      `Volumen Final Total (MTX + D5W + NaHCO3): ${r.finalTotalVolumeMl} mL${r.rateTotalMlPerHr ? ` | Infusión ${r.infusionHours} hr (${r.rateTotalMlPerHr} mL/hr)` : ''}`,
      `USP <800> NIOSH Tabla 1 — Usar Methotrexate libre de preservativos. Verificar orden y validación farmacéutica.`,
    ];
    return lines.join('\n');
  }

  const lines = [
    `METHOTREXATE (PF) INFUSIÓN DIVIDIDA (${calcResult.totalHours} hr) + D5W + NaHCO3 ${calcResult.overall.bicarbMeqPerLiter} mEq/L`,
    `TOTAL: MTX ${calcResult.overall.mtxDoseMg} mg (${calcResult.totalMtxVolumeMl} mL) + D5W ${calcResult.overall.d5wVolumeMl} mL + NaHCO3 ${calcResult.overall.bicarbMeq} mEq (${calcResult.overall.bicarbVolumeMl} mL)`,
  ];
  for (const b of calcResult.bags) {
    lines.push(
      `Bolsa #${b.bagNumber} (${b.bagHours} hr): MTX ${b.mtxDoseMg} mg (${b.mtxVolumeMl} mL) + D5W ${b.d5wVolumeMl} mL = ${b.subtotalMtxD5wMl} mL | NaHCO3: ${b.bicarbMeq} mEq (${b.bicarbVolumeMl} mL) | Vol. Final: ${b.finalTotalVolumeMl} mL (${b.rateTotalMlPerHr} mL/hr)`
    );
  }
  lines.push('USP <800> NIOSH Tabla 1 — Methotrexate PF únicamente. Verificar orden y doble chequeo farmacéutico.');
  return lines.join('\n');
}
