/**
 * @module data/label-extractor
 * Converts raw FDA openFDA SPL JSON (INCLUDING HTML `*_table` sections!) & NDC Directory records
 * into the unified NDC Scanner Pro monograph structure while:
 *  - Preserving EVERY number, unit, temperature, concentration, and time verbatim
 *  - Resolving the EXACT vial strength for the specific scanned NDC (e.g. 500 mg vs 1 g vs 2 g)
 *  - Filtering & highlighting ONLY the matching vial strength row in official SPL tables!
 */

import { isLikelyRepackager } from '../core/ndc-normalizer.js';
import { PIGGYBACK_SIZES_ML } from '../core/piggyback.js';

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
 * Parses an exact vial strength string from FDA NDC Directory or RxNorm concept name.
 * Examples:
 *  - "500 mg/1" -> { value: 500, unit: 'mg', mg: 500, display: '500 mg' }
 *  - "1 g/20mL" -> { value: 1, unit: 'g', mg: 1000, display: '1 g (1,000 mg)' }
 *  - "2 g/1" -> { value: 2, unit: 'g', mg: 2000, display: '2 g (2,000 mg)' }
 *  - "vancomycin 1000 MG Injection" -> { value: 1, unit: 'g', mg: 1000, display: '1 g (1,000 mg)' }
 *  - "50 mg/mL" -> { value: 50, unit: 'mg', mg: 50, perMl: true, display: '50 mg/mL' }
 * @param {string} rawStrength
 * @returns {object|null}
 */
export function parseStrengthSpec(rawStrength) {
  const s = String(rawStrength || '').trim();
  if (!s) return null;

  // Match concentration like "50 mg/mL" or "40 mg/1mL"
  const concMatch = s.match(/(\d+(?:\.\d+)?)\s*(mg|g|gm|mcg|ug|units?)\s*\/\s*(?:1\s*)?mL\b/i);
  if (concMatch) {
    const val = Number(concMatch[1]);
    const unit = normalizeStrengthUnit(concMatch[2]);
    return {
      raw: s,
      value: val,
      unit,
      mg: toMg(val, unit),
      perMl: true,
      display: `${val} ${unit}/mL`,
    };
  }

  // Match total vial strength like "1 g/20mL", "500 mg/1", "1000 MG", "3.375 g"
  const totalMatch = s.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mg|g|gm|gram|grams|mcg|ug|units?)\b/i);
  if (totalMatch) {
    const val = Number(totalMatch[1].replace(/,/g, ''));
    const unit = normalizeStrengthUnit(totalMatch[2]);
    const mg = toMg(val, unit);
    // Normalize 1000 mg -> display "1 g (1,000 mg)" for crystal clarity
    let display = `${val} ${unit}`;
    if (unit === 'g' && mg !== null) {
      display = `${val} g (${mg.toLocaleString('en-US')} mg)`;
    } else if (unit === 'mg' && val >= 1000 && val % 250 === 0) {
      display = `${val / 1000} g (${val.toLocaleString('en-US')} mg)`;
    }
    return {
      raw: s,
      value: val,
      unit,
      mg,
      perMl: false,
      display,
    };
  }

  return null;
}

function normalizeStrengthUnit(u) {
  const low = String(u || '').toLowerCase();
  if (low === 'g' || low === 'gm' || low === 'gram' || low === 'grams') return 'g';
  if (low === 'mg') return 'mg';
  if (low === 'mcg' || low === 'ug') return 'mcg';
  if (low.startsWith('unit')) return 'units';
  return low;
}

function toMg(val, unit) {
  if (!Number.isFinite(val)) return null;
  if (unit === 'mg') return val;
  if (unit === 'g') return Number((val * 1000).toPrecision(10));
  if (unit === 'mcg') return Number((val / 1000).toPrecision(10));
  return null;
}

/**
 * Checks whether a table cell or sentence refers to the exact scanned vial strength
 * (handles "1 g" === "1 gram" === "1,000 mg" === "1000 mg", and prevents "500 mg" from matching "2500 mg"!).
 * @param {string} text
 * @param {object} spec Output of parseStrengthSpec
 * @returns {boolean}
 */
export function textMatchesStrength(text, spec) {
  if (!text || !spec || spec.mg === null) return false;
  const s = String(text);

  // Extract every mass token in the text and compare numerically in mg
  const regex = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mg|g|gm|gram|grams|mcg)\b/gi;
  let m;
  while ((m = regex.exec(s)) !== null) {
    // Skip concentration denominators like "100 mg/mL" when matching vial dosage size
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 4);
    if (/^\s*\/\s*mL/i.test(after)) continue;

    const val = Number(m[1].replace(/,/g, ''));
    const unit = normalizeStrengthUnit(m[2]);
    const mg = toMg(val, unit);
    if (mg !== null && Math.abs(mg - spec.mg) < 0.001) {
      return true;
    }
  }
  return false;
}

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

  // Flag whether table is IM-only (e.g. Ceftriaxone IM 250/350 mg/mL table) vs IV
  const isImOnly = /intramuscular|\bIM\b|250 mg\/mL.*350 mg\/mL/i.test(plainText) && !/intravenous|\bIV\b/i.test(plainText);

  return { rows, plainText, category, isImOnly, matchedRowIndices: [] };
}

/**
 * Matches the exact scanned vial strength row(s) inside official SPL reconstitution tables!
 * Prefers IV tables/rows over IM-only tables/rows.
 * @param {Array<object>} reconTables
 * @param {object|null} strengthSpec
 * @returns {{ matchedRowText: string|null, diluentVol: string|null, resultingConc: string|null, resultingVol: string|null, preferredTableIndex: number }}
 */
export function extractMatchedStrengthFromReconTables(reconTables, strengthSpec) {
  if (!Array.isArray(reconTables) || !reconTables.length || !strengthSpec) {
    return { matchedRowText: null, diluentVol: null, resultingConc: null, resultingVol: null, preferredTableIndex: -1 };
  }

  // Sort candidate tables so IV tables come before IM-only tables
  const ordered = reconTables
    .map((tbl, idx) => ({ tbl, idx }))
    .sort((a, b) => Number(a.tbl.isImOnly) - Number(b.tbl.isImOnly));

  let best = null;

  for (const { tbl, idx } of ordered) {
    const headerRow = tbl.rows[0] || [];
    const headerJoined = headerRow.map((h) => h.toLowerCase());
    const matchedIndices = [];

    for (let r = 1; r < tbl.rows.length; r++) {
      const cells = tbl.rows[r];
      const firstCell = cells[0] || '';
      if (textMatchesStrength(firstCell, strengthSpec)) {
        matchedIndices.push(r);
      }
    }
    tbl.matchedRowIndices = matchedIndices;

    if (matchedIndices.length && !best) {
      // If both "(IV)" and "(IM)" rows match (e.g. Cefepime 1 g (IV) vs 1 g (IM)), pick the IV row!
      const chosenRowIdx =
        matchedIndices.find((ri) => /\bIV\b|intravenous/i.test(tbl.rows[ri][0] || '')) ??
        matchedIndices.find((ri) => !/\bIM\b|intramuscular/i.test(tbl.rows[ri][0] || '')) ??
        matchedIndices[0];

      const row = tbl.rows[chosenRowIdx];
      // Map columns cleanly using header names when aligned
      let diluentVol = null;
      let resultingConc = null;
      let resultingVol = null;

      for (let c = 1; c < row.length; c++) {
        const hdr = headerJoined[c] || '';
        const val = row[c];
        if (!diluentVol && /diluent|added|add/i.test(hdr)) {
          diluentVol = /^\d+(?:\.\d+)?$/.test(val) ? `${val} mL` : val;
        } else if (!resultingConc && /conc|mg\/mL/i.test(hdr)) {
          resultingConc = /^\d+(?:\.\d+)?$/.test(val) ? `${val} mg/mL` : val;
        } else if (!resultingVol && /available|withdrawable|final.*vol|result.*vol|volume/i.test(hdr)) {
          resultingVol = /^\d+(?:\.\d+)?$/.test(val) ? `${val} mL` : val;
        }
      }

      // Fallback for simple 2-column tables (Vial Size | Amount of Diluent to be Added)
      if (!diluentVol && row.length >= 2) {
        diluentVol = /^\d+(?:\.\d+)?$/.test(row[1]) ? `${row[1]} mL` : row[1];
      }

      best = {
        matchedRowText: `${row[0]} → ${row.slice(1).join(' · ')}`,
        diluentVol,
        resultingConc,
        resultingVol,
        preferredTableIndex: idx,
      };
    }
  }

  return best || { matchedRowText: null, diluentVol: null, resultingConc: null, resultingVol: null, preferredTableIndex: -1 };
}

export function formatFdaDate(effectiveTime) {
  const s = String(effectiveTime || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s || 'Fecha no indicada en SPL';
}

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
  // Put IV reconstitution tables first, IM-only tables second
  tables.reconstitution.sort((a, b) => Number(a.isImOnly) - Number(b.isImOnly));
  return tables;
}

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

function extractNamedDiluents(text) {
  return KNOWN_DILUENTS.filter((d) => d.re.test(text)).map((d) => d.label);
}

/**
 * Selects the safest compatible primary infusion diluent explicitly supported by the SPL,
 * strictly excluding solutions warned against (e.g., no D5W if dextrose incompatible; no LR if calcium incompatible).
 */
function pickPrimaryInfusionDiluent(fullText, compatSolutions) {
  const forbidDextrose = /do not use diluents? containing dextrose|incompatible with dextrose|not compatible with dextrose/i.test(fullText);
  const preferNs = /0\.9%\s*sodium chloride|normal saline/i.test(compatSolutions.join(' ') + ' ' + fullText);
  const hasD5w = !forbidDextrose && /5%\s*dextrose/i.test(compatSolutions.join(' ') + ' ' + fullText);

  if (preferNs && hasD5w) return 'NSS 0.9% o D5W';
  if (preferNs) return 'NSS 0.9%';
  if (hasD5w) return 'D5W';
  return compatSolutions.find((s) => !/sterile water|bacteriostatic/i.test(s)) || null;
}

/**
 * Derives a transparent, auditable Piggyback recommendation strictly from the official SPL's
 * stated infusion volume OR stated allowed concentration range + exact scanned vial strength.
 *
 * SAFETY:
 * - Never invents a bag volume when the SPL lacks both volume and concentration guidance.
 * - Uses Tier 1 (OFFICIAL_MANUFACTURER) ONLY when the SPL explicitly specifies the bag volume.
 * - Uses Tier 2 (ALLOWED_CONCENTRATION_RANGE) when derived mathematically from the SPL's mg/mL limit.
 */
export function derivePiggybackFromSpl({
  fullText,
  prepSentences,
  strengthSpec,
  compatSolutions,
  isPremix = false,
}) {
  const primaryDiluent = pickPrimaryInfusionDiluent(fullText, compatSolutions);
  const doseLabel = strengthSpec ? `${strengthSpec.display} IV` : 'Según dosis prescrita IV';

  if (isPremix) {
    const premixVol = fullText.match(/\b(50|100|150|200|250|500|1000)\s*mL\b/i);
    if (premixVol) {
      return {
        piggyback: {
          doseLabel,
          nominalVolumeMl: Number(premixVol[1]),
          diluent: primaryDiluent || 'Premezclado comercial listo para usar',
          nominalConcentration: 'Premezclado según etiqueta del fabricante',
          tier: 'OFFICIAL_MANUFACTURER',
          officialLabelBasis: 'Presentación premezclada (Ready-to-Use) en bolsa comercial según SPL oficial.',
          referenceNote: 'No requiere dilución adicional salvo indicación expresa en la etiqueta oficial.',
        },
        maxConcMgPerMl: null,
        minConcMgPerMl: null,
        maxRateMgPerMin: null,
      };
    }
  }

  // Extract documented max infusion rate (mg/min) if present in SPL
  let maxRateMgPerMin = null;
  const rateMatch = fullText.match(/(?:no more than|not exceed|maximum(?:\s+rate)?(?:\s+of)?|not faster than|≤|<=)\s*(\d+(?:\.\d+)?)\s*mg\/min/i);
  if (rateMatch) {
    maxRateMgPerMin = Number(rateMatch[1]);
  }

  // Extract documented final concentration range / ceiling (mg/mL) from dilution/infusion sentences
  const dilSentences = prepSentences
    .map((s) => s.text)
    .filter((t) => /dilut|infus|final concentration|concentration/i.test(t) && !/reconstitut.*(?:250|350)\s*mg\/mL/i.test(t));

  let minConcMgPerMl = null;
  let maxConcMgPerMl = null;
  let concBasisSentence = null;

  for (const s of dilSentences) {
    // Pattern A: "between X mg/mL and Y mg/mL" or "X to Y mg/mL" or "X - Y mg/mL"
    const rangeM = s.match(/(?:between|from|concentrations?\s+(?:of)?)\s*(\d+(?:\.\d+)?)\s*(?:mg\/mL\s*)?(?:and|to|-|–)\s*(\d+(?:\.\d+)?)\s*mg\/mL/i);
    if (rangeM) {
      const a = Number(rangeM[1]);
      const b = Number(rangeM[2]);
      if (a > 0 && b > a && b <= 100) {
        minConcMgPerMl = a;
        maxConcMgPerMl = b;
        concBasisSentence = s;
        break;
      }
    }
    // Pattern B: "no more than X mg/mL", "not to exceed X mg/mL", "X mg/mL or less/lower", "≤ X mg/mL"
    const maxM =
      s.match(/(?:no more than|not(?:\s+to)?\s+exceed|no greater than|maximum(?:\s+final)?\s+concentration(?:\s+of)?|≤|<=)\s*(\d+(?:\.\d+)?)\s*mg\/mL/i) ||
      s.match(/(\d+(?:\.\d+)?)\s*mg\/mL\s+or\s+(?:less|lower)/i);
    if (maxM) {
      const cap = Number(maxM[1]);
      if (cap > 0 && cap <= 100) {
        maxConcMgPerMl = cap;
        concBasisSentence = s;
        break;
      }
    }
  }

  // Extract explicit dilution bag volume mentioned in SPL (e.g. "dilute in 50 mL to 100 mL", "at least 200 mL", "in 100 mL of 0.9% Sodium Chloride")
  let explicitVolMl = null;
  let volBasisSentence = null;
  const volCandidates = [];

  for (const s of dilSentences) {
    if (!/dilut|infus|piggyback|bag|container|solution/i.test(s)) continue;
    // Match "in 50 mL to 100 mL" / "at least 100 mL" / "in 50 mL of 0.9% Sodium Chloride"
    const m = s.match(
      /(?:diluted?\s+(?:in|with|to|into)|add(?:ed)?\s+to|transfer(?:red)?\s+(?:to|into)|at\s+least|in)\s+(\d{2,4})(?:\s*mL)?(?:\s*(?:to|-|–)\s*(\d{2,4}))?\s*mL\s*(?:of\s+(?:0\.9%|5%|sodium chloride|dextrose|compatible|suitable|infusion|sterile|lactated|diluent)|bag|container|solution)?/i
    );
    if (m) {
      const v1 = Number(m[1]);
      const v2 = m[2] ? Number(m[2]) : null;
      if (v1 >= 25 && v1 <= 1000) {
        volCandidates.push({
          v1,
          v2: v2 && v2 >= v1 && v2 <= 1000 ? v2 : null,
          sentence: s,
          matchesStrength: strengthSpec ? textMatchesStrength(s, strengthSpec) : false,
        });
      }
    }
  }

  // Prefer sentence matching the scanned vial's exact strength if available!
  volCandidates.sort((a, b) => Number(b.matchesStrength) - Number(a.matchesStrength));

  // Case 1: We have a documented maxFinalConcentration (mg/mL) AND exact scanned vial strength (mg)!
  // Compute mathematically which standard piggyback bag satisfies the SPL concentration limit!
  if (maxConcMgPerMl && strengthSpec?.mg && !strengthSpec.perMl && primaryDiluent) {
    const minReqMl = strengthSpec.mg / maxConcMgPerMl;
    // Choose smallest standard piggyback bag >= minReqMl (preferring standard 50/100/250/500 when exact edge or comfortable margin)
    let chosenBag = PIGGYBACK_SIZES_ML.find((sz) => sz >= minReqMl - 0.001) || 1000;
    // If minConcMgPerMl also exists and chosenBag is too dilute, pick largest bag keeping >= minConcMgPerMl
    if (minConcMgPerMl && strengthSpec.mg / chosenBag < minConcMgPerMl) {
      const validBags = PIGGYBACK_SIZES_ML.filter(
        (sz) => strengthSpec.mg / sz <= maxConcMgPerMl + 0.001 && strengthSpec.mg / sz >= minConcMgPerMl - 0.001
      );
      if (validBags.length) chosenBag = validBags[validBags.length - 1];
    }
    // Prefer standard adult 50 mL minibag over 25 mL whenever 50 mL also satisfies [minConc, maxConc]
    if (chosenBag === 25 && (!minConcMgPerMl || strengthSpec.mg / 50 >= minConcMgPerMl - 0.001)) {
      chosenBag = 50;
    }
    // For Vancomycin 1 g (minReqMl = 200 mL): 200 mL is exact 5 mg/mL edge; standard clinical bag 250 mL gives 4 mg/mL safely below 5 mg/mL
    if (chosenBag === 200 && Math.abs(strengthSpec.mg / 200 - maxConcMgPerMl) < 0.01 && (!minConcMgPerMl || strengthSpec.mg / 250 >= minConcMgPerMl)) {
      chosenBag = 250;
    }

    const nomConc = Number((strengthSpec.mg / chosenBag).toFixed(2));
    return {
      piggyback: {
        doseLabel,
        nominalVolumeMl: chosenBag,
        diluent: primaryDiluent,
        nominalConcentration: `${nomConc} mg/mL (en bolsa nominal de ${chosenBag} mL)`,
        tier: 'ALLOWED_CONCENTRATION_RANGE',
        officialLabelBasis: concBasisSentence.slice(0, 220),
        referenceNote: `Bolsa estándar de ${chosenBag} mL calculada dentro del límite de concentración del SPL oficial (${minConcMgPerMl ? `${minConcMgPerMl}–` : '≤ '}${maxConcMgPerMl} mg/mL) para este vial de ${strengthSpec.display}. Confirma volumen final real y protocolo interno.`,
      },
      maxConcMgPerMl,
      minConcMgPerMl,
      maxRateMgPerMin,
    };
  }

  // Case 2: SPL explicitly names a dilution bag volume (e.g. 50 mL to 100 mL) + compatible diluent!
  if (volCandidates.length && primaryDiluent) {
    const pick = volCandidates[0];
    // Snap to closest standard piggyback size >= pick.v1
    explicitVolMl = PIGGYBACK_SIZES_ML.find((sz) => sz >= pick.v1) || pick.v1;
    volBasisSentence = pick.sentence;
    const nomConcStr =
      strengthSpec?.mg && !strengthSpec.perMl
        ? `${Number((strengthSpec.mg / explicitVolMl).toFixed(2))} mg/mL (en ${explicitVolMl} mL nominales)`
        : `Según dosis en ${explicitVolMl} mL nominales`;

    return {
      piggyback: {
        doseLabel,
        nominalVolumeMl: explicitVolMl,
        diluent: primaryDiluent,
        nominalConcentration: nomConcStr,
        tier: 'OFFICIAL_MANUFACTURER',
        officialLabelBasis: volBasisSentence.slice(0, 220),
        referenceNote: pick.v2
          ? `La etiqueta SPL indica un rango de ${pick.v1} mL a ${pick.v2} mL en ${primaryDiluent}. Confirma protocolo interno y volumen final real.`
          : `Volumen extraído directamente del SPL oficial del fabricante en ${primaryDiluent}. Confirma protocolo interno y volumen final real.`,
      },
      maxConcMgPerMl,
      minConcMgPerMl,
      maxRateMgPerMin,
    };
  }

  return { piggyback: null, maxConcMgPerMl, minConcMgPerMl, maxRateMgPerMin };
}

/**
 * Builds a unified monograph object from an official openFDA Drug Label record.
 * When `context.ndcDetail` or `context.rxnavMeta` provides the exact scanned NDC's vial strength,
 * specializes the card & filters/highlights the exact matching row in official SPL tables!
 */
export function buildMonographFromOpenFdaLabel(record, context = {}) {
  const of = record.openfda || {};
  const ndcDetail = context.ndcDetail || null;
  const rxnavMeta = context.rxnavMeta || null;

  const genericName = (of.generic_name || [ndcDetail?.genericName || rxnavMeta?.conceptName || 'Medicamento sin nombre genérico'])[0];
  const brandName = (of.brand_name || [ndcDetail?.brandName || genericName])[0];
  const manufacturer = (of.manufacturer_name || [ndcDetail?.labelerName || rxnavMeta?.labeler || 'Fabricante no indicado en openFDA'])[0];
  const packageNdcs = of.package_ndc || (context.matchedNdc ? [context.matchedNdc] : []);
  const productNdc = (of.product_ndc || [])[0] || ndcDetail?.productNdc || rxnavMeta?.ndc9 || null;
  const route = (of.route || ndcDetail?.route || ['Vía no indicada']).join(', ');
  const setId = record.set_id || of.spl_set_id?.[0] || rxnavMeta?.splSetIdItem || null;
  const revisionDate = formatFdaDate(record.effective_time);
  const dailyMedUrl = setId
    ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`
    : `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(context.matchedNdc || genericName)}`;

  // Determine exact scanned vial strength from FDA NDC Directory or RxNorm!
  const rawSpecificStrength = ndcDetail?.strengthText || rxnavMeta?.conceptName || null;
  const strengthSpec = parseStrengthSpec(rawSpecificStrength);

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

  // Prefer exact package description for vial type detection (e.g. "SINGLE-USE" vs "MULTIPLE-DOSE")!
  const specificPkgDesc = ndcDetail?.packagingDescription || rxnavMeta?.packaging?.join(' · ') || '';
  const vialInfo = specificPkgDesc ? detectVialType(specificPkgDesc) : detectVialType(fullText);
  const finalVialInfo = vialInfo.code === 'UNKNOWN' ? detectVialType(fullText) : vialInfo;
  const preservative = detectPreservatives(fullText);

  const pickHits = (regex, limit = 4, scope = allSentences) => {
    const hits = scope
      .filter((s) => regex.test(s.text))
      .map((s) => s.text)
      .filter((v, idx, arr) => arr.indexOf(v) === idx);
    // If we know the exact scanned vial strength, bubble matching sentences to the very top!
    if (strengthSpec) {
      hits.sort((a, b) => Number(textMatchesStrength(b, strengthSpec)) - Number(textMatchesStrength(a, strengthSpec)));
    }
    return hits.slice(0, limit);
  };

  const prepScope = allSentences.filter((s) =>
    ['dosage_and_administration', 'preparation_and_administration', 'instructions_for_use', 'dosage_forms_and_strengths', 'how_supplied', 'storage_and_handling'].includes(s.field)
  );

  // Match exact strength row inside SPL reconstitution tables!
  const matchedReconRow = extractMatchedStrengthFromReconTables(splTables.reconstitution, strengthSpec);

  const reconHits = pickHits(SECTION_PATTERNS.reconstitution, 6, prepScope);
  const reconTextBlock = reconHits.join(' ') + '\n' + splTables.reconstitution.map((t) => t.plainText).join('\n');
  const isReadyLiquid =
    !splTables.reconstitution.length &&
    !/reconstitut|powder|lyophilized|cake/i.test((ndcDetail?.dosageForm || '') + ' ' + (record.dosage_forms_and_strengths?.[0] || '') + ' ' + specificPkgDesc) &&
    /solution|premix|ready[- ]to[- ]use/i.test((ndcDetail?.dosageForm || '') + ' ' + (record.dosage_forms_and_strengths?.[0] || ''));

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

  // Derive Piggyback recommendation & safety limits verbatim from official SPL text!
  const derivedPb = derivePiggybackFromSpl({
    fullText,
    prepSentences: prepScope,
    strengthSpec,
    compatSolutions: compatSolutionsFound,
    isPremix: finalVialInfo.code === 'PREMIX',
  });

  // Build calculator preset automatically if exact vial strength & matched table/SPL numbers were extracted!
  let calcPreset = null;
  if (strengthSpec && !strengthSpec.perMl && strengthSpec.mg) {
    const dilNum = matchedReconRow.diluentVol ? parseFloat(matchedReconRow.diluentVol) : null;
    const concNum = matchedReconRow.resultingConc ? parseFloat(matchedReconRow.resultingConc) : null;
    const plannedBag = derivedPb.piggyback?.nominalVolumeMl || 100;
    const minInfByRate = derivedPb.maxRateMgPerMin ? Math.ceil(strengthSpec.mg / derivedPb.maxRateMgPerMin) : null;
    calcPreset = {
      doseValue: strengthSpec.mg,
      doseUnit: 'mg',
      vialStrengthValue: strengthSpec.mg,
      vialStrengthUnit: 'mg',
      reconstitutedConcValue: Number.isFinite(concNum) ? concNum : '',
      reconstitutedConcUnit: 'mg',
      reconDiluentPerVialMl: Number.isFinite(dilNum) ? dilNum : 0,
      nominalBagVolumeMl: plannedBag,
      infusionTimeMinutes: minInfByRate ? Math.max(60, minInfByRate) : 30,
      maxRateMgPerMin: derivedPb.maxRateMgPerMin || null,
      maxFinalConcMgPerMl: derivedPb.maxConcMgPerMl || null,
      minFinalConcMgPerMl: derivedPb.minConcMgPerMl || null,
      vialType: finalVialInfo.code === 'UNKNOWN' ? 'SDV' : finalVialInfo.code,
      reconstitutionDiluent: reconDiluentsFound[0] || '',
      dilutionSolution: derivedPb.piggyback?.diluent || 'NSS 0.9%',
    };
  }

  return {
    id: `fda_${setId || record.id || Date.now()}_${context.matchedNdc || 'any'}`,
    genericName,
    brandName,
    category: strengthSpec ? `Vial Identificado: ${strengthSpec.display}` : 'Consulta en vivo FDA SPL',
    manufacturer,
    isRepackager: isLikelyRepackager(manufacturer),
    productNdc,
    packageNdcs,
    matchedNdc: context.matchedNdc || packageNdcs[0] || null,
    exactVialStrength: strengthSpec ? strengthSpec.display : null,
    exactStrengthSpec: strengthSpec,
    presentation:
      specificPkgDesc ||
      (decodeHtmlEntities(record.dosage_forms_and_strengths?.[0] || '').slice(0, 240) || 'Confirmar presentación exacta en el vial'),
    strength: strengthSpec
      ? `${strengthSpec.display} / vial (confirmado por NDC ${context.matchedNdc || productNdc})`
      : decodeHtmlEntities(record.dosage_forms_and_strengths?.[0] || '').slice(0, 240) || 'Confirmar potencia impresa en el vial',
    concentration:
      matchedReconRow.resultingConc ||
      reconConcHits[0] ||
      'Confirmar concentración exacta en la etiqueta oficial SPL',
    dosageForm: ndcDetail?.dosageForm || (of.dosage_form || ['Consultar SPL'])[0],
    route,
    vialType: finalVialInfo.code,
    vialTypeLabel: finalVialInfo.label,
    preservative,
    source: {
      name: strengthSpec
        ? 'FDA NDC Directory / RxNav + Official SPL (Filtrado por potencia exacta del vial)'
        : 'openFDA / DailyMed Official SPL (Extracto automático verbatim)',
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
      volumeMl: matchedReconRow.diluentVol ? parseFloat(matchedReconRow.diluentVol) || null : null,
      volumeText: isReadyLiquid
        ? 'No aplica reconstitución de polvo (confirmar etiqueta del vial)'
        : matchedReconRow.diluentVol
          ? `${matchedReconRow.diluentVol} (específico para vial de ${strengthSpec.display} según tabla oficial SPL)`
          : reconVolHits.length
            ? reconVolHits.join(' | ')
            : tableReconSummary || (reconHits.length ? reconHits.slice(0, 2).join(' | ') : null),
      resultingConcentration: matchedReconRow.resultingConc
        ? `${matchedReconRow.resultingConc} (para vial de ${strengthSpec.display})`
        : reconConcHits.length
          ? reconConcHits.join(' | ')
          : splTables.reconstitution.length
            ? 'Ver fila resaltada en la tabla oficial SPL abajo ↓'
            : null,
      resultingVolume: matchedReconRow.resultingVol
        ? `${matchedReconRow.resultingVol} (volumen disponible para vial de ${strengthSpec.display})`
        : reconResVolHits.length
          ? reconResVolHits.join(' | ')
          : splTables.reconstitution.length
            ? 'Ver fila resaltada en la tabla oficial SPL abajo ↓'
            : null,
      powderDisplacement: dispHits.length ? dispHits.join(' | ') : null,
      specialInstructions: matchedReconRow.matchedRowText
        ? `Fila exacta de tu vial (${strengthSpec.display}): ${matchedReconRow.matchedRowText}. Verifica siempre contra el vial físico.`
        : reconHits.length || splTables.reconstitution.length
          ? 'Extractos verbatim del SPL oficial del fabricante (en inglés). Confirma la potencia exacta de tu vial.'
          : null,
    },
    dilution: {
      compatibleSolutions: compatSolutionsFound.length ? compatSolutionsFound : dilHits.slice(0, 3),
      allowedFinalConcentration: dilConcHits.length ? dilConcHits.join(' | ') : null,
      recommendedVolume: dilVolHits.length ? dilVolHits.join(' | ') : dilHits[0] || null,
      alternativeVolumes: [],
      restrictions: alertHits.find((s) => /incompatib|do not mix|calcium|dextrose|precipitat/i.test(s)) || null,
      piggybackHabitual: derivedPb.piggyback,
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
      strengthSpec
        ? `Potencia específica (${strengthSpec.display}) identificada mediante el NDC exacto (${context.matchedNdc || productNdc}). Confirma la potencia impresa en el vial antes de preparar.`
        : 'Extracto automático verbatim del SPL oficial en openFDA: puede cubrir varias potencias del mismo fabricante. Confirma contra el insert completo en DailyMed antes de preparar.',
    ],
    compatibility: { diluent: {}, ysite: {}, admixture: {} },
    rawSections,
    calcPreset,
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
  const strengthSpec = parseStrengthSpec(activeStr || rxnavMeta?.conceptName);

  return {
    id: `ndcdir_${matchedNdc || dirRecord.product_ndc || Date.now()}`,
    genericName,
    brandName,
    category: strengthSpec ? `Vial Identificado: ${strengthSpec.display}` : 'Directorio Oficial NDC de la FDA',
    manufacturer,
    isRepackager: isLikelyRepackager(manufacturer),
    productNdc: dirRecord.product_ndc || rxnavMeta?.ndc9 || null,
    packageNdcs: pkgList.length ? pkgList : matchedNdc ? [matchedNdc] : [],
    matchedNdc: matchedNdc || pkgList[0] || null,
    exactVialStrength: strengthSpec ? strengthSpec.display : null,
    exactStrengthSpec: strengthSpec,
    presentation: matchedPkgObj?.description || rxnavMeta?.packaging?.join(' · ') || dirRecord.dosage_form || 'Consultar empaque',
    strength: strengthSpec ? `${strengthSpec.display} / vial` : activeStr || rxnavMeta?.conceptName || 'Confirmar en etiqueta del vial',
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
