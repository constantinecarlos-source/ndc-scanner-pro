/**
 * @module core/iv-calculator
 * Smart IV Preparation Calculator with Dimensional Safety Guardrails.
 *
 * Capabilities:
 * - Unit conversions across mass (mcg, mg, g), biological activity (units), and volume (mL)
 * - Strict dimensional analysis to catch factor-of-10, 100, and 1,000 unit errors
 * - Refuses automatic calculation when critical data are missing
 * - Enforces documented max infusion rate (e.g. Vancomycin <= 10 mg/min -> 1,000 mg requires >= 100 min)
 * - Distinguishes nominal bag volume vs actual final volume (bag + overfill + drug added - withdrawn)
 * - Tracks multi-dose totals, vial counts, reconstitution diluent totals, and SDV leftover restrictions
 * - NEVER silently rounds doses or auto-reuses single-dose vial leftovers
 */

import { calculateFinalBagVolume } from './piggyback.js';

export const MASS_TO_MG = {
  mcg: 0.001,
  mg: 1,
  g: 1000,
};

export const UNIT_DIMENSIONS = {
  mcg: 'mass',
  mg: 'mass',
  g: 'mass',
  units: 'units',
  mL: 'volume',
};

/**
 * Converts a value between compatible units with strict dimensional checking.
 * Throws on incompatible dimensions (e.g., mg -> units or mg -> mL).
 * @param {number} value
 * @param {string} fromUnit
 * @param {string} toUnit
 * @returns {number}
 */
export function convertUnit(value, fromUnit, toUnit) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error('El valor numérico debe ser finito y no negativo.');
  }
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);

  if (!UNIT_DIMENSIONS[from] || !UNIT_DIMENSIONS[to]) {
    throw new Error(`Unidad no soportada: "${fromUnit}" o "${toUnit}".`);
  }
  if (from === to) return num;

  if (UNIT_DIMENSIONS[from] !== UNIT_DIMENSIONS[to]) {
    throw new Error(
      `Error dimensional: no se puede convertir "${from}" (${UNIT_DIMENSIONS[from]}) a "${to}" (${UNIT_DIMENSIONS[to]}) sin concentración validada.`
    );
  }

  if (UNIT_DIMENSIONS[from] === 'mass') {
    const inMg = num * MASS_TO_MG[from];
    // Use precision rounding to avoid binary floating point drift (e.g. 0.001 * 1000)
    return Number((inMg / MASS_TO_MG[to]).toPrecision(12));
  }

  return num;
}

/**
 * Normalizes common pharmacy unit spellings.
 * @param {string} unit
 * @returns {'mcg'|'mg'|'g'|'units'|'mL'|string}
 */
export function normalizeUnit(unit) {
  const u = String(unit || '').trim().toLowerCase();
  if (u === 'mcg' || u === 'ug' || u === 'µg' || u === 'μg') return 'mcg';
  if (u === 'mg') return 'mg';
  if (u === 'g' || u === 'gm' || u === 'gr') return 'g';
  if (u === 'unit' || u === 'units' || u === 'u' || u === 'unidades' || u === 'ui' || u === 'iu') return 'units';
  if (u === 'ml') return 'mL';
  return String(unit || '').trim();
}

/**
 * Evaluates minimum infusion time from a documented maximum infusion rate.
 * Example: Vancomycin 1,000 mg with maxRateMgPerMin = 10 -> minMinutes = 100 min.
 *
 * @param {object} params
 * @param {number} params.doseInMg Prescribed dose converted to mg
 * @param {number|null} params.maxRateMgPerMin Documented max infusion rate (mg/min)
 * @param {number|null} [params.labelMinInfusionMin] Documented minimum infusion duration (min) from label
 * @returns {{ minMinutesByRate: number|null, labelMinInfusionMin: number|null, requiredMinMinutes: number|null, explanation: string|null }}
 */
export function evaluateMinimumInfusionTime({
  doseInMg,
  maxRateMgPerMin = null,
  labelMinInfusionMin = null,
}) {
  const minByRate =
    maxRateMgPerMin && maxRateMgPerMin > 0 && doseInMg > 0
      ? Math.ceil(doseInMg / maxRateMgPerMin)
      : null;

  const labelMin = labelMinInfusionMin && labelMinInfusionMin > 0 ? Math.ceil(labelMinInfusionMin) : null;

  let requiredMinMinutes = null;
  if (minByRate !== null && labelMin !== null) {
    requiredMinMinutes = Math.max(minByRate, labelMin);
  } else {
    requiredMinMinutes = minByRate ?? labelMin;
  }

  let explanation = null;
  if (minByRate !== null) {
    explanation = `Límite máximo documentado de ${maxRateMgPerMin} mg/min: para ${doseInMg} mg se requieren al menos ${minByRate} minutos.`;
    if (labelMin !== null && labelMin > minByRate) {
      explanation += ` Además, la etiqueta exige un mínimo de ${labelMin} minutos (aplica el mayor: ${requiredMinMinutes} min).`;
    }
  } else if (labelMin !== null) {
    explanation = `Tiempo mínimo documentado en etiqueta: ${labelMin} minutos.`;
  }

  return {
    minMinutesByRate: minByRate,
    labelMinInfusionMin: labelMin,
    requiredMinMinutes,
    explanation,
  };
}

/**
 * Full Smart IV Preparation Calculation.
 *
 * @param {object} input
 * @param {number} input.doseValue Prescribed dose numeric value
 * @param {string} input.doseUnit Prescribed dose unit ('mg'|'g'|'mcg'|'units'|'mL')
 * @param {number} input.vialStrengthValue Strength per vial (e.g. 1000 mg or 1 g)
 * @param {string} input.vialStrengthUnit Unit of vial strength
 * @param {number} input.reconstitutedConcValue Concentration of reconstituted/liquid vial per mL (e.g. 50 for 50 mg/mL)
 * @param {string} input.reconstitutedConcUnit Numerator unit of concentration ('mg'|'g'|'mcg'|'units')
 * @param {number} [input.reconDiluentPerVialMl=0] Volume of diluent needed to reconstitute 1 vial (0 if ready-to-use liquid)
 * @param {number} input.nominalBagVolumeMl Nominal piggyback/bag volume (mL)
 * @param {number} [input.bagOverfillMl=0] Commercial bag overfill (mL)
 * @param {number} [input.withdrawnFromBagMl=0] Volume withdrawn from bag before adding drug (mL)
 * @param {number} input.infusionTimeMinutes Planned infusion time (minutes)
 * @param {number} [input.numberOfDoses=1] Total number of doses to calculate
 * @param {'SDV'|'MDV'|'PBP'|'PREMIX'|'UNKNOWN'} [input.vialType='SDV'] Vial type (Single-Dose Vial enforces no leftover reuse)
 * @param {number|null} [input.maxRateMgPerMin=null] Documented max infusion rate in mg/min
 * @param {number|null} [input.labelMinInfusionMin=null] Documented min infusion time in minutes
 * @param {number|null} [input.maxFinalConcMgPerMl=null] Documented max allowed final concentration (mg/mL)
 * @param {number|null} [input.minFinalConcMgPerMl=null] Documented min allowed final concentration (mg/mL)
 * @returns {{ ok: boolean, errors: string[], warnings: string[], alerts: Array<{severity:'danger'|'warning'|'info', message:string}>, result?: object }}
 */
export function calculateIvPreparation(input) {
  const errors = [];
  const warnings = [];
  const alerts = [];

  // 1. Validate critical required inputs (refuse calculation if missing!)
  const doseVal = Number(input?.doseValue);
  const doseUnit = normalizeUnit(input?.doseUnit);
  const concVal = Number(input?.reconstitutedConcValue);
  const concUnit = normalizeUnit(input?.reconstitutedConcUnit || doseUnit);
  const bagMl = Number(input?.nominalBagVolumeMl);
  const infMin = Number(input?.infusionTimeMinutes);
  const numDoses = Number(input?.numberOfDoses ?? 1);
  const vialStrengthVal = input?.vialStrengthValue != null && input.vialStrengthValue !== '' ? Number(input.vialStrengthValue) : null;
  const vialStrengthUnit = normalizeUnit(input?.vialStrengthUnit || doseUnit);
  const reconDiluentMl = Math.max(0, Number(input?.reconDiluentPerVialMl) || 0);
  const vialType = input?.vialType || 'SDV';

  if (!Number.isFinite(doseVal) || doseVal <= 0) {
    errors.push('Falta la dosis prescrita válida (> 0). No se realiza cálculo automático.');
  }
  if (!UNIT_DIMENSIONS[doseUnit]) {
    errors.push(`Unidad de dosis inválida: "${input?.doseUnit}".`);
  }
  if (doseUnit !== 'mL' && (!Number.isFinite(concVal) || concVal <= 0)) {
    errors.push('Falta la concentración reconstituida/del vial (> 0). Confirma contra la etiqueta oficial.');
  }
  if (!Number.isFinite(bagMl) || bagMl <= 0) {
    errors.push('Falta el volumen de la bolsa / piggyback (> 0 mL).');
  }
  if (!Number.isFinite(infMin) || infMin <= 0) {
    errors.push('Falta el tiempo de infusión (> 0 minutos).');
  }
  if (!Number.isInteger(numDoses) || numDoses < 1 || numDoses > 500) {
    errors.push('El número de dosis debe ser un entero entre 1 y 500.');
  }

  if (errors.length) {
    return { ok: false, errors, warnings, alerts };
  }

  // 2. Dimensional normalization
  const isMass = UNIT_DIMENSIONS[doseUnit] === 'mass';
  const isUnits = UNIT_DIMENSIONS[doseUnit] === 'units';
  const isDirectMl = doseUnit === 'mL';

  let doseInConcUnit = doseVal;
  let doseInMg = null;
  let drawVolumeMl = 0;

  try {
    if (isDirectMl) {
      drawVolumeMl = doseVal;
      if (Number.isFinite(concVal) && concVal > 0 && UNIT_DIMENSIONS[concUnit] === 'mass') {
        doseInMg = convertUnit(doseVal * concVal, concUnit, 'mg');
      }
    } else {
      doseInConcUnit = convertUnit(doseVal, doseUnit, concUnit);
      drawVolumeMl = Number((doseInConcUnit / concVal).toFixed(4));
      if (isMass) {
        doseInMg = convertUnit(doseVal, doseUnit, 'mg');
      }
    }
  } catch (err) {
    return { ok: false, errors: [err.message], warnings, alerts };
  }

  // Guardrail against implausible draw volume (catches factor-of-10/100/1000 input typos!)
  if (drawVolumeMl > 500) {
    alerts.push({
      severity: 'danger',
      message: `ALERTA DE VERIFICACIÓN: Volumen a extraer inusualmente alto (${drawVolumeMl.toFixed(2)} mL). Verifica unidades (mg vs g vs mcg) y concentración.`,
    });
  } else if (drawVolumeMl < 0.05 && !isDirectMl) {
    alerts.push({
      severity: 'warning',
      message: `ALERTA DE VERIFICACIÓN: Volumen a extraer muy pequeño (${drawVolumeMl.toFixed(4)} mL). Verifica unidades (mg vs mcg) y precisión de jeringa.`,
    });
  }

  // 3. Vial count & leftover calculations (STRICT SDV compliance!)
  let exactVialsPerDose = null;
  let wholeVialsPerDose = null;
  let leftoverPerDoseValue = null;
  let leftoverPerDoseUnit = null;
  let totalVialsForCourse = null;
  let totalReconDiluentMl = null;
  let totalLeftoverValue = null;

  if (vialStrengthVal !== null && Number.isFinite(vialStrengthVal) && vialStrengthVal > 0) {
    try {
      const vialStrengthInDoseUnit = isDirectMl
        ? vialStrengthVal
        : convertUnit(vialStrengthVal, vialStrengthUnit, doseUnit);

      exactVialsPerDose = Number((doseVal / vialStrengthInDoseUnit).toFixed(4));
      wholeVialsPerDose = Math.ceil(exactVialsPerDose - 1e-9);

      const usedFromWholeVials = wholeVialsPerDose * vialStrengthInDoseUnit;
      leftoverPerDoseValue = Number(Math.max(0, usedFromWholeVials - doseVal).toFixed(4));
      leftoverPerDoseUnit = doseUnit;

      // CRITICAL SAFETY RULE: For Single-Dose Vials (SDV) or unknown vial type,
      // NEVER pool or reuse leftover drug across doses without explicit sterile compounding protocol/BUD!
      if (vialType === 'SDV' || vialType === 'UNKNOWN') {
        totalVialsForCourse = wholeVialsPerDose * numDoses;
        totalLeftoverValue = Number((leftoverPerDoseValue * numDoses).toFixed(4));
        if (leftoverPerDoseValue > 0) {
          alerts.push({
            severity: 'warning',
            message: `Vial de dosis única (SDV): sobrante de ${leftoverPerDoseValue} ${doseUnit} por dosis (${totalLeftoverValue} ${doseUnit} en ${numDoses} dosis). NO reutilizar sobrantes de SDV automáticamente; seguir USP <797> y política institucional.`,
          });
        }
      } else {
        // MDV / Pharmacy Bulk Package — STILL warn that reuse requires pharmacist validation & USP <797> dating!
        const theoreticalTotalVials = Math.ceil((exactVialsPerDose * numDoses) - 1e-9);
        totalVialsForCourse = wholeVialsPerDose * numDoses;
        totalLeftoverValue = Number((leftoverPerDoseValue * numDoses).toFixed(4));
        if (leftoverPerDoseValue > 0 && theoreticalTotalVials < totalVialsForCourse) {
          warnings.push(
            `Vial multidosis/bulk (${vialType}): sin reutilización automática se asignan ${totalVialsForCourse} viales (${wholeVialsPerDose}/dosis). Con consolidación validada por farmacéutico bajo USP <797> podrían bastar ${theoreticalTotalVials} viales.`
          );
        }
      }

      totalReconDiluentMl = Number((totalVialsForCourse * reconDiluentMl).toFixed(2));
    } catch (err) {
      warnings.push(`No se pudo calcular cantidad de viales: ${err.message}`);
    }
  } else {
    warnings.push('Potencia por vial no indicada: no se calculó número exacto de viales ni sobrante.');
  }

  // 4. Final Volume: Nominal vs Actual (bag + overfill - withdrawn + added drug volume)
  const bagVolumes = calculateFinalBagVolume({
    nominalBagMl: bagMl,
    drugAddedMl: drawVolumeMl,
    overfillMl: Number(input?.bagOverfillMl) || 0,
    withdrawnMl: Number(input?.withdrawnFromBagMl) || 0,
  });

  // 5. Final Concentration (both nominal and actual)
  let nominalConcMgPerMl = null;
  let actualConcMgPerMl = null;
  let nominalConcDisplay = null;
  let actualConcDisplay = null;

  if (isMass && doseInMg !== null) {
    nominalConcMgPerMl = Number((doseInMg / bagVolumes.nominalBagMl).toFixed(4));
    actualConcMgPerMl = Number((doseInMg / bagVolumes.actualFinalVolumeMl).toFixed(4));
    nominalConcDisplay = `${nominalConcMgPerMl} mg/mL`;
    actualConcDisplay = `${actualConcMgPerMl} mg/mL`;
  } else if (isUnits) {
    const nomU = Number((doseVal / bagVolumes.nominalBagMl).toFixed(4));
    const actU = Number((doseVal / bagVolumes.actualFinalVolumeMl).toFixed(4));
    nominalConcDisplay = `${nomU} units/mL`;
    actualConcDisplay = `${actU} units/mL`;
  } else if (isDirectMl) {
    nominalConcDisplay = `${Number((doseVal / bagVolumes.nominalBagMl).toFixed(4))} mL/mL`;
    actualConcDisplay = `${Number((doseVal / bagVolumes.actualFinalVolumeMl).toFixed(4))} mL/mL`;
  }

  // Concentration limit checks
  const maxConc = Number(input?.maxFinalConcMgPerMl);
  const minConc = Number(input?.minFinalConcMgPerMl);

  if (actualConcMgPerMl !== null && Number.isFinite(maxConc) && maxConc > 0) {
    if (nominalConcMgPerMl > maxConc || actualConcMgPerMl > maxConc) {
      alerts.push({
        severity: 'danger',
        message: `CONCENTRACIÓN EXCEDE EL LÍMITE DOCUMENTADO: nominal ${nominalConcMgPerMl} mg/mL / real ${actualConcMgPerMl} mg/mL supera el máximo permitido de ${maxConc} mg/mL. Aumenta el volumen del diluyente o verifica vía central según etiqueta.`,
      });
    }
  }
  if (actualConcMgPerMl !== null && Number.isFinite(minConc) && minConc > 0) {
    if (actualConcMgPerMl < minConc) {
      alerts.push({
        severity: 'warning',
        message: `Concentración final real (${actualConcMgPerMl} mg/mL) por debajo del mínimo documentado (${minConc} mg/mL). Verifica estabilidad en la etiqueta oficial.`,
      });
    }
  }

  // 6. Infusion Rate (mL/h) & Max Rate Enforcement
  const rateNominalMlPerHr = Number(((bagVolumes.nominalBagMl * 60) / infMin).toFixed(2));
  const rateActualMlPerHr = Number(((bagVolumes.actualFinalVolumeMl * 60) / infMin).toFixed(2));
  const actualRateMgPerMin = doseInMg !== null ? Number((doseInMg / infMin).toFixed(3)) : null;

  const minTimeEval = evaluateMinimumInfusionTime({
    doseInMg: doseInMg || 0,
    maxRateMgPerMin: Number(input?.maxRateMgPerMin) || null,
    labelMinInfusionMin: Number(input?.labelMinInfusionMin) || null,
  });

  let rateExceedsLimit = false;
  if (minTimeEval.requiredMinMinutes !== null && infMin < minTimeEval.requiredMinMinutes) {
    rateExceedsLimit = true;
    alerts.push({
      severity: 'danger',
      message: `VELOCIDAD EXCEDE LÍMITE SEGURO: ${infMin} min es menor al tiempo mínimo requerido de ${minTimeEval.requiredMinMinutes} min (${minTimeEval.explanation}). NO administrar en ${infMin} min sin revisión farmacéutica.`,
    });
  }

  // 7. Total course drug amount
  const totalDrugValue = Number((doseVal * numDoses).toFixed(4));
  const totalBags = numDoses;

  return {
    ok: true,
    errors: [],
    warnings,
    alerts,
    result: {
      isMathematicalCalculationOnly: true,
      disclaimer:
        'Cálculo matemático auxiliar. No constituye recomendación clínica ni sustituye la verificación del farmacéutico.',
      dose: { value: doseVal, unit: doseUnit, doseInMg },
      reconstitution: {
        concentrationValue: concVal,
        concentrationUnit: `${concUnit}/mL`,
        diluentPerVialMl: reconDiluentMl,
        drawVolumeMl,
      },
      vials: {
        vialType,
        vialStrengthValue: vialStrengthVal,
        vialStrengthUnit: vialStrengthVal ? vialStrengthUnit : null,
        exactVialsPerDose,
        wholeVialsPerDose,
        leftoverPerDoseValue,
        leftoverPerDoseUnit,
      },
      volume: bagVolumes,
      finalConcentration: {
        nominalMgPerMl: nominalConcMgPerMl,
        actualMgPerMl: actualConcMgPerMl,
        nominalDisplay: nominalConcDisplay,
        actualDisplay: actualConcDisplay,
      },
      infusion: {
        plannedMinutes: infMin,
        rateNominalMlPerHr,
        rateActualMlPerHr,
        actualRateMgPerMin,
        minTimeEval,
        rateExceedsLimit,
      },
      courseTotals: {
        numberOfDoses: numDoses,
        totalDrugValue,
        totalDrugUnit: doseUnit,
        totalVialsForCourse,
        totalBags,
        totalReconDiluentMl,
        totalLeftoverValue,
        totalLeftoverUnit: leftoverPerDoseUnit,
      },
    },
  };
}
