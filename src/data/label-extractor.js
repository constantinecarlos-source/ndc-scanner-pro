/**
 * @module data/label-extractor
 * Converts raw FDA openFDA SPL JSON & NDC Directory records into the unified
 * NDC Scanner Pro monograph structure while preserving EVERY number, unit,
 * temperature, concentration, and time verbatim from the official source.
 */

import { isLikelyRepackager } from '../core/ndc-normalizer.js';

const SECTION_PATTERNS = {
  reconstitution: /\breconstitut|sterile water for injection|bacteriostatic water|add\s+\d+(?:\.\d+)?\s*mL|swirl|displacement|resulting concentration/i,
  dilution: /\bdilut|compatible|0\.9%\s*sodium chloride|5%\s*dextrose|lactated ringer|final concentration|infusion bag|piggyback|mg\/mL|overfill/i,
  administration: /\binfus|intravenous|over\s+\d+|minutes?|hours?|mg\/min|mg\/hr|filter|micron|in-line|bolus|extravasat/i,
  stability: /\bstabilit|stable\b|refrigerat|room temperature|2°C|8°C|20°C|25°C|protect from light|freez|discard|beyond|storage|hours? at|days? at/i,
  alerts: /\bincompatib|do not mix|do not use|do not refrigerat|do not freez|precipitat|calcium|dextrose|single-dose|single dose|preservative|benzyl alcohol|hazardous|vesicant|black box|warning|caution/i,
};

/**
 * Formats FDA YYYYMMDD effective_time into YYYY-MM-DD.
 */
export function formatFdaDate(effectiveTime) {
  const s = String(effectiveTime || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s || 'Fecha no indicada en SPL';
}

/**
 * Splits SPL sections into verbatim sentences without altering any numeric values or units.
 */
function extractVerbatimSentences(record, fieldNames) {
  const sentences = [];
  for (const field of fieldNames) {
    const arr = record[field];
    if (!Array.isArray(arr)) continue;
    for (const block of arr) {
      const parts = String(block)
        .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9•])/)
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter((s) => s.length >= 12);
      for (const text of parts) {
        sentences.push({ field, text });
      }
    }
  }
  return sentences;
}

/**
 * Detects Single-Dose vs Multiple-Dose vs Pharmacy Bulk Package vs Premix from SPL text.
 */
function detectVialType(fullText) {
  if (/pharmacy bulk package/i.test(fullText)) {
    return { code: 'PBP', label: 'Pharmacy Bulk Package (Uso exclusivo en cabina ISO 5)' };
  }
  if (/premix|ready-to-use|flexible plastic container|viaflex|duplex|galaxy/i.test(fullText)) {
    return { code: 'PREMIX', label: 'Presentación premezclada / contenedor flexible (confirmar etiqueta)' };
  }
  const hasSingle = /single[- ]dose|single[- ]use/i.test(fullText);
  const hasMulti = /multiple[- ]dose|multi[- ]dose/i.test(fullText);
  if (hasSingle && hasMulti) {
    return { code: 'UNKNOWN', label: 'La etiqueta cubre presentaciones SDV y MDV — confirmar exactamente en el vial' };
  }
  if (hasSingle) {
    return { code: 'SDV', label: 'Single-Dose Vial (Vial de dosis única)' };
  }
  if (hasMulti) {
    return { code: 'MDV', label: 'Multiple-Dose Vial (Vial multidosis)' };
  }
  return { code: 'UNKNOWN', label: 'Dato no confirmado. Consultar etiqueta oficial o farmacéutico.' };
}

/**
 * Detects documented preservative info verbatim.
 */
function detectPreservatives(fullText) {
  if (/preservative[- ]free|contains no preservative|no preservative/i.test(fullText)) {
    return 'Documentado en SPL: libre de preservativos (confirmar presentación exacta del vial).';
  }
  const found = [];
  if (/benzyl alcohol/i.test(fullText)) found.push('alcohol bencílico');
  if (/methylparaben|propylparaben|paraben/i.test(fullText)) found.push('parabenos');
  if (/metabisulfite|sulfite/i.test(fullText)) found.push('sulfitos/metabisulfito');
  if (/phenol\b/i.test(fullText)) found.push('fenol');
  if (found.length) {
    return `Mencionado en etiqueta SPL: ${found.join(', ')} (confirmar si aplica a este NDC exacto).`;
  }
  return null;
}

/**
 * Builds a unified monograph object from an official openFDA Drug Label record.
 * @param {object} record Raw openFDA label result
 * @param {{ matchedNdc?: string|null, rxnavMeta?: object|null }} [context]
 * @returns {object}
 */
export function buildMonographFromOpenFdaLabel(record, context = {}) {
  const of = record.openfda || {};
  const genericName = (of.generic_name || ['Medicamento sin nombre genérico'])[0];
  const brandName = (of.brand_name || [genericName])[0];
  const manufacturer = (of.manufacturer_name || [context.rxnavMeta?.labeler || 'Fabricante no indicado en openFDA'])[0];
  const packageNdcs = of.package_ndc || (context.matchedNdc ? [context.matchedNdc] : []);
  const productNdc = (of.product_ndc || [])[0] || (context.rxnavMeta?.ndc9 || null);
  const route = (of.route || ['Vía no indicada']).join(', ');
  const setId = record.set_id || context.rxnavMeta?.splSetIdItem || null;
  const revisionDate = formatFdaDate(record.effective_time);
  const dailyMedUrl = setId
    ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
    : `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(context.matchedNdc || genericName)}`;

  const operationalFields = [
    'dosage_and_administration',
    'preparation_and_administration',
    'dosage_forms_and_strengths',
    'how_supplied',
    'storage_and_handling',
    'warnings_and_cautions',
    'warnings',
    'boxed_warning',
    'description',
    'drug_interactions',
    'instructions_for_use',
  ];

  const allSentences = extractVerbatimSentences(record, operationalFields);
  const fullText = allSentences.map((s) => s.text).join(' ');
  const vialInfo = detectVialType(fullText);
  const preservative = detectPreservatives(fullText);

  const pickHits = (regex, limit = 5) =>
    allSentences
      .filter((s) => regex.test(s.text))
      .map((s) => s.text)
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .slice(0, limit);

  const reconHits = pickHits(SECTION_PATTERNS.reconstitution, 4);
  const dilHits = pickHits(SECTION_PATTERNS.dilution, 4);
  const adminHits = pickHits(SECTION_PATTERNS.administration, 4);
  const stabHits = pickHits(SECTION_PATTERNS.stability, 4);
  const alertHits = pickHits(SECTION_PATTERNS.alerts, 5);

  const rawSections = {};
  for (const f of operationalFields) {
    if (record[f]?.length) {
      rawSections[f] = record[f].join('\n\n');
    }
  }

  return {
    id: `fda_${setId || record.id || Date.now()}`,
    genericName,
    brandName,
    category: 'Consulta en vivo FDA SPL',
    manufacturer,
    isRepackager: isLikelyRepackager(manufacturer),
    productNdc,
    packageNdcs,
    matchedNdc: context.matchedNdc || packageNdcs[0] || null,
    presentation:
      context.rxnavMeta?.packaging?.join(' · ') ||
      (record.dosage_forms_and_strengths?.[0]?.slice(0, 220) || 'Confirmar presentación exacta en el vial'),
    strength: record.dosage_forms_and_strengths?.[0]?.slice(0, 220) || 'Confirmar potencia impresa en el vial',
    concentration: 'Confirmar concentración exacta en la etiqueta oficial SPL',
    dosageForm: (of.dosage_form || ['Consultar SPL'])[0],
    route,
    vialType: vialInfo.code,
    vialTypeLabel: vialInfo.label,
    preservative,
    source: {
      name: 'openFDA / DailyMed Official SPL (Extracto automático verbatim)',
      setId,
      revisionDate,
      url: dailyMedUrl,
      verificationStatus: 'AUTO_EXTRACTED_SPL',
    },
    reconstitution: {
      diluent: reconHits[0] || null,
      volumeMl: null,
      volumeText: reconHits.length ? reconHits.join(' | ') : null,
      resultingConcentration: null,
      resultingVolume: null,
      powderDisplacement: null,
      specialInstructions: reconHits.length
        ? 'Extractos textuales del SPL oficial (en inglés). Confirma la presentación y volumen exacto en el insert completo.'
        : null,
    },
    dilution: {
      compatibleSolutions: dilHits.length ? dilHits : [],
      allowedFinalConcentration: null,
      recommendedVolume: null,
      alternativeVolumes: [],
      restrictions: null,
      piggybackHabitual: null, // NEVER invent habitual piggyback from raw SPL!
    },
    administration: {
      route,
      infusionTime: adminHits.length ? adminHits.join(' | ') : null,
      maxRate: null,
      filterRequirement: null,
      specialPrecautions: null,
    },
    stability: {
      afterReconstitution: stabHits[0] || null,
      afterDilution: stabHits[1] || null,
      roomTemp: stabHits.find((s) => /room temp|20°C|25°C/i.test(s)) || null,
      refrigeration: stabHits.find((s) => /refrigerat|2°C|8°C|4°C|5°C/i.test(s)) || null,
      freezing: stabHits.find((s) => /freez|frozen|-20/i.test(s)) || null,
      lightProtection: stabHits.find((s) => /light/i.test(s)) || null,
      containerRestrictions: null,
      storageUnopened: record.storage_and_handling?.[0]?.slice(0, 300) || null,
    },
    alerts: [
      ...alertHits,
      'Extracto automático del SPL oficial de openFDA: puede incluir múltiples potencias o indicaciones. Verifica siempre el insert completo en DailyMed antes de preparar.',
    ],
    compatibility: { diluent: {}, ysite: {}, admixture: {} },
    rawSections,
    calcPreset: null,
  };
}

/**
 * Builds a directory-level monograph when openFDA NDC Directory or RxNav finds the product
 * but full SPL label text is not indexed in openFDA Label API.
 */
export function buildMonographFromDirectory(dirRecord, matchedNdc, rxnavMeta = null) {
  const genericName = dirRecord.generic_name || rxnavMeta?.conceptName || 'Producto en Directorio NDC FDA';
  const brandName = dirRecord.brand_name || genericName;
  const manufacturer = dirRecord.labeler_name || rxnavMeta?.labeler || 'Registrante no indicado';
  const pkgList = (dirRecord.packaging || []).map((p) => p.package_ndc);
  const matchedPkgObj = (dirRecord.packaging || []).find((p) => p.package_ndc === matchedNdc);
  const setId = rxnavMeta?.splSetIdItem || null;
  const dailyMedUrl = setId
    ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
    : `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(matchedNdc || genericName)}`;

  const activeStr = (dirRecord.active_ingredients || [])
    .map((a) => `${a.name} ${a.strength}`)
    .join(' + ');

  return {
    id: `ndcdir_${matchedNdc || dirRecord.product_ndc || Date.now()}`,
    genericName,
    brandName,
    category: 'Directorio Oficial NDC de la FDA',
    manufacturer,
    isRepackager: isLikelyRepackager(manufacturer),
    productNdc: dirRecord.product_ndc || rxnavMeta?.ndc9 || null,
    packageNdcs: pkgList.length ? pkgList : matchedNdc ? [matchedNdc] : [],
    matchedNdc: matchedNdc || pkgList[0] || null,
    presentation: matchedPkgObj?.description || rxnavMeta?.packaging?.join(' · ') || dirRecord.dosage_form || 'Consultar empaque',
    strength: activeStr || 'Confirmar en etiqueta del vial',
    concentration: activeStr || 'Dato no confirmado. Consultar etiqueta oficial o farmacéutico.',
    dosageForm: dirRecord.dosage_form || 'No indicado',
    route: (dirRecord.route || ['No indicada']).join(', '),
    vialType: detectVialType(matchedPkgObj?.description || '').code,
    vialTypeLabel: detectVialType(matchedPkgObj?.description || '').label,
    preservative: null,
    source: {
      name: 'FDA National Drug Code Directory / NIH RxNav',
      setId,
      revisionDate: formatFdaDate(dirRecord.listing_expiration_date || dirRecord.marketing_start_date),
      url: dailyMedUrl,
      verificationStatus: 'DIRECTORY_ONLY',
    },
    reconstitution: { diluent: null, volumeMl: null, volumeText: null, resultingConcentration: null, resultingVolume: null, powderDisplacement: null, specialInstructions: null },
    dilution: { compatibleSolutions: [], allowedFinalConcentration: null, recommendedVolume: null, alternativeVolumes: [], restrictions: null, piggybackHabitual: null },
    administration: { route: (dirRecord.route || ['No indicada']).join(', '), infusionTime: null, maxRate: null, filterRequirement: null, specialPrecautions: null },
    stability: { afterReconstitution: null, afterDilution: null, roomTemp: null, refrigeration: null, freezing: null, lightProtection: null, containerRestrictions: null, storageUnopened: null },
    alerts: [
      'Producto identificado en el Directorio Oficial NDC de la FDA / RxNav, pero el texto completo del insert no estuvo disponible vía openFDA Label API. Abre el enlace oficial de DailyMed para consultar reconstitución, dilución y estabilidad.',
    ],
    compatibility: { diluent: {}, ysite: {}, admixture: {} },
    rawSections: {},
    calcPreset: null,
  };
}
