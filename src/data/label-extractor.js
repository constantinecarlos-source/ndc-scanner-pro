/**
 * @module data/label-extractor
 * Converts raw FDA openFDA SPL JSON (INCLUDING HTML `*_table` sections!) & NDC Directory records
 * into the unified NDC Scanner Pro monograph structure while preserving EVERY number, unit,
 * temperature, concentration, and time verbatim from the official source.
 */

import { isLikelyRepackager } from '../core/ndc-normalizer.js';

const SECTION_PATTERNS = {
  reconstitution: /\breconstitut|sterile water for injection|bacteriostatic water|add\s+\d+(?:\.\d+)?\s*mL|diluent to be added|swirl|displacement|resulting concentration|approximate.*concentration|withdrawable volume|available volume|no reconstitution|ready[- ]to[- ]use|premix/i,
  reconstitutionVolume: /\b(?:add|adding|added|with)\s+\d+(?:\.\d+)?\s*(?:to\s+\d+(?:\.\d+)?\s*)?mL|amount of diluent|volume of diluent|\d+(?:\.\d+)?\s*mL\s+of\s+(?:sterile water|0\.9%|5%|dextrose|sodium chloride|bacteriostatic)/i,
  reconstitutionConc: /\b(?:resulting|final|approximate|average|reconstituted|initial)\s+(?:[a-z]+\s+){0,3}concentration|\d+(?:\.\d+)?\s*(?:mg|g|mcg|units?)\s*\/\s*mL/i,
  reconstitutionResultVol: /\b(?:withdrawable|available|resulting|total|final|approximate)\s+(?:[a-z]+\s+){0,2}volume|final volume of\s+\d+/i,
  displacement: /\bdisplacement|overfill|powder volume/i,
  dilution: /\bdilut|compatible|0\.9%\s*sodium chloride|5%\s*dextrose|lactated ringer|final concentration|infusion bag|piggyback|further diluted|infusion solution/i,
  dilutionConc: /\b(?:concentration|concentrations?)\s+(?:of|not\s+(?:to\s+)?exceed|less than|no greater than|between|from|up to)\s+[^\.;]{2,60}(?:mg\/mL|%|g\/mL)|\b(?:≤|<=|<|not\s+more\s+than|maximum\s+concentration)\s*\d+(?:\.\d+)?\s*mg\/mL/i,
  dilutionVol: /\b(?:in|with|to|into|at least)\s+\d+(?:\.\d+)?\s*(?:to\s+\d+(?:\.\d+)?\s*)?mL\s+of\s+(?:0\.9%|5%|sodium chloride|dextrose|compatible|infusion|sterile|lactated)|\b(?:50|100|150|200|250|500|1000)\s*mL\b/i,
  administration: /\binfus|intravenous|over\s+(?:a\s+period\s+of\s+)?(?:at\s+least\s+)?(?:approximately\s+)?\d+|minutes?|hours?|mg\/min|mg\/hr|filter|micron|in-line|bolus|extravasat/i,
  maxRate: /\b(?:rate|exceed|maximum|no faster than|not faster than|not exceed)[^\.;]{0,60}(?:mg\/min|mg\/hr|mg\/hour|mL\/min|mL\/hr)|\b\d+(?:\.\d+)?\s*mg\/min\b/i,
  filter: /\bfilter|micron|0\.2\s*µm|0\.22\s*µm|0\.2\s*micron|in-line/i,
  stability: /\bstabilit|stable\b|refrigerat|room temperature|2°C|8°C|20°C|25°C|protect from light|freez|discard|beyond|storage|hours?\s+at|days?\s+at/i,
  alerts: /\bincompatib|do not mix|do not use|do not refrigerat|do not freez|precipitat|calcium|dextrose|single-dose|single dose|preservative|benzyl alcohol|hazardous|vesicant|black box|warning|caution/i,
};

const KNOWN_DILUENTS = [
  { label: 'SWFI (Sterile Water for Injection)', re: /sterile water for injection/i },
  { label: 'NSS 0.9% (0.9% Sodium Chloride)', re: /0\.9%\s*sodium chloride|normal saline/i },
  { label: 'D5W (5% Dextrose Injection)', re: /5%\s*dextrose/i },
  { label: "Lactated Ringer's (LR)", re: /lactated ringer/i },
  { label: 'D5NS (5% Dextrose & 0.9% NaCl)', re: /5%\s*dextrose\s*(?:and|in|\/)\s*0\.9%\s*sodium chloride/i },
  { label: 'D5 0.45% NaCl', re: /5%\s*dextrose\s*(?:and|in|\/)\s*0\.45%\s*sodium chloride/i },
  { label: 'Bacteriostatic Water for Injection', re: /bacteriostatic water for injection/i },
];

/**
 * Decodes HTML numeric and named entities commonly used in FDA SPL XML tables.
 */
function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&deg;/gi, '°')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&le;/gi, '≤')
    .replace(/&ge;/gi, '≥')
    .replace(/&plusmn;/gi, '±')
    .replace(/&micro;/gi, 'µ');
}

/**
 * Safely parses an FDA SPL HTML `<table>` string into structured rows of plain text cells.
 * Never executes or injects HTML — outputs pure text arrays.
 * @param {string} htmlTable
 * @returns {{ rows: string[][], plainText: string, category: 'reconstitution'|'stability'|'dilution'|'other' }}
 */
export function parseSplHtmlTable(htmlTable) {
  const rowMatches = [...String(htmlTable || '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows = [];

  for (const rm of rowMatches) {
    const cellMatches = [...rm[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)];
    const cells = cellMatches
      .map((cm) =>
        decodeHtmlEntities(cm[1].replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim()
      )
      .filter((c) => c.length > 0);
    if (cells.length) rows.push(cells);
  }

  const plainText = rows.map((r) => r.join(' | ')).join('\n');

  let category = 'other';
  if (/amount of diluent|volume of diluent|diluent to be added|reconstitut|withdrawable volume|approximate.*concentration|vial dosage size|vial content/i.test(plainText)) {
    category = 'reconstitution';
  } else if (/room temperature|refrigerat|storage|stability|stable|rt\/l|2°c|4°c|5°c|25°c|hours|days/i.test(plainText) && /diluent|solution|sodium chloride|dextrose|admixture|concentration/i.test(plainText)) {
    category = 'stability';
  } else if (/compatible|infusion solution|dilut/i.test(plainText) && /mL|mg\/mL|sodium chloride|dextrose/i.test(plainText)) {
    category = 'dilution';
  }

  return { rows, plainText, category };
}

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
      const parts = decodeHtmlEntities(String(block))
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
 * Extracts and categorizes relevant operational tables from an openFDA SPL record.
 */
function extractOperationalTables(record) {
  const tableFields = [
    'dosage_and_administration_table',
    'storage_and_handling_table',
    'spl_unclassified_section_table',
    'dosage_forms_and_strengths_table',
    'how_supplied_table',
  ];

  const tables = { reconstitution: [], dilution: [], stability: [] };
  for (const field of tableFields) {
    const arr = record[field];
    if (!Array.isArray(arr)) continue;
    for (const html of arr) {
      const parsed = parseSplHtmlTable(html);
      if (parsed.rows.length < 2) continue;
      if (parsed.category === 'reconstitution') tables.reconstitution.push(parsed);
      else if (parsed.category === 'stability') tables.stability.push(parsed);
      else if (parsed.category === 'dilution') tables.dilution.push(parsed);
    }
  }
  return tables;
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
 * Finds known diluents explicitly named inside a given text snippet.
 */
function extractNamedDiluents(text) {
  return KNOWN_DILUENTS.filter((d) => d.re.test(text)).map((d) => d.label);
}

/**
 * Builds a unified monograph object from an official openFDA Drug Label record.
 * Parses BOTH narrative SPL sections AND HTML preparation/reconstitution/stability tables!
 * @param {object} record Raw openFDA label result
 * @param {{ matchedNdc?: string|null, rxnavMeta?: object|null }} [context]
 * @returns {object}
 */
export function buildMonographFromOpenFdaLabel(record, context = {}) {
  const of = record.openfda || {};
  const genericName = (of.generic_name || [context.rxnavMeta?.conceptName || 'Medicamento sin nombre genérico'])[0];
  const brandName = (of.brand_name || [genericName])[0];
  const manufacturer = (of.manufacturer_name || [context.rxnavMeta?.labeler || 'Fabricante no indicado en openFDA'])[0];
  const packageNdcs = of.package_ndc || (context.matchedNdc ? [context.matchedNdc] : []);
  const productNdc = (of.product_ndc || [])[0] || (context.rxnavMeta?.ndc9 || null);
  const route = (of.route || ['Vía no indicada']).join(', ');
  const setId = record.set_id || of.spl_set_id?.[0] || context.rxnavMeta?.splSetIdItem || null;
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
  const splTables = extractOperationalTables(record);
  const fullText = allSentences.map((s) => s.text).join(' ');
  const vialInfo = detectVialType(fullText);
  const preservative = detectPreservatives(fullText);

  const pickHits = (regex, limit = 4, scope = allSentences) =>
    scope
      .filter((s) => regex.test(s.text))
      .map((s) => s.text)
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .slice(0, limit);

  const prepScope = allSentences.filter((s) =>
    ['dosage_and_administration', 'preparation_and_administration', 'instructions_for_use', 'dosage_forms_and_strengths', 'how_supplied', 'storage_and_handling'].includes(s.field)
  );

  // Reconstitution extraction (narrative + tables!)
  const reconHits = pickHits(SECTION_PATTERNS.reconstitution, 6, prepScope);
  const reconTextBlock = reconHits.join(' ') + '\n' + splTables.reconstitution.map((t) => t.plainText).join('\n');
  const isReadyLiquid =
    !splTables.reconstitution.length &&
    !/reconstitut|powder|lyophilized|cake/i.test((record.dosage_forms_and_strengths?.[0] || '') + ' ' + (record.how_supplied?.[0] || '')) &&
    /solution|injection|premix|ready[- ]to[- ]use|mg\/mL/i.test((record.dosage_forms_and_strengths?.[0] || '') + ' ' + (record.how_supplied?.[0] || ''));

  const reconDiluentsFound = extractNamedDiluents(reconTextBlock);
  const reconVolHits = pickHits(SECTION_PATTERNS.reconstitutionVolume, 3, prepScope);
  const reconConcHits = pickHits(SECTION_PATTERNS.reconstitutionConc, 3, prepScope);
  const reconResVolHits = pickHits(SECTION_PATTERNS.reconstitutionResultVol, 2, prepScope);
  const dispHits = pickHits(SECTION_PATTERNS.displacement, 2, prepScope);

  const tableReconSummary = splTables.reconstitution.length
    ? splTables.reconstitution[0].rows.slice(0, 8).map((r) => r.join(' · ')).join(' | ')
    : null;

  // Dilution extraction
  const dilHits = pickHits(SECTION_PATTERNS.dilution, 6, prepScope);
  const dilTextBlock = dilHits.join(' ') + '\n' + splTables.dilution.map((t) => t.plainText).join('\n') + '\n' + splTables.stability.map((t) => t.plainText).join('\n');
  const compatSolutionsFound = extractNamedDiluents(dilTextBlock);
  const dilConcHits = pickHits(SECTION_PATTERNS.dilutionConc, 2, prepScope);
  const dilVolHits = pickHits(SECTION_PATTERNS.dilutionVol, 3, prepScope);

  // Administration extraction
  const adminHits = pickHits(SECTION_PATTERNS.administration, 4, prepScope);
  const maxRateHits = pickHits(SECTION_PATTERNS.maxRate, 2, prepScope);
  const filterHits = pickHits(SECTION_PATTERNS.filter, 2, prepScope);

  // Stability extraction
  const stabHits = pickHits(SECTION_PATTERNS.stability, 6, prepScope);
  const alertHits = pickHits(SECTION_PATTERNS.alerts, 5, allSentences);

  const rawSections = {};
  for (const f of operationalFields) {
    if (record[f]?.length) {
      rawSections[f] = decodeHtmlEntities(record[f].join('\n\n'));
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
      (decodeHtmlEntities(record.dosage_forms_and_strengths?.[0] || '').slice(0, 240) || 'Confirmar presentación exacta en el vial'),
    strength: decodeHtmlEntities(record.dosage_forms_and_strengths?.[0] || '').slice(0, 240) || 'Confirmar potencia impresa en el vial',
    concentration: reconConcHits[0] || 'Confirmar concentración exacta en la etiqueta oficial SPL',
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
      diluent: isReadyLiquid
        ? 'Presentación líquida / premezclada (confirmar en SPL si requiere dilución sin reconstitución)'
        : reconDiluentsFound.length
          ? reconDiluentsFound.join(' · ')
          : reconHits[0] || null,
      volumeMl: null,
      volumeText: isReadyLiquid
        ? 'No aplica reconstitución de polvo (confirmar etiqueta del vial)'
        : reconVolHits.length
          ? reconVolHits.join(' | ')
          : tableReconSummary || (reconHits.length ? reconHits.slice(0, 2).join(' | ') : null),
      resultingConcentration: reconConcHits.length
        ? reconConcHits.join(' | ')
        : splTables.reconstitution.length
          ? 'Ver tabla oficial de reconstitución SPL abajo ↓'
          : null,
      resultingVolume: reconResVolHits.length
        ? reconResVolHits.join(' | ')
        : splTables.reconstitution.length
          ? 'Ver tabla oficial de reconstitución SPL abajo ↓'
          : null,
      powderDisplacement: dispHits.length ? dispHits.join(' | ') : null,
      specialInstructions: reconHits.length || splTables.reconstitution.length
        ? 'Extractos verbatim del SPL oficial del fabricante (en inglés). Confirma la potencia exacta de tu vial en la tabla o insert completo.'
        : null,
    },
    dilution: {
      compatibleSolutions: compatSolutionsFound.length ? compatSolutionsFound : dilHits.slice(0, 3),
      allowedFinalConcentration: dilConcHits.length ? dilConcHits.join(' | ') : null,
      recommendedVolume: dilVolHits.length ? dilVolHits.join(' | ') : dilHits[0] || null,
      alternativeVolumes: [],
      restrictions: alertHits.find((s) => /incompatib|do not mix|calcium|dextrose|precipitat/i.test(s)) || null,
      piggybackHabitual: null, // NEVER invent habitual piggyback from raw SPL!
    },
    administration: {
      route,
      infusionTime: adminHits.length ? adminHits.slice(0, 3).join(' | ') : null,
      maxRate: maxRateHits.length ? maxRateHits.join(' | ') : null,
      filterRequirement: filterHits.length ? filterHits.join(' | ') : null,
      specialPrecautions: alertHits.find((s) => /bolus|rapid|extravasat|central|peripheral|phlebitis/i.test(s)) || null,
    },
    stability: {
      afterReconstitution: stabHits.find((s) => /reconstit/i.test(s)) || stabHits[0] || null,
      afterDilution: stabHits.find((s) => /dilut|infusion|admixture|bag/i.test(s)) || stabHits[1] || null,
      roomTemp: stabHits.find((s) => /room temp|20°C|25°C|ambient/i.test(s)) || null,
      refrigeration: stabHits.find((s) => /refrigerat|2°C|8°C|4°C|5°C/i.test(s)) || null,
      freezing: stabHits.find((s) => /freez|frozen|-20|-10/i.test(s)) || null,
      lightProtection: stabHits.find((s) => /light/i.test(s)) || null,
      containerRestrictions: stabHits.find((s) => /pvc|glass|plastic|container|bag|aluminum/i.test(s)) || null,
      storageUnopened: decodeHtmlEntities(record.storage_and_handling?.[0] || '').slice(0, 300) || null,
    },
    splTables,
    alerts: [
      ...alertHits,
      'Extracto automático verbatim del SPL oficial en openFDA: puede cubrir varias potencias del mismo fabricante. Confirma contra el insert completo en DailyMed antes de preparar.',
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
    strength: activeStr || rxnavMeta?.conceptName || 'Confirmar en etiqueta del vial',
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
    splTables: { reconstitution: [], dilution: [], stability: [] },
    alerts: [
      'Producto identificado en el Directorio Oficial NDC de la FDA / RxNav, pero el texto completo del insert de este NDC específico no estuvo indexado en openFDA Label API. Abre el enlace oficial de DailyMed arriba para consultar reconstitución, dilución y estabilidad.',
    ],
    compatibility: { diluent: {}, ysite: {}, admixture: {} },
    rawSections: {},
    calcPreset: null,
  };
}
