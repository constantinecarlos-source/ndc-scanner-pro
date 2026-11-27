/**
 * @module core/piggyback
 * Piggyback Habitual Library, Commercial Bag Overfill Reference,
 * 5-Tier Evidence Provenance Classification, and Internal Pharmacy Protocol Rules.
 */

export const PIGGYBACK_SIZES_ML = [25, 50, 100, 150, 200, 250, 500, 750, 1000];

/**
 * 5-tier distinction required for clinical transparency:
 * Never present habitual practice as an official manufacturer instruction.
 */
export const EVIDENCE_TIERS = {
  OFFICIAL_MANUFACTURER: {
    id: 'OFFICIAL_MANUFACTURER',
    level: 1,
    badge: 'Etiqueta Oficial (Fabricante)',
    shortBadge: 'Oficial SPL',
    tone: 'verified',
    description: 'Recomendación expresa en el Prescribing Information / SPL oficial del fabricante.',
  },
  ALLOWED_CONCENTRATION_RANGE: {
    id: 'ALLOWED_CONCENTRATION_RANGE',
    level: 2,
    badge: 'Rango Permitido por Etiqueta',
    shortBadge: 'Rango Etiqueta',
    tone: 'verified',
    description: 'Volumen derivado matemáticamente dentro del rango de concentración permitido por la etiqueta oficial.',
  },
  REFERENCED_PRACTICE: {
    id: 'REFERENCED_PRACTICE',
    level: 3,
    badge: 'Práctica Habitual con Referencia',
    shortBadge: 'Práctica Ref.',
    tone: 'info',
    description: 'Volumen de piggyback habitual respaldado por referencia institucional (NO sustituye la etiqueta del fabricante).',
  },
  INTERNAL_VALIDATED_PROTOCOL: {
    id: 'INTERNAL_VALIDATED_PROTOCOL',
    level: 4,
    badge: 'Protocolo Interno Aprobado',
    shortBadge: 'Protocolo Interno',
    tone: 'protocol',
    description: 'Protocolo interno de la farmacia con fecha de revisión y aprobación profesional.',
  },
  USER_CUSTOM_VOLUME: {
    id: 'USER_CUSTOM_VOLUME',
    level: 5,
    badge: 'Volumen Personalizado',
    shortBadge: 'Personalizado',
    tone: 'pending',
    description: 'Volumen seleccionado manualmente por el usuario. Requiere verificación farmacéutica.',
  },
};

/**
 * Typical commercial IV minibag / bag overfill reference (mL).
 * IMPORTANT: Overfill varies by manufacturer (Baxter Viaflex, B. Braun Excel/PAB, ICU Medical),
 * container material (PVC vs non-PVC), and lot. Always verify with the specific bag manufacturer's chart.
 * Values below represent published typical mean overfill values for approximation when enabled.
 */
export const BAG_OVERFILL_PROFILES = {
  none: {
    id: 'none',
    label: 'Sin sobrellenado (volumen nominal exacto / jeringa / bolsa evacuada)',
    source: 'Cálculo nominal (0 mL sobrellenado)',
    overfillMl: { 25: 0, 50: 0, 100: 0, 150: 0, 200: 0, 250: 0, 500: 0, 750: 0, 1000: 0 },
  },
  baxter_viaflex: {
    id: 'baxter_viaflex',
    label: 'Baxter Viaflex / Mini-Bag (sobrellenado típico publicado)',
    source: 'Referencia orientativa fabricante de bolsa — confirmar ficha técnica vigente de la bolsa',
    overfillMl: { 25: 5, 50: 7, 100: 10, 150: 15, 200: 18, 250: 20, 500: 30, 750: 40, 1000: 50 },
  },
  bbraun_pab: {
    id: 'bbraun_pab',
    label: 'B. Braun PAB / Excel (sobrellenado típico publicado)',
    source: 'Referencia orientativa fabricante de bolsa — confirmar ficha técnica vigente de la bolsa',
    overfillMl: { 25: 4, 50: 6, 100: 9, 150: 12, 200: 15, 250: 17, 500: 25, 750: 35, 1000: 45 },
  },
};

/**
 * Calculates actual final volume vs nominal bag volume.
 *
 * @param {object} params
 * @param {number} params.nominalBagMl Nominal commercial bag size (mL)
 * @param {number} [params.drugAddedMl=0] Volume of reconstituted/liquid drug added to bag (mL)
 * @param {number} [params.overfillMl=0] Commercial bag overfill (mL)
 * @param {number} [params.withdrawnMl=0] Volume withdrawn from bag before injecting drug (mL), if protocol removes volume
 * @returns {{ nominalBagMl: number, overfillMl: number, drugAddedMl: number, withdrawnMl: number, actualFinalVolumeMl: number, deltaFromNominalMl: number }}
 */
export function calculateFinalBagVolume({
  nominalBagMl,
  drugAddedMl = 0,
  overfillMl = 0,
  withdrawnMl = 0,
}) {
  const nominal = Number(nominalBagMl);
  const added = Math.max(0, Number(drugAddedMl) || 0);
  const overfill = Math.max(0, Number(overfillMl) || 0);
  const withdrawn = Math.max(0, Number(withdrawnMl) || 0);

  if (!Number.isFinite(nominal) || nominal <= 0) {
    throw new Error('El volumen nominal de la bolsa debe ser un número positivo.');
  }

  const actualFinalVolumeMl = Math.max(1, Number((nominal + overfill - withdrawn + added).toFixed(2)));
  const deltaFromNominalMl = Number((actualFinalVolumeMl - nominal).toFixed(2));

  return {
    nominalBagMl: nominal,
    overfillMl: overfill,
    drugAddedMl: added,
    withdrawnMl: withdrawn,
    actualFinalVolumeMl,
    deltaFromNominalMl,
  };
}

/**
 * Validates and constructs an internal pharmacy protocol record.
 * Strictly requires review date, pharmacist approver, and manufacturer scoping.
 * @param {object} data
 * @returns {{ ok: boolean, protocol?: object, errors?: string[] }}
 */
export function createInternalProtocol(data) {
  const errors = [];
  if (!data?.drugName?.trim()) errors.push('Nombre del medicamento es obligatorio.');
  if (!data?.manufacturer?.trim()) errors.push('Fabricante específico es obligatorio (los protocolos no se aplican automáticamente a otros fabricantes).');
  if (!Number(data?.doseValue) || Number(data.doseValue) <= 0) errors.push('Dosis válida es obligatoria.');
  if (!data?.doseUnit) errors.push('Unidad de dosis es obligatoria.');
  if (!data?.diluent?.trim()) errors.push('Diluyente es obligatorio.');
  if (!Number(data?.bagVolumeMl) || Number(data.bagVolumeMl) <= 0) errors.push('Volumen del piggyback (mL) es obligatorio.');
  if (!Number(data?.infusionMinutes) || Number(data.infusionMinutes) <= 0) errors.push('Tiempo de infusión (min) es obligatorio.');
  if (!data?.approvedBy?.trim()) errors.push('Aprobación profesional (farmacéutico responsable) es obligatoria.');
  if (!data?.reviewDate?.trim()) errors.push('Fecha de revisión es obligatoria.');

  if (errors.length) return { ok: false, errors };

  const id = data.id || `proto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const protocol = {
    id,
    tier: EVIDENCE_TIERS.INTERNAL_VALIDATED_PROTOCOL.id,
    drugName: data.drugName.trim(),
    ndc: (data.ndc || '').trim() || null,
    manufacturer: data.manufacturer.trim(),
    doseValue: Number(data.doseValue),
    doseUnit: data.doseUnit,
    diluent: data.diluent.trim(),
    bagVolumeMl: Number(data.bagVolumeMl),
    resultingConcentration: (data.resultingConcentration || '').trim() || null,
    infusionMinutes: Number(data.infusionMinutes),
    budText: (data.budText || '').trim() || 'Según USP <797> y protocolo institucional',
    storageText: (data.storageText || '').trim() || 'Confirmar estabilidad documentada',
    approvedBy: data.approvedBy.trim(),
    reviewDate: data.reviewDate.trim(),
    notes: (data.notes || '').trim(),
    createdAt: data.createdAt || new Date().toISOString(),
  };

  return { ok: true, protocol };
}

/**
 * Finds internal protocols matching a specific drug AND manufacturer (never cross-applies
 * silently to another manufacturer; returns manufacturer-mismatched protocols separately as warnings).
 * @param {Array<object>} protocols
 * @param {{ drugName: string, manufacturer: string, ndc?: string }} target
 * @returns {{ exactMatches: Array<object>, otherManufacturerMatches: Array<object> }}
 */
export function matchInternalProtocols(protocols, target) {
  if (!Array.isArray(protocols) || !target?.drugName) {
    return { exactMatches: [], otherManufacturerMatches: [] };
  }
  const drugNorm = target.drugName.toLowerCase().trim();
  const mfrNorm = (target.manufacturer || '').toLowerCase().trim();

  const exactMatches = [];
  const otherManufacturerMatches = [];

  for (const p of protocols) {
    const pDrug = (p.drugName || '').toLowerCase().trim();
    const sameDrug = pDrug === drugNorm || drugNorm.includes(pDrug) || pDrug.includes(drugNorm);
    if (!sameDrug) continue;

    const pMfr = (p.manufacturer || '').toLowerCase().trim();
    const sameMfr =
      (target.ndc && p.ndc && target.ndc === p.ndc) ||
      (mfrNorm && pMfr && (mfrNorm.includes(pMfr) || pMfr.includes(mfrNorm)));

    if (sameMfr) {
      exactMatches.push(p);
    } else {
      otherManufacturerMatches.push(p);
    }
  }

  return { exactMatches, otherManufacturerMatches };
}
