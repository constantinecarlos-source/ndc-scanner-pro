/**
 * @module core/ndc-normalizer
 * Pharmaceutical NDC Normalizer, GTIN-to-NDC Resolver & Ambiguity Guard.
 *
 * Handles:
 * - FDA 10-digit NDC formats: 4-4-2, 5-3-2, 5-4-1
 * - HIPAA 11-digit NDC format: 5-4-2 (preserves leading zeros strictly!)
 * - Future FDA 12-digit NDC format: 6-4-2 (proposed 21 CFR 207 rule)
 * - GTIN-14 -> FDA NDC extraction (strictly validates Mod-10 check digit & FDA '03' prefix)
 * - Packaging level identification via GTIN indicator digit (0=unit, 1-8=carton/case)
 * - Repackager / distributor detection
 * - Ambiguity protection: never silently guesses when multiple hyphenations match different products.
 */

import { isValidGtinCheckDigit } from './gs1-parser.js';

export const FDA_10_FORMATS = [
  [4, 4, 2],
  [5, 3, 2],
  [5, 4, 1],
];

/**
 * Verified GTIN-14 -> canonical FDA 10-digit NDC mappings (including carton/multi-pack GTINs
 * whose inner digits differ from single-unit NDCs or have specific package codes).
 */
export const VERIFIED_GTIN_MAP = {
  '00371288023204': { ndc10: '71288-023-20', level: 'Vial individual (SDV)', source: 'FDA SPL / DailyMed' },
  '20371288023215': { ndc10: '71288-023-21', level: 'Caja de 10 viales', source: 'FDA SPL / DailyMed' },
  '00304097332018': { ndc10: '0409-7332-01', level: 'Caja / Vial Ceftriaxone Hospira', source: 'FDA SPL / DailyMed' },
  '00304097332117': { ndc10: '0409-7332-11', level: 'Vial individual Ceftriaxone Hospira', source: 'FDA SPL / DailyMed' },
};

/**
 * Known pharmaceutical repackagers/distributors (used to warn technicians not to apply
 * another manufacturer's reconstitution/stability instructions automatically).
 */
const REPACKAGER_PATTERNS = [
  /medical purchasing solutions/i,
  /propharma distribution/i,
  /henry schein/i,
  /mckesson packaging/i,
  /cardinal health\s+\d+/i,
  /american health packaging/i,
  /major pharmaceuticals/i,
  /remedyrepack/i,
  /bryant ranch prepack/i,
  /preferred pharmaceuticals/i,
  /a-s medication solutions/i,
  /stat rx/i,
  /redpharm/i,
  /physicians total care/i,
  /direct_rx|directrx/i,
  /repack/i,
];

/**
 * Detects whether a labeler/manufacturer string represents a repackager or distributor.
 * @param {string} labelerName
 * @returns {boolean}
 */
export function isLikelyRepackager(labelerName) {
  if (!labelerName) return false;
  return REPACKAGER_PATTERNS.some((re) => re.test(labelerName));
}

/**
 * Converts a hyphenated 10-digit FDA NDC (4-4-2, 5-3-2, or 5-4-1) to 11-digit HIPAA 5-4-2.
 * Strictly preserves all leading zeros.
 * @param {string} ndc10
 * @returns {{ ndc11: string, ndc11Hyphenated: string, format10: string } | null}
 */
export function ndc10ToNdc11(ndc10) {
  const clean = String(ndc10 || '').trim();
  const parts = clean.split('-');
  if (parts.length !== 3 || !parts.every((p) => /^\d+$/.test(p))) return null;

  const [l, p, pkg] = parts;
  const shape = `${l.length}-${p.length}-${pkg.length}`;

  if (shape === '4-4-2') {
    const segs = [`0${l}`, p, pkg];
    return { ndc11: segs.join(''), ndc11Hyphenated: segs.join('-'), format10: shape };
  }
  if (shape === '5-3-2') {
    const segs = [l, `0${p}`, pkg];
    return { ndc11: segs.join(''), ndc11Hyphenated: segs.join('-'), format10: shape };
  }
  if (shape === '5-4-1') {
    const segs = [l, p, `0${pkg}`];
    return { ndc11: segs.join(''), ndc11Hyphenated: segs.join('-'), format10: shape };
  }
  if (shape === '5-4-2') {
    // Already 11-digit HIPAA format
    return { ndc11: parts.join(''), ndc11Hyphenated: clean, format10: '5-4-2 (HIPAA 11d)' };
  }
  return null;
}

/**
 * Generates valid FDA 10-digit hyphenated candidate strings from an 11-digit HIPAA NDC (5-4-2).
 * Because zero-padding in 11-digit NDCs can be ambiguous when multiple segments begin with '0',
 * returns ALL structurally valid 10-digit candidates (deduplicated) and flags if >1 candidate exists.
 * @param {string} ndc11Digits 11 digits (e.g. "00409733201")
 * @returns {{ candidates10: string[], ndc11: string, ndc11Hyphenated: string, ambiguous: boolean }}
 */
export function ndc11ToCandidates10(ndc11Digits) {
  const digits = String(ndc11Digits || '').replace(/-/g, '').trim();
  if (!/^\d{11}$/.test(digits)) {
    return { candidates10: [], ndc11: '', ndc11Hyphenated: '', ambiguous: false };
  }

  const l = digits.slice(0, 5);
  const p = digits.slice(5, 9);
  const pkg = digits.slice(9, 11);
  const candidates = new Set();

  // Only remove a leading zero from a segment that actually starts with '0'
  if (l.startsWith('0')) candidates.add(`${l.slice(1)}-${p}-${pkg}`); // 4-4-2
  if (p.startsWith('0')) candidates.add(`${l}-${p.slice(1)}-${pkg}`); // 5-3-2
  if (pkg.startsWith('0')) candidates.add(`${l}-${p}-${pkg.slice(1)}`); // 5-4-1

  const list = [...candidates];
  return {
    candidates10: list,
    ndc11: digits,
    ndc11Hyphenated: `${l}-${p}-${pkg}`,
    ambiguous: list.length > 1,
  };
}

/**
 * Normalizes any NDC input (hyphenated 10-digit, unhyphenated 10-digit, 11-digit HIPAA, or future 12-digit 6-4-2).
 * @param {string} input
 * @returns {object}
 */
export function normalizeNdc(input) {
  const raw = String(input || '').replace(/^NDC\s*:?\s*/i, '').trim();
  if (!raw) {
    return { valid: false, format: null, candidates10: [], ndc11: null, ndc12: null, ambiguous: false, error: 'NDC vacío.' };
  }

  // Check future FDA 12-digit NDC (6-4-2)
  if (/^\d{6}-\d{4}-\d{2}$/.test(raw)) {
    return {
      valid: true,
      format: '12-digit-future (6-4-2)',
      candidates10: [],
      ndc11: null,
      ndc12: raw,
      ambiguous: false,
      note: 'Formato regulatorio futuro FDA de 12 dígitos (6-4-2). Verifica compatibilidad con directorios vigentes.',
    };
  }

  // Hyphenated input
  if (raw.includes('-')) {
    const parts = raw.split('-');
    if (parts.length === 2 && parts.every((p) => /^\d+$/.test(p))) {
      // Product NDC (labeler-product without package segment: 4-4, 5-3, 5-4)
      const shape = `${parts[0].length}-${parts[1].length}`;
      if (['4-4', '5-3', '5-4'].includes(shape)) {
        return {
          valid: true,
          format: `product-ndc (${shape})`,
          isProductNdcOnly: true,
          productNdc: raw,
          candidates10: [],
          ndc11: null,
          ndc12: null,
          ambiguous: false,
          note: 'NDC de producto (sin código de empaque de 2 dígitos). Confirma la presentación exacta del vial.',
        };
      }
    }

    if (parts.length !== 3 || !parts.every((p) => /^\d+$/.test(p))) {
      return { valid: false, format: null, candidates10: [], ndc11: null, ndc12: null, ambiguous: false, error: 'Formato de guiones NDC inválido.' };
    }

    const shape = `${parts[0].length}-${parts[1].length}-${parts[2].length}`;
    if (['4-4-2', '5-3-2', '5-4-1'].includes(shape)) {
      const conv = ndc10ToNdc11(raw);
      return {
        valid: true,
        format: `10-digit (${shape})`,
        candidates10: [raw],
        productNdc: `${parts[0]}-${parts[1]}`,
        ndc11: conv.ndc11,
        ndc11Hyphenated: conv.ndc11Hyphenated,
        ndc12: null,
        ambiguous: false,
      };
    }

    if (shape === '5-4-2') {
      const res = ndc11ToCandidates10(parts.join(''));
      return {
        valid: res.candidates10.length > 0,
        format: '11-digit HIPAA (5-4-2)',
        candidates10: res.candidates10,
        ndc11: res.ndc11,
        ndc11Hyphenated: res.ndc11Hyphenated,
        ndc12: null,
        ambiguous: res.ambiguous,
        note: res.ambiguous
          ? 'Este NDC de 11 dígitos tiene múltiples posibles formatos FDA de 10 dígitos; se validará contra FDA/RxNav.'
          : null,
      };
    }

    return { valid: false, format: null, candidates10: [], ndc11: null, ndc12: null, ambiguous: false, error: `Estructura NDC (${shape}) no reconocida.` };
  }

  // Unhyphenated 10 digits: generate all 3 official FDA 10-digit formats (requires confirmation!)
  if (/^\d{10}$/.test(raw)) {
    const candidates10 = FDA_10_FORMATS.map(([l, p]) => `${raw.slice(0, l)}-${raw.slice(l, l + p)}-${raw.slice(l + p)}`);
    return {
      valid: true,
      format: '10-digit-unhyphenated',
      candidates10,
      ndc11: null,
      ndc12: null,
      ambiguous: true,
      note: 'NDC de 10 dígitos sin guiones: se evaluarán los 3 formatos FDA (4-4-2, 5-3-2, 5-4-1). Confirma el NDC impreso en el vial.',
    };
  }

  // Unhyphenated 11 digits (HIPAA 5-4-2)
  if (/^\d{11}$/.test(raw)) {
    const res = ndc11ToCandidates10(raw);
    return {
      valid: res.candidates10.length > 0,
      format: '11-digit-unhyphenated',
      candidates10: res.candidates10,
      ndc11: res.ndc11,
      ndc11Hyphenated: res.ndc11Hyphenated,
      ndc12: null,
      ambiguous: res.ambiguous,
      note: res.ambiguous
        ? 'NDC de 11 dígitos con ceros iniciales en múltiples segmentos; se resolverá con FDA/RxNav.'
        : null,
    };
  }

  // Unhyphenated 12 digits (could be future 12-digit NDC 6-4-2)
  if (/^\d{12}$/.test(raw)) {
    const formatted12 = `${raw.slice(0, 6)}-${raw.slice(6, 10)}-${raw.slice(10, 12)}`;
    return {
      valid: true,
      format: '12-digit-future-unhyphenated',
      candidates10: [],
      ndc11: null,
      ndc12: formatted12,
      ambiguous: true,
      note: 'Secuencia de 12 dígitos: podría corresponder a UPC-A o al formato regulatorio futuro NDC 12 dígitos (6-4-2).',
    };
  }

  return { valid: false, format: null, candidates10: [], ndc11: null, ndc12: null, ambiguous: false, error: 'Formato NDC no válido.' };
}

/**
 * Extracts reliable FDA NDC candidates from a validated GTIN-14.
 *
 * GS1 US Healthcare / FDA Rule:
 *   GTIN-14 = [Indicator: 1 digit (0-8)] + [GS1 US Healthcare Prefix: "03"] + [10-digit FDA NDC] + [Check Digit: 1 digit]
 *
 * Important safety rules:
 * - Never assumes non-'03' GTINs (e.g. non-US EAN, dietary supplements, medical devices, retail UPCs) contain an FDA NDC!
 * - Always verifies Mod-10 check digit first.
 * - Flags indicator digits 1-8 as grouped packaging (carton/case), NOT necessarily the individual vial NDC!
 *
 * @param {string} gtin14
 * @returns {object}
 */
export function gtinToNdcCandidates(gtin14) {
  const clean = String(gtin14 || '').trim();
  if (!/^\d{14}$/.test(clean)) {
    return { ok: false, gtin: clean, candidates10: [], error: 'GTIN debe tener exactamente 14 dígitos.' };
  }
  if (!isValidGtinCheckDigit(clean)) {
    return { ok: false, gtin: clean, candidates10: [], error: 'Dígito de verificación Mod-10 inválido en el GTIN. Escanea nuevamente.' };
  }

  const indicator = clean[0];
  const prefix = clean.slice(1, 3);

  // Check verified direct GTIN map first
  if (VERIFIED_GTIN_MAP[clean]) {
    const mapped = VERIFIED_GTIN_MAP[clean];
    const conv = ndc10ToNdc11(mapped.ndc10);
    return {
      ok: true,
      gtin: clean,
      indicator,
      isGroupedPackaging: indicator !== '0',
      packagingLevelLabel: mapped.level,
      verifiedMapping: true,
      candidates10: [mapped.ndc10],
      ndc11Candidates: conv ? [conv.ndc11] : [],
      ambiguous: false,
      note: `Correspondencia verificada (${mapped.source}): ${mapped.level}.`,
    };
  }

  // FDA Pharmaceutical NDC GTINs MUST have indicator 0-8 and prefix '03'
  if (indicator === '9') {
    return {
      ok: false,
      gtin: clean,
      indicator,
      candidates10: [],
      error: 'GTIN de medida variable (indicador 9). No contiene un NDC farmacéutico estándar.',
    };
  }

  if (prefix !== '03') {
    return {
      ok: false,
      gtin: clean,
      indicator,
      candidates10: [],
      error: `GTIN válido (${clean}), pero su prefijo GS1 ("${prefix}") no corresponde al prefijo farmacéutico FDA ("03"). GTIN/UPC no equivale automáticamente a NDC. Ingresa el NDC impreso en el vial.`,
    };
  }

  const ndc10Digits = clean.slice(3, 13); // exactly 10 digits
  const candidates10 = FDA_10_FORMATS.map(([l, p]) =>
    `${ndc10Digits.slice(0, l)}-${ndc10Digits.slice(l, l + p)}-${ndc10Digits.slice(l + p)}`
  );
  const ndc11Candidates = candidates10
    .map((c) => ndc10ToNdc11(c)?.ndc11)
    .filter(Boolean);

  return {
    ok: true,
    gtin: clean,
    indicator,
    isGroupedPackaging: indicator !== '0',
    packagingLevelLabel:
      indicator === '0'
        ? 'Unidad individual / vial (indicador GTIN 0)'
        : `Empaque agrupado / caja (indicador GTIN ${indicator})`,
    verifiedMapping: false,
    rawNdc10Digits: ndc10Digits,
    candidates10,
    ndc11Candidates,
    ambiguous: true,
    note:
      indicator !== '0'
        ? `Código de empaque agrupado (indicador ${indicator}). El NDC del empaque externo puede diferir del NDC del vial individual; confirma contra el vial.`
        : 'NDC de 10 dígitos extraído de GTIN FDA (prefijo 03). Se verificará el formato exacto contra FDA/RxNav.',
  };
}
