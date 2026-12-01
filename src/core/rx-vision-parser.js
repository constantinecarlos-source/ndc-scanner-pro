/**
 * @module core/rx-vision-parser
 * Rx Vision — 100% On-Device Local Medical Order Parser & Inconsistency Auditor.
 *
 * Extracts from local OCR text:
 *  - Medication(s) (matched against verified IV library + high-dose oncology/adjuncts)
 *  - Dose & unit (mg, g, mcg, units, mEq, mL) + weight/BSA basis (mg/kg, g/m2, mg/m2)
 *  - Diluent & volume (D5W, NSS 0.9%, LR, NaHCO3 mEq/L, KCl mEq/L)
 *  - Frequency (q4h, q6h, q8h, q12h, q24h, once, continuous, BID/TID/QID)
 *  - Infusion duration & treatment duration (minutes/hours, days)
 *  - Ordered pump rate (mL/h)
 *  - Route of administration (IV, IVPB, IM, SC, PO, IT)
 *
 * Audits for human review:
 *  - Incomplete / missing critical fields
 *  - Clinical incompatibilities (e.g. Ceftriaxone + LR/calcium; Ertapenem/Daptomycin/Caspofungin + D5W)
 *  - Unsafe infusion rate / duration (e.g. Vancomycin >10 mg/min, Clindamycin >30 mg/min, Fluconazole >200 mg/h)
 *  - Final concentration exceeding SPL ceiling (e.g. Vancomycin >5 mg/mL, Acyclovir >7 mg/mL)
 *  - IV-only drug ordered IM/SC/PO
 *  - ISMP "Do Not Use" error-prone abbreviations (QD, QOD, U, trailing zeros, naked decimals)
 *  - BSA/weight dose math discrepancy (>10%) & rate × hours vs bag volume discrepancy
 *  - NIOSH 2024 Hazardous Drug (USP <800>) alerts
 *
 * PRIVACY GUARANTEE:
 * - Automatic PHI redaction helper masks patient names, DOB, MRN, SSN, phone/address lines.
 * - All processing runs strictly in-memory on device; zero external upload, zero PHI persistence.
 */

import { DRUG_LIBRARY } from '../data/drug-library.js';
import { lookupNioshStatus } from './usp-bud.js';

/**
 * Known IV medication catalog for order extraction (includes all 27+ home infusion drugs
 * plus common oncology/adjunct IV agents such as Methotrexate and Leucovorin).
 */
const KNOWN_ORDER_DRUGS = [
  { name: 'Methotrexate', aliases: ['methotrexate', 'mtx', 'metotrexato'], ivOnly: false, maxConcMgPerMl: null, maxRateMgPerMin: null, forbidD5w: false, forbidCalcium: false, highDosePf: true },
  { name: 'Leucovorin', aliases: ['leucovorin', 'leukovorin', 'folinic acid'], ivOnly: false },
  { name: 'Vancomycin', aliases: ['vancomycin', 'vancomicina', 'vancocin'], ivOnly: true, maxConcMgPerMl: 5, maxRateMgPerMin: 10, minInfMin: 60 },
  { name: 'Ceftriaxone', aliases: ['ceftriaxone', 'ceftriaxona', 'rocephin'], ivOnly: false, maxConcMgPerMl: 40, minInfMin: 30, forbidCalcium: true },
  { name: 'Cefepime', aliases: ['cefepime', 'maxipime'], ivOnly: false, maxConcMgPerMl: 40, minInfMin: 30 },
  { name: 'Cefazolin', aliases: ['cefazolin', 'cefazolina', 'ancef'], ivOnly: false, maxConcMgPerMl: 40 },
  { name: 'Ceftazidime', aliases: ['ceftazidime', 'fortaz', 'tazicef'], ivOnly: false, maxConcMgPerMl: 40 },
  { name: 'Ceftaroline', aliases: ['ceftaroline', 'teflaro'], ivOnly: true, maxConcMgPerMl: 12 },
  { name: 'Ertapenem', aliases: ['ertapenem', 'invanz'], ivOnly: false, maxConcMgPerMl: 20, minInfMin: 30, forbidD5w: true },
  { name: 'Meropenem', aliases: ['meropenem', 'merrem'], ivOnly: true, maxConcMgPerMl: 20 },
  { name: 'Piperacillin/Tazobactam', aliases: ['piperacillin/tazobactam', 'piperacillin and tazobactam', 'pip/tazo', 'pip-tazo', 'zosyn'], ivOnly: true, minInfMin: 30 },
  { name: 'Ampicillin/Sulbactam', aliases: ['ampicillin/sulbactam', 'ampicillin and sulbactam', 'unasyn'], ivOnly: false, maxConcMgPerMl: 45 },
  { name: 'Ampicillin', aliases: ['ampicillin', 'ampicilina'], ivOnly: false, maxConcMgPerMl: 30, maxRateMgPerMin: 100 },
  { name: 'Daptomycin', aliases: ['daptomycin', 'cubicin'], ivOnly: true, forbidD5w: true },
  { name: 'Doxycycline', aliases: ['doxycycline', 'doxiciclina'], ivOnly: true, maxConcMgPerMl: 1, minInfMin: 60 },
  { name: 'Aztreonam', aliases: ['aztreonam', 'azactam'], ivOnly: false, maxConcMgPerMl: 20 },
  { name: 'Gentamicin', aliases: ['gentamicin', 'gentamicina'], ivOnly: false, minInfMin: 30 },
  { name: 'Tobramycin', aliases: ['tobramycin', 'tobramicina'], ivOnly: false, minInfMin: 20 },
  { name: 'Amikacin', aliases: ['amikacin', 'amikacina'], ivOnly: false, maxConcMgPerMl: 5, minInfMin: 30 },
  { name: 'Clindamycin', aliases: ['clindamycin', 'clindamicina', 'cleocin'], ivOnly: false, maxConcMgPerMl: 18, maxRateMgPerMin: 30 },
  { name: 'Metronidazole', aliases: ['metronidazole', 'metronidazol', 'flagyl'], ivOnly: true, minInfMin: 30 },
  { name: 'Acyclovir', aliases: ['acyclovir', 'aciclovir'], ivOnly: true, maxConcMgPerMl: 7, minInfMin: 60 },
  { name: 'Fluconazole', aliases: ['fluconazole', 'fluconazol', 'diflucan'], ivOnly: false, maxRateMgPerMin: 3.333 },
  { name: 'Micafungin', aliases: ['micafungin', 'mycamine'], ivOnly: true, minInfMin: 60 },
  { name: 'Caspofungin', aliases: ['caspofungin', 'cancidas'], ivOnly: true, maxConcMgPerMl: 0.5, minInfMin: 60, forbidD5w: true },
  { name: 'Ganciclovir', aliases: ['ganciclovir', 'cytovene'], ivOnly: true, maxConcMgPerMl: 10, minInfMin: 60 },
  { name: 'Ondansetron', aliases: ['ondansetron', 'zofran'], ivOnly: false, maxSingleDoseMg: 16 },
  { name: 'Linezolid', aliases: ['linezolid', 'zyvox'], ivOnly: false },
];

/**
 * Redacts likely patient identifiers (DOB, MRN, SSN, phone, patient name labels) from raw OCR text
 * before displaying or exporting summaries. Strictly protects privacy (ZERO PHI).
 * @param {string} rawText
 * @returns {{ redactedText: string, redactedLineCount: number }}
 */
export function redactPotentialPhi(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  let redactedLineCount = 0;

  const phiLinePattern =
    /\b(?:DOB|Date of Birth|Fecha de nac|MRN|Medical Record|Patient\s*Name|Paciente|SSN|Social Security|Tel(?:ephone)?|Phone|Address|Dirección|NPI|Lic(?:ense)?)\b/i;

  const out = lines.map((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return '';
    if (phiLinePattern.test(trimmed)) {
      redactedLineCount++;
      return '[DATO DE IDENTIFICACIÓN OCULTADO POR PRIVACIDAD]';
    }
    // Redact standalone birth/record date patterns on header lines (top 4 lines)
    if (idx < 4 && /\b\d{1,2}\/\d{1,2}\/(?:19|20)\d{2}\b/.test(trimmed)) {
      redactedLineCount++;
      return '[DATO DE IDENTIFICACIÓN OCULTADO POR PRIVACIDAD]';
    }
    // Mask inline MRN or SSN patterns anywhere
    return line
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED]')
      .replace(/\bP\d{6,10}\b/g, '[REDACTED]');
  });

  return {
    redactedText: out.join('\n'),
    redactedLineCount,
  };
}

/**
 * Extracts anthropometric values (BSA m2, weight kg) strictly in-memory for mathematical dose audit.
 */
function extractAnthropometrics(text) {
  const bsaMatch = text.match(/\bBSA\s*[=:]?\s*(\d+(?:\.\d+)?)\s*m(?:\^?2|²)?/i);
  const weightMatch = text.match(/\b(?:W|Wt|Weight|Peso)\s*[=:]?\s*(\d+(?:\.\d+)?)\s*kg\b/i);
  return {
    bsaM2: bsaMatch ? Number(bsaMatch[1]) : null,
    weightKg: weightMatch ? Number(weightMatch[1]) : null,
  };
}

/**
 * Extracts medication(s) referenced in the order text (longest/most specific alias first so
 * "Ampicillin/Sulbactam" wins over "Ampicillin").
 */
function findMedications(text) {
  const low = text.toLowerCase();
  const found = [];
  const consumedSpans = [];

  for (const drug of KNOWN_ORDER_DRUGS) {
    for (const alias of drug.aliases) {
      const idx = low.indexOf(alias);
      if (idx !== -1) {
        const overlaps = consumedSpans.some(([s, e]) => idx >= s && idx < e);
        if (!overlaps) {
          found.push({ ...drug, matchedAlias: alias, index: idx });
          consumedSpans.push([idx, idx + alias.length]);
        }
        break;
      }
    }
  }

  found.sort((a, b) => a.index - b.index);
  return found;
}

/**
 * Extracts primary dose, unit, and optional BSA/weight-based dosing spec (e.g. "12 grams/m2").
 */
function extractDoseInfo(segment) {
  // Basis dose like "(12 grams/m2)" or "15 mg/m2" or "5 mg/kg"
  const bsaBasisMatch = segment.match(/(\d+(?:\.\d+)?)\s*(mg|g|gm|grams?|mcg)\s*\/\s*m(?:\^?2|²)/i);
  const wtBasisMatch = segment.match(/(\d+(?:\.\d+)?)\s*(mg|g|gm|grams?|mcg)\s*\/\s*kg/i);

  // Strip basis parentheticals before looking for the actual patient total dose!
  const withoutBasis = segment
    .replace(/\(\s*\d+(?:\.\d+)?\s*(?:mg|g|gm|grams?|mcg|mL)\s*\/\s*(?:m(?:\^?2|²)|kg)\s*\)/gi, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:mg|g|gm|grams?|mcg|mL)\s*\/\s*(?:m(?:\^?2|²)|kg)/gi, ' ');

  // Match actual ordered dose (avoiding mEq/L, mL/h, mg/mL, mg/min!)
  const doseRegex = /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(grams?|gm|g|mg|mcg|ug|units?|u)\b(?!\s*\/\s*(?:mL|L|min|h|hr|kg|m))/gi;
  let m;
  let doseValue = null;
  let doseUnit = null;

  while ((m = doseRegex.exec(withoutBasis)) !== null) {
    const val = Number(m[1].replace(/,/g, ''));
    const rawU = m[2].toLowerCase();
    // Skip naked "u" unless clearly preceded by dose number >= 100 (e.g. heparin/penicillin)
    if (rawU === 'u' && val < 10) continue;
    doseValue = val;
    doseUnit = normalizeUnit(rawU);
    break;
  }

  const doseMg =
    doseValue !== null
      ? doseUnit === 'g'
        ? Number((doseValue * 1000).toPrecision(10))
        : doseUnit === 'mg'
          ? doseValue
          : doseUnit === 'mcg'
            ? Number((doseValue / 1000).toPrecision(10))
            : null
      : null;

  return {
    doseValue,
    doseUnit,
    doseMg,
    bsaBasis: bsaBasisMatch
      ? { value: Number(bsaBasisMatch[1]), unit: normalizeUnit(bsaBasisMatch[2]) }
      : null,
    weightBasis: wtBasisMatch
      ? { value: Number(wtBasisMatch[1]), unit: normalizeUnit(wtBasisMatch[2]) }
      : null,
  };
}

function normalizeUnit(u) {
  const low = String(u || '').toLowerCase();
  if (low === 'g' || low === 'gm' || low === 'gram' || low === 'grams') return 'g';
  if (low === 'mg') return 'mg';
  if (low === 'mcg' || low === 'ug') return 'mcg';
  if (low === 'u' || low.startsWith('unit')) return 'units';
  return low;
}

/**
 * Extracts IV diluent, bag volume (mL), NaHCO3 (mEq/L), and KCl (mEq/L).
 */
function extractDiluentInfo(segment) {
  // Bag volume like "630 ml of D5W", "in 250 mL NSS 0.9%", "50 mL NS"
  const volMatch =
    segment.match(/(?:in|of|\))\s*(?:\([^)]*\)\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)\s*mL\s*(?:of\s+)?(?:D5W|NSS|NS|0\.9%|5%|LR|Lactated|Normal Saline|Sodium Chloride|Dextrose)?/i) ||
    segment.match(/\b(\d{2,4})\s*mL\s+(?:of\s+)?(?:D5W|NSS|NS|0\.9%|5%|LR|Lactated)/i);

  let diluent = null;
  if (/\bD5W\b|5%\s*dextrose/i.test(segment)) diluent = 'D5W';
  else if (/\bNSS\b|\b0\.9%\s*(?:NaCl|Sodium Chloride)\b|\bNS\b|normal saline/i.test(segment)) diluent = 'NSS 0.9%';
  else if (/\bLR\b|lactated ringer|ringer'?s/i.test(segment)) diluent = "Lactated Ringer's (LR)";
  else if (/\bSWFI\b|sterile water/i.test(segment)) diluent = 'SWFI';

  const bicarbMatch = segment.match(/(\d+(?:\.\d+)?)\s*mEq\s*\/\s*L\s*(?:of\s+)?(?:NaHCO3|sodium\s+bicarbonate|bicarb)/i)
    || segment.match(/(?:NaHCO3|sodium\s+bicarbonate|bicarb)[^\n,;]{0,20}?(\d+(?:\.\d+)?)\s*mEq\s*\/\s*L/i);

  const kclMatch = segment.match(/(\d+(?:\.\d+)?)\s*mEq\s*\/\s*L\s*(?:of\s+)?(?:KCl|potassium\s+chloride)/i);

  return {
    diluent,
    bagVolumeMl: volMatch ? Number(volMatch[1].replace(/,/g, '')) : null,
    bicarbMeqPerLiter: bicarbMatch ? Number(bicarbMatch[1]) : null,
    kclMeqPerLiter: kclMatch ? Number(kclMatch[1]) : null,
  };
}

/**
 * Extracts route of administration.
 */
function extractRoute(segment) {
  if (/\bIVPB\b|intravenous piggyback/i.test(segment)) return 'IVPB';
  if (/\bIV\b|intravenous|intravenos[oa]/i.test(segment)) return 'IV';
  if (/\bIM\b|intramuscular/i.test(segment)) return 'IM';
  if (/\b(?:SC|SQ|SubQ|subcutaneous)\b/i.test(segment)) return 'SC';
  if (/\b(?:IT|intrathecal)\b/i.test(segment)) return 'IT';
  if (/\b(?:PO|oral|by mouth)\b/i.test(segment)) return 'PO';
  return null;
}

/**
 * Extracts dosing frequency.
 */
function extractFrequency(segment) {
  const qMatch = segment.match(/\bq\s*(\d{1,2})\s*(?:h|hr|hrs|hours?|horas?)\b/i)
    || segment.match(/\bevery\s+(\d{1,2})\s*(?:h|hr|hrs|hours?)\b/i)
    || segment.match(/\bcada\s+(\d{1,2})\s*(?:h|hr|hrs|horas?)\b/i);
  if (qMatch) return `q${qMatch[1]}h (cada ${qMatch[1]} horas)`;

  if (/\bonce\s+daily\b|\bdaily\b|\buna vez al día\b|\bq24h\b/i.test(segment)) return 'q24h (diario)';
  if (/\bBID\b|twice\s+daily/i.test(segment)) return 'BID (cada 12 horas)';
  if (/\bTID\b|three\s+times\s+daily/i.test(segment)) return 'TID (cada 8 horas)';
  if (/\bQID\b|four\s+times\s+daily/i.test(segment)) return 'QID (cada 6 horas)';
  if (/\b(?:x\s*1|once|single\s+dose|dosis\s+única|stat|hour\s*0\s*[-–]\s*hour\s*\d+)\b/i.test(segment)) {
    return 'Dosis única / Infusión puntual';
  }
  if (/\bcontinuous|continua\b/i.test(segment)) return 'Infusión continua';
  if (/\bQD\b/.test(segment)) return 'QD (⚠ abreviatura peligrosa ISMP — confirmar diario)';
  if (/\bQOD\b/.test(segment)) return 'QOD (⚠ abreviatura peligrosa ISMP — confirmar cada 48h)';
  return null;
}

/**
 * Extracts infusion duration (minutes & hours), treatment duration (days), and ordered rate (mL/h).
 */
function extractTimingAndRate(segment) {
  let infusionMinutes = null;
  let infusionText = null;

  const overHr = segment.match(/\b(?:over|en|durante)\s+(?:approximately\s+|approx\.?\s+|at\s+least\s+)?(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h|horas?)\b/i);
  const overMin = segment.match(/\b(?:over|en|durante)\s+(?:approximately\s+|approx\.?\s+|at\s+least\s+)?(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|min|minutos?)\b/i);

  if (overHr) {
    const hrs = Number(overHr[1]);
    infusionMinutes = Math.round(hrs * 60);
    infusionText = `${hrs} hora(s) (${infusionMinutes} min)`;
  } else if (overMin) {
    infusionMinutes = Number(overMin[1]);
    infusionText = `${infusionMinutes} minuto(s)`;
  }

  const daysMatch = segment.match(/\b(?:for|x|por|durante)\s+(\d{1,3})\s*(?:days?|días?|dias?)\b/i);
  const treatmentDays = daysMatch ? Number(daysMatch[1]) : null;

  const rateMatch = segment.match(/\b(?:at|a|rate\s*:?)\s*(?:\([^)]*\)\s*)?(\d+(?:\.\d+)?)\s*mL\s*\/\s*(?:h|hr|hour)\b/i)
    || segment.match(/\b(\d+(?:\.\d+)?)\s*mL\s*\/\s*(?:h|hr|hour)\b/i);
  const orderedRateMlPerHr = rateMatch ? Number(rateMatch[1]) : null;

  return {
    infusionMinutes,
    infusionText,
    treatmentDays,
    orderedRateMlPerHr,
  };
}

/**
 * Parses raw OCR text of a medical order into structured fields and runs clinical consistency
 * and completeness audits for human verification.
 *
 * @param {string} rawOcrText
 * @returns {object}
 */
export function parseRxOrderText(rawOcrText) {
  const raw = String(rawOcrText || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: 'No hay texto para analizar. Toma una fotografía, importa una imagen o pega el texto de la orden (sin datos de paciente).',
      extracted: null,
      missingFields: [],
      inconsistencies: [],
    };
  }

  const { redactedText, redactedLineCount } = redactPotentialPhi(raw);
  const anthro = extractAnthropometrics(raw);
  const meds = findMedications(raw);
  const primaryDrug = meds[0] || null;

  // Focus extraction around the primary medication line/block when multi-line orders exist (e.g. Day 1 order with post-hydration & leucovorin below!)
  let focusSegment = raw;
  if (primaryDrug) {
    const lines = raw.split(/\r?\n/);
    const drugLineIdx = lines.findIndex((l) => l.toLowerCase().includes(primaryDrug.matchedAlias));
    if (drugLineIdx !== -1) {
      // Capture that line plus up to 2 continuation lines (stopping before another drug or "Post hydration" / "Hour 24")
      const block = [lines[drugLineIdx]];
      for (let i = drugLineIdx + 1; i < Math.min(lines.length, drugLineIdx + 4); i++) {
        const nextLine = lines[i].trim();
        if (!nextLine) break;
        if (/^(?:Hour\s+\d+|Post\s+hydration|Begin\s+|Day\s+\d+|\*\*)/i.test(nextLine)) break;
        block.push(nextLine);
      }
      focusSegment = block.join(' ');
    }
  }

  const doseInfo = extractDoseInfo(focusSegment);
  const dilInfo = extractDiluentInfo(focusSegment);
  const route = extractRoute(focusSegment) || extractRoute(raw);
  const frequency = extractFrequency(focusSegment);
  const timing = extractTimingAndRate(focusSegment);

  // Match against our curated verified offline drug library if available
  const libraryMatch = primaryDrug
    ? DRUG_LIBRARY.find((d) => d.genericName.toLowerCase().includes(primaryDrug.name.toLowerCase().split('/')[0])) || null
    : null;

  const niosh = primaryDrug ? lookupNioshStatus(primaryDrug.name) : { status: 'UNVERIFIED' };

  const extracted = {
    medication: primaryDrug ? primaryDrug.name : null,
    additionalMedications: meds.slice(1).map((m) => m.name),
    doseValue: doseInfo.doseValue,
    doseUnit: doseInfo.doseUnit,
    doseMg: doseInfo.doseMg,
    bsaBasis: doseInfo.bsaBasis,
    weightBasis: doseInfo.weightBasis,
    bsaM2: anthro.bsaM2,
    weightKg: anthro.weightKg,
    diluent: dilInfo.diluent,
    bagVolumeMl: dilInfo.bagVolumeMl,
    bicarbMeqPerLiter: dilInfo.bicarbMeqPerLiter,
    kclMeqPerLiter: dilInfo.kclMeqPerLiter,
    route,
    frequency,
    infusionMinutes: timing.infusionMinutes,
    infusionText: timing.infusionText,
    treatmentDays: timing.treatmentDays,
    orderedRateMlPerHr: timing.orderedRateMlPerHr,
    isMethotrexateBicarbOrder: Boolean(
      primaryDrug?.name === 'Methotrexate' && (dilInfo.bicarbMeqPerLiter !== null || /NaHCO3|bicarbonat/i.test(focusSegment))
    ),
    niosh,
    libraryMatchId: libraryMatch?.id || null,
  };

  // Run Completeness & Clinical Inconsistency Audits
  const { missingFields, inconsistencies } = auditParsedOrder(extracted, primaryDrug, focusSegment);

  return {
    ok: true,
    redactedText,
    redactedLineCount,
    focusSegment,
    extracted,
    missingFields,
    inconsistencies,
    verificationNotice:
      'Rx Vision procesó esta orden 100 % localmente en tu dispositivo (cero envío de fotos ni datos de paciente). Confirma CADA campo contra la orden original antes de preparar.',
  };
}

/**
 * Looks up known clinical guardrail metadata by medication name (case-insensitive).
 * @param {string|null} medName
 */
export function lookupOrderDrugMeta(medName) {
  if (!medName) return null;
  const low = String(medName).trim().toLowerCase();
  if (!low) return null;
  return (
    KNOWN_ORDER_DRUGS.find(
      (d) => d.name.toLowerCase() === low || d.aliases.some((a) => low.includes(a))
    ) || null
  );
}

/**
 * Audits extracted fields for incomplete parameters, clinical incompatibilities, rate/conc violations,
 * ISMP error-prone abbreviations, and BSA/rate math mismatches.
 */
export function auditParsedOrder(ex, drugMeta = null, segmentText = '') {
  const missingFields = [];
  const inconsistencies = [];

  const meta = drugMeta || lookupOrderDrugMeta(ex.medication);
  const unitNorm = ex.doseUnit ? normalizeUnit(ex.doseUnit) : null;
  const doseVal = ex.doseValue !== null && ex.doseValue !== '' && Number.isFinite(Number(ex.doseValue)) ? Number(ex.doseValue) : null;
  const doseMg =
    ex.doseMg != null && Number.isFinite(Number(ex.doseMg))
      ? Number(ex.doseMg)
      : doseVal !== null
        ? unitNorm === 'g'
          ? Number((doseVal * 1000).toPrecision(10))
          : unitNorm === 'mg'
            ? doseVal
            : unitNorm === 'mcg'
              ? Number((doseVal / 1000).toPrecision(10))
              : null
        : null;

  const niosh = ex.niosh && ex.niosh.status !== 'UNVERIFIED'
    ? ex.niosh
    : ex.medication
      ? lookupNioshStatus(ex.medication)
      : { status: 'UNVERIFIED' };

  const bagVol = ex.bagVolumeMl !== null && ex.bagVolumeMl !== '' && Number.isFinite(Number(ex.bagVolumeMl)) ? Number(ex.bagVolumeMl) : null;
  const infMin = ex.infusionMinutes !== null && ex.infusionMinutes !== '' && Number.isFinite(Number(ex.infusionMinutes)) ? Number(ex.infusionMinutes) : null;
  const ordRate = ex.orderedRateMlPerHr !== null && ex.orderedRateMlPerHr !== '' && Number.isFinite(Number(ex.orderedRateMlPerHr)) ? Number(ex.orderedRateMlPerHr) : null;
  const isMtxBicarb = Boolean(
    ex.isMethotrexateBicarbOrder ||
      (meta?.name === 'Methotrexate' && (ex.bicarbMeqPerLiter !== null && ex.bicarbMeqPerLiter !== '' && Number(ex.bicarbMeqPerLiter) > 0))
  );

  // 1. Incomplete / Missing Fields Check
  if (!ex.medication || !String(ex.medication).trim()) missingFields.push('Medicamento no identificado claramente en el texto OCR.');
  if (doseVal === null || !unitNorm) missingFields.push('Dosis o unidad de dosis faltante o ilegible.');
  if (!ex.route) missingFields.push('Vía de administración no especificada (confirmar IV / IVPB / IM).');
  if (!ex.frequency) missingFields.push('Frecuencia de administración no especificada.');
  if (!infMin && !ordRate && (ex.route === 'IV' || ex.route === 'IVPB')) {
    missingFields.push('Tiempo de infusión o velocidad (mL/h) no especificado.');
  }
  if (!ex.diluent && !bagVol && (ex.route === 'IV' || ex.route === 'IVPB')) {
    missingFields.push('Diluyente y volumen de bolsa no especificados en la orden.');
  }

  // 2. ISMP "Do Not Use" Abbreviations
  const ismpSource = `${segmentText || ''} ${ex.frequency || ''}`;
  if (/\bQD\b|\bQOD\b/.test(ismpSource)) {
    inconsistencies.push({
      severity: 'warning',
      code: 'ISMP_ABBREV',
      message: 'Abreviatura propensa a error (ISMP): "QD" o "QOD" detectada. Confirmar frecuencia exacta ("diario" vs "cada 48 horas").',
    });
  }
  if (/(?:^|\s)\.\d+\s*(?:mg|g|mL)/i.test(segmentText)) {
    inconsistencies.push({
      severity: 'warning',
      code: 'ISMP_NAKED_DECIMAL',
      message: 'Decimal sin cero inicial detectado (ej. ".5 mg"). Confirmar magnitud exacta para evitar error de factor 10.',
    });
  }
  if (/\b\d+\.0\s*(?:mg|g|mL)/i.test(segmentText)) {
    inconsistencies.push({
      severity: 'warning',
      code: 'ISMP_TRAILING_ZERO',
      message: 'Cero terminal tras punto decimal detectado (ej. "1.0 g"). Confirmar que no sea un error de factor 10.',
    });
  }

  // 3. NIOSH USP <800> Hazardous Drug Check
  if (niosh?.status === 'HAZARDOUS') {
    inconsistencies.push({
      severity: 'danger',
      code: 'NIOSH_HAZARDOUS',
      message: `☣ MEDICAMENTO PELIGROSO NIOSH 2024 (${niosh.table}): ${ex.medication} exige preparación bajo USP <800> (C-PEC presión negativa, doble guante ASTM D6978, bata HD y CSTD).`,
    });
  }

  // 4. High-Dose Methotrexate PF Check
  if (meta?.highDosePf && doseMg && doseMg >= 500) {
    inconsistencies.push({
      severity: 'danger',
      code: 'HD_MTX_PF_REQUIRED',
      message: `Alta dosis de Methotrexate (${doseMg} mg): exige EXCLUSIVAMENTE Methotrexate LIBRE DE PRESERVATIVOS (Preservative-Free).`,
    });
  }

  // 5. Route Validation (IV-only drug ordered IM/SC/PO!)
  if (meta?.ivOnly && ex.route && !['IV', 'IVPB'].includes(ex.route)) {
    inconsistencies.push({
      severity: 'danger',
      code: 'ROUTE_MISMATCH',
      message: `INCONSISTENCIA DE VÍA: ${ex.medication} es de administración exclusivamente IV, pero la orden indica "${ex.route}". Verificar con prescriptor/farmacéutico.`,
    });
  }

  // 6. Diluent Incompatibility Checks
  if (meta?.forbidCalcium && ex.diluent && /ringer|LR/i.test(ex.diluent)) {
    inconsistencies.push({
      severity: 'danger',
      code: 'CALCIUM_INCOMPAT',
      message: `INCOMPATIBILIDAD CRÍTICA: ${ex.medication} es incompatible con soluciones con calcio (${ex.diluent}) por precipitación.`,
    });
  }
  if (meta?.forbidD5w && ex.diluent && /D5W|dextros/i.test(ex.diluent)) {
    inconsistencies.push({
      severity: 'danger',
      code: 'DEXTROSE_INCOMPAT',
      message: `INCOMPATIBILIDAD CRÍTICA: ${ex.medication} es incompatible con diluyentes que contienen dextrosa (${ex.diluent}). Usar NSS 0.9%.`,
    });
  }

  // 7. Max Final Concentration Check
  if (meta?.maxConcMgPerMl && doseMg && bagVol > 0) {
    const conc = Number((doseMg / bagVol).toFixed(2));
    if (conc > meta.maxConcMgPerMl) {
      inconsistencies.push({
        severity: 'danger',
        code: 'CONC_EXCEEDED',
        message: `CONCENTRACIÓN EXCEDE LÍMITE SPL: ${doseMg} mg en ${bagVol} mL = ${conc} mg/mL (máximo recomendado: ${meta.maxConcMgPerMl} mg/mL). Verificar volumen de dilución.`,
      });
    }
  }

  // 8. Max Infusion Rate & Minimum Infusion Time Check
  if (meta?.maxRateMgPerMin && doseMg && infMin) {
    const reqMin = Math.ceil(doseMg / meta.maxRateMgPerMin);
    if (infMin < reqMin) {
      inconsistencies.push({
        severity: 'danger',
        code: 'MAX_RATE_EXCEEDED',
        message: `VELOCIDAD EXCEDE LÍMITE SEGURO: ${ex.medication} ${doseMg} mg a máx. ${meta.maxRateMgPerMin} mg/min requiere ≥ ${reqMin} min, pero la orden indica ${infMin} min.`,
      });
    }
  } else if (meta?.minInfMin && infMin && infMin < meta.minInfMin) {
    inconsistencies.push({
      severity: 'danger',
      code: 'MIN_TIME_VIOLATION',
      message: `TIEMPO DE INFUSIÓN MUY CORTO: ${ex.medication} requiere al menos ${meta.minInfMin} min según etiqueta (orden indica ${infMin} min).`,
    });
  }

  // 9. Single-dose ceiling (e.g. Ondansetron IV max 16 mg)
  if (meta?.maxSingleDoseMg && doseMg && doseMg > meta.maxSingleDoseMg) {
    inconsistencies.push({
      severity: 'danger',
      code: 'MAX_SINGLE_DOSE',
      message: `DOSIS ÚNICA EXCEDE LÍMITE FDA: ${ex.medication} IV tiene un máximo de ${meta.maxSingleDoseMg} mg por dosis única (orden indica ${doseMg} mg).`,
    });
  }

  // 10. BSA / Weight Dose Math Verification (flags > 10% discrepancy!)
  if (ex.bsaBasis && ex.bsaM2 && doseMg) {
    const basisMg = ex.bsaBasis.unit === 'g' ? ex.bsaBasis.value * 1000 : ex.bsaBasis.value;
    const expectedMg = Number((basisMg * ex.bsaM2).toFixed(1));
    const pctDiff = (Math.abs(doseMg - expectedMg) / expectedMg) * 100;
    if (pctDiff > 10) {
      inconsistencies.push({
        severity: 'danger',
        code: 'BSA_DOSE_DISCREPANCY',
        message: `DISCREPANCIA DOSIS vs BSA: ${ex.bsaBasis.value} ${ex.bsaBasis.unit}/m² × ${ex.bsaM2} m² = ${expectedMg} mg, pero la dosis ordenada es ${doseMg} mg (diferencia de ${pctDiff.toFixed(1)}%). Verificar cálculo con farmacéutico/médico.`,
      });
    } else if (pctDiff > 0.5) {
      inconsistencies.push({
        severity: 'info',
        code: 'BSA_DOSE_ROUNDING',
        message: `Verificación BSA: ${ex.bsaBasis.value} ${ex.bsaBasis.unit}/m² × ${ex.bsaM2} m² = ${expectedMg} mg vs ${doseMg} mg ordenados (variación por redondeo: ${pctDiff.toFixed(1)}%).`,
      });
    }
  }

  // 11. Ordered Rate × Infusion Duration vs Bag Volume (catches MTX drug volume omission in pump rate!)
  if (ordRate && infMin && bagVol) {
    const hrs = infMin / 60;
    const deliveredAtOrderedRate = Number((ordRate * hrs).toFixed(1));
    if (isMtxBicarb && doseMg) {
      const approxMtxMl = doseMg / 25;
      const totalWithDrug = bagVol + approxMtxMl;
      if (Math.abs(deliveredAtOrderedRate - bagVol) <= 15 && approxMtxMl >= 100) {
        inconsistencies.push({
          severity: 'warning',
          code: 'RATE_EXCLUDES_DRUG_VOL',
          message: `REVISIÓN DE VELOCIDAD EN ALTA DOSIS MTX: la velocidad ordenada (${ordRate} mL/h × ${hrs} h ≈ ${deliveredAtOrderedRate} mL) corresponde solo al volumen de D5W (${bagVol} mL), SIN sumar ~${approxMtxMl.toFixed(0)} mL de Methotrexate (25 mg/mL) ni NaHCO3 (volumen total aprox. ~${totalWithDrug.toFixed(0)} mL). Confirmar velocidad final de bomba con protocolo/farmacéutico.`,
        });
      }
    } else if (Math.abs(deliveredAtOrderedRate - bagVol) / bagVol > 0.15) {
      inconsistencies.push({
        severity: 'warning',
        code: 'RATE_VOLUME_MISMATCH',
        message: `DISCREPANCIA VELOCIDAD vs VOLUMEN: ${ordRate} mL/h durante ${hrs} h = ${deliveredAtOrderedRate} mL, distinto al volumen de bolsa de ${bagVol} mL. Confirmar volumen final real y tiempo de infusión.`,
      });
    }
  }

  return { missingFields, inconsistencies };
}

/**
 * Generates a clean, ZERO-PHI copyable summary of the audited order for pharmacy review.
 */
export function formatRxVisionAuditSummary(ex, missingFields = [], inconsistencies = []) {
  const lines = [
    'RX VISION — RESUMEN DE REVISIÓN DE ORDEN (SIN PHI)',
    `Medicamento: ${ex.medication || 'No confirmado'}`,
    `Dosis: ${ex.doseValue != null && ex.doseValue !== '' ? `${ex.doseValue} ${ex.doseUnit || ''}`.trim() : 'Faltante'}`,
    `Vía: ${ex.route || 'Faltante'}`,
    `Frecuencia: ${ex.frequency || 'Faltante'}`,
    `Duración de infusión: ${ex.infusionMinutes ? `${ex.infusionMinutes} min (${Number((ex.infusionMinutes / 60).toFixed(2))} h)` : 'Faltante'}`,
  ];
  if (ex.treatmentDays) lines.push(`Duración del tratamiento: ${ex.treatmentDays} día(s)`);
  if (ex.diluent || ex.bagVolumeMl) {
    lines.push(`Diluyente / Bolsa: ${ex.diluent || 'No especificado'}${ex.bagVolumeMl ? ` ${ex.bagVolumeMl} mL` : ''}`);
  }
  if (ex.bicarbMeqPerLiter) lines.push(`NaHCO3 ordenado: ${ex.bicarbMeqPerLiter} mEq/L`);
  if (ex.orderedRateMlPerHr) lines.push(`Velocidad ordenada: ${ex.orderedRateMlPerHr} mL/h`);

  if (missingFields.length) {
    lines.push('', 'CAMPOS INCOMPLETOS PARA VERIFICACIÓN:');
    missingFields.forEach((m) => lines.push(`- ${m}`));
  }
  if (inconsistencies.length) {
    lines.push('', 'INCONSISTENCIAS / ALERTAS CLÍNICAS:');
    inconsistencies.forEach((i) => lines.push(`- [${i.severity.toUpperCase()}] ${i.message}`));
  }
  lines.push('', 'Procesado 100% localmente en dispositivo. Confirmar contra orden original y RPh.');
  return lines.join('\n');
}

