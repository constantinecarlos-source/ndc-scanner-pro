/**
 * @module core/gs1-parser
 * Comprehensive GS1 & Pharmaceutical Barcode Parser.
 *
 * Supports:
 * - GS1 DataMatrix (]d2), DataMatrix ECC200 (]d1)
 * - GS1-128 (]C1), Code 128 (]C0), Code 39 (]A0)
 * - UPC-A, UPC-E (with standard expansion to UPC-A / GTIN-14), EAN-13, EAN-8
 * - GTIN-12, GTIN-13, GTIN-14 (with GS1 Mod-10 check digit validation)
 * - GS1 QR (]Q3) & GS1 Digital Link URLs (https://.../01/{gtin}/10/{lot}/21/{ser}?17={exp})
 * - FNC1 / ASCII 29 (\x1d) separators, literal <GS>/{GS}/{FNC1} tokens
 * - Parenthesized human-readable GS1 and unparenthesized raw GS1 strings
 *
 * Safety principle: Never arbitrarily strip digits or force an unverified match.
 */

export const GS_CHAR = '\x1d';

/**
 * Symbology Identifiers per ISO/IEC 15424.
 */
const SYMBOLOGY_MAP = {
  ']d2': { format: 'GS1 DataMatrix', isGS1: true },
  ']d1': { format: 'DataMatrix ECC200', isGS1: false },
  ']d3': { format: 'DataMatrix ECC200 (Reader Prog)', isGS1: false },
  ']C1': { format: 'GS1-128', isGS1: true },
  ']C0': { format: 'Code 128', isGS1: false },
  ']A0': { format: 'Code 39', isGS1: false },
  ']E0': { format: 'EAN-13 / UPC-A', isGS1: false },
  ']E4': { format: 'EAN-8', isGS1: false },
  ']Q3': { format: 'GS1 QR Code', isGS1: true },
  ']Q1': { format: 'QR Code', isGS1: false },
  ']e0': { format: 'GS1 DataBar', isGS1: true },
};

/**
 * GS1 Application Identifier definitions relevant to pharmaceutical packaging.
 * fixedLength: exact character length (null = variable length, terminated by FNC1 / GS / end).
 */
export const GS1_AI_DEFS = {
  '00': { name: 'SSCC', label: 'Código Seriado de Contenedor (SSCC)', fixedLength: 18, type: 'numeric' },
  '01': { name: 'GTIN', label: 'GTIN (Número Global de Artículo Comercial)', fixedLength: 14, type: 'numeric' },
  '02': { name: 'CONTENT_GTIN', label: 'GTIN de unidades contenidas', fixedLength: 14, type: 'numeric' },
  '10': { name: 'LOT', label: 'Número de lote', fixedLength: null, maxLength: 20, type: 'alnum' },
  '11': { name: 'PROD_DATE', label: 'Fecha de fabricación', fixedLength: 6, type: 'date' },
  '13': { name: 'PACK_DATE', label: 'Fecha de empaque', fixedLength: 6, type: 'date' },
  '15': { name: 'BEST_BEFORE', label: 'Consumir preferentemente antes de', fixedLength: 6, type: 'date' },
  '17': { name: 'EXPIRY', label: 'Fecha de expiración', fixedLength: 6, type: 'date' },
  '21': { name: 'SERIAL', label: 'Número de serie', fixedLength: null, maxLength: 20, type: 'alnum' },
  '30': { name: 'VAR_COUNT', label: 'Cantidad variable', fixedLength: null, maxLength: 8, type: 'numeric' },
  '37': { name: 'COUNT', label: 'Cantidad de unidades contenidas', fixedLength: null, maxLength: 8, type: 'numeric' },
  '240': { name: 'ADD_ID', label: 'Identificación adicional del producto', fixedLength: null, maxLength: 30, type: 'alnum' },
  '241': { name: 'CUST_PART', label: 'Número de parte del cliente', fixedLength: null, maxLength: 30, type: 'alnum' },
  '710': { name: 'NHRN_PZN', label: 'NHRN (Alemania PZN)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '711': { name: 'NHRN_CIP', label: 'NHRN (Francia CIP)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '712': { name: 'NHRN_CN', label: 'NHRN (España CN)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '713': { name: 'NHRN_DRN', label: 'NHRN (Brasil DRN)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '714': { name: 'NHRN_AIM', label: 'NHRN (Portugal AIM)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '715': { name: 'NHRN_NDC', label: 'NHRN (EE. UU. FDA NDC)', fixedLength: null, maxLength: 20, type: 'alnum' },
  '90': { name: 'INTERNAL_90', label: 'Información interna (AI 90)', fixedLength: null, maxLength: 30, type: 'alnum' },
  '91': { name: 'INTERNAL_91', label: 'Información interna (AI 91)', fixedLength: null, maxLength: 90, type: 'alnum' },
  '92': { name: 'INTERNAL_92', label: 'Información interna (AI 92)', fixedLength: null, maxLength: 90, type: 'alnum' },
};

/**
 * Computes GS1 Mod-10 check digit for a digit string WITHOUT check digit.
 * @param {string} bodyDigits
 * @returns {number}
 */
export function computeGs1CheckDigit(bodyDigits) {
  if (!/^\d+$/.test(bodyDigits)) return -1;
  let sum = 0;
  for (let i = bodyDigits.length - 1, pos = 0; i >= 0; i--, pos++) {
    const d = bodyDigits.charCodeAt(i) - 48;
    sum += d * (pos % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Validates GS1 GTIN-8, GTIN-12 (UPC-A), GTIN-13 (EAN-13), or GTIN-14 check digit.
 * @param {string} gtin
 * @returns {boolean}
 */
export function isValidGtinCheckDigit(gtin) {
  if (!/^\d{8}$|^\d{12,14}$/.test(gtin)) return false;
  const body = gtin.slice(0, -1);
  const actual = Number(gtin.slice(-1));
  return computeGs1CheckDigit(body) === actual;
}

/**
 * Expands a UPC-E code (6, 7, or 8 digits) to 12-digit UPC-A per GS1 General Specifications.
 * @param {string} upce
 * @returns {string|null} 12-digit UPC-A or null if invalid
 */
export function expandUpceToUpca(upce) {
  const clean = String(upce || '').trim();
  if (!/^\d{6,8}$/.test(clean)) return null;

  let numberSystem = '0';
  let body6 = '';
  let checkDigit = null;

  if (clean.length === 8) {
    numberSystem = clean[0];
    if (numberSystem !== '0' && numberSystem !== '1') return null;
    body6 = clean.slice(1, 7);
    checkDigit = clean[7];
  } else if (clean.length === 7) {
    numberSystem = clean[0];
    if (numberSystem !== '0' && numberSystem !== '1') return null;
    body6 = clean.slice(1, 7);
  } else {
    body6 = clean;
  }

  const [d1, d2, d3, d4, d5, d6] = body6;
  let mfr = '';
  let prod = '';

  if (d6 === '0' || d6 === '1' || d6 === '2') {
    mfr = `${d1}${d2}${d6}00`;
    prod = `00${d3}${d4}${d5}`;
  } else if (d6 === '3') {
    mfr = `${d1}${d2}${d3}00`;
    prod = `000${d4}${d5}`;
  } else if (d6 === '4') {
    mfr = `${d1}${d2}${d3}${d4}0`;
    prod = `0000${d5}`;
  } else {
    mfr = `${d1}${d2}${d3}${d4}${d5}`;
    prod = `0000${d6}`;
  }

  const base11 = `${numberSystem}${mfr}${prod}`;
  const computedCheck = String(computeGs1CheckDigit(base11));
  if (checkDigit !== null && checkDigit !== computedCheck) {
    return null;
  }
  return `${base11}${computedCheck}`;
}

/**
 * Parses a GS1 YYMMDD date string into an ISO date object.
 * Per GS1 specification:
 * - Years 00-99 follow the GS1 50-year sliding window (or 2000+YY for pharma 2000-2099).
 * - Day "00" means the last day of that month (very common on pharmaceutical vials!).
 * @param {string} yymmdd
 * @returns {{ raw: string, iso: string, year: number, month: number, day: number, isEndOfMonth: boolean, date: Date } | null}
 */
export function parseGs1Date(yymmdd) {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;

  const year = 2000 + yy;
  const maxDayInMonth = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  const isEndOfMonth = dd === 0;
  const day = isEndOfMonth ? maxDayInMonth : dd;
  if (day < 1 || day > maxDayInMonth) return null;

  const iso = `${year}-${String(mm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(Date.UTC(year, mm - 1, day, 23, 59, 59));
  return { raw: yymmdd, iso, year, month: mm, day, isEndOfMonth, date };
}

/**
 * Evaluates expiration status relative to a reference date (defaults to today).
 * @param {{ iso: string, date: Date } | null} parsedDate
 * @param {Date} [now]
 * @returns {{ status: 'EXPIRED'|'CRITICAL_SOON'|'EXPIRING_SOON'|'VALID'|'UNKNOWN', daysRemaining: number|null, labelEs: string, severity: 'danger'|'warning'|'ok'|'neutral' }}
 */
export function evaluateExpiration(parsedDate, now = new Date()) {
  if (!parsedDate || !parsedDate.date) {
    return { status: 'UNKNOWN', daysRemaining: null, labelEs: 'Sin fecha de expiración en código', severity: 'neutral' };
  }
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const expUtc = Date.UTC(parsedDate.year, parsedDate.month - 1, parsedDate.day);
  const daysRemaining = Math.floor((expUtc - todayUtc) / 86400000);

  if (daysRemaining < 0) {
    return {
      status: 'EXPIRED',
      daysRemaining,
      labelEs: `PRODUCTO EXPIRADO hace ${Math.abs(daysRemaining)} día(s)`,
      severity: 'danger',
    };
  }
  if (daysRemaining <= 30) {
    return {
      status: 'CRITICAL_SOON',
      daysRemaining,
      labelEs: `Expira muy pronto (${daysRemaining} día(s) restantes)`,
      severity: 'danger',
    };
  }
  if (daysRemaining <= 90) {
    return {
      status: 'EXPIRING_SOON',
      daysRemaining,
      labelEs: `Próximo a expirar (${daysRemaining} días restantes)`,
      severity: 'warning',
    };
  }
  return {
    status: 'VALID',
    daysRemaining,
    labelEs: `Vigente (${daysRemaining} días restantes)`,
    severity: 'ok',
  };
}

/**
 * Normalizes visible/escaped FNC1/GS markers to ASCII 29 (\x1d).
 * @param {string} raw
 * @returns {string}
 */
function normalizeFnc1Tokens(raw) {
  return raw
    .replace(/<GS>|\{GS\}|\[GS\]|<FNC1>|\{FNC1\}|~F1|\u00e8|\u241d/gi, GS_CHAR)
    .replace(/\r?\n/g, '');
}

/**
 * Attempts to parse a GS1 Digital Link URI (used in modern GS1 QR codes).
 * Example: https://id.gs1.org/01/00371288023204/10/ABC123/21/999?17=270831
 * @param {string} text
 * @returns {Record<string, string> | null}
 */
function parseGs1DigitalLink(text) {
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const url = new URL(text);
    const segments = url.pathname.split('/').filter(Boolean);
    const ais = {};
    for (let i = 0; i < segments.length - 1; i++) {
      if (GS1_AI_DEFS[segments[i]]) {
        ais[segments[i]] = decodeURIComponent(segments[i + 1]);
        i++;
      }
    }
    for (const [k, v] of url.searchParams.entries()) {
      if (GS1_AI_DEFS[k]) {
        ais[k] = v;
      }
    }
    return ais['01'] ? ais : null;
  } catch {
    return null;
  }
}

/**
 * Parses a parenthesized GS1 element string, e.g. "(01)00371288023204(17)270831(10)A123(21)9988".
 * @param {string} str
 * @returns {{ ais: Record<string, string>, warnings: string[] } | null}
 */
function parseParenthesizedGs1(str) {
  if (!/^\(\d{2,4}\)/.test(str)) return null;
  const ais = {};
  const warnings = [];
  const regex = /\((\d{2,4})\)([^\(]*)/g;
  let match;
  let consumed = 0;

  while ((match = regex.exec(str)) !== null) {
    const ai = match[1];
    const val = match[2].replace(new RegExp(GS_CHAR, 'g'), '').trim();
    consumed += match[0].length;
    const def = GS1_AI_DEFS[ai];
    if (def && def.fixedLength && val.length !== def.fixedLength) {
      warnings.push(`AI (${ai}) tiene longitud ${val.length} (esperada ${def.fixedLength}).`);
    }
    ais[ai] = val;
  }

  if (consumed === 0 || Object.keys(ais).length === 0) return null;
  return { ais, warnings };
}

/**
 * Matches the next Application Identifier at index `pos` in an unparenthesized GS1 string.
 * @param {string} str
 * @param {number} pos
 * @returns {string|null}
 */
function matchAiAt(str, pos) {
  const two = str.slice(pos, pos + 2);
  if (GS1_AI_DEFS[two]) return two;
  const three = str.slice(pos, pos + 3);
  if (GS1_AI_DEFS[three]) return three;
  return null;
}

/**
 * Parses an unparenthesized GS1 element string (from DataMatrix / GS1-128 scanners).
 * Correctly handles fixed-length fields, variable-length fields terminated by ASCII 29 (\x1d),
 * and concatenated sequences where a variable-length field is last.
 * @param {string} str
 * @returns {{ ais: Record<string, string>, warnings: string[], hadMissingGs: boolean } | null}
 */
function parseRawGs1(str) {
  // Strip any leading GS separator
  let s = str.startsWith(GS_CHAR) ? str.slice(1) : str;
  if (!s) return null;

  const firstAi = matchAiAt(s, 0);
  if (!firstAi) return null;

  // Require strong GS1 signal: either starts with known pharmaceutical AI (01, 02, 17, 10, 21, 11)
  // and has length > 14 or contains GS separator
  const ais = {};
  const warnings = [];
  let hadMissingGs = false;
  let pos = 0;

  while (pos < s.length) {
    if (s[pos] === GS_CHAR) {
      pos++;
      continue;
    }

    const ai = matchAiAt(s, pos);
    if (!ai) {
      warnings.push(`Secuencia no reconocida a partir de la posición ${pos}: "${s.slice(pos, pos + 12)}"`);
      break;
    }

    const def = GS1_AI_DEFS[ai];
    pos += ai.length;

    if (def.fixedLength !== null) {
      const value = s.slice(pos, pos + def.fixedLength);
      if (value.length < def.fixedLength) {
        warnings.push(`AI (${ai}) truncado: recibidos ${value.length} de ${def.fixedLength} caracteres.`);
        ais[ai] = value;
        pos = s.length;
      } else {
        ais[ai] = value;
        pos += def.fixedLength;
      }
    } else {
      // Variable-length field: read until next GS_CHAR or end of string
      const nextGs = s.indexOf(GS_CHAR, pos);
      if (nextGs !== -1) {
        ais[ai] = s.slice(pos, nextGs);
        pos = nextGs + 1;
      } else {
        const remaining = s.slice(pos);
        // Heuristic safety check: if a variable field (like AI 10 or 21) is missing FNC1 and
        // has a trailing fixed AI (e.g. 17YYMMDD + 10LOT or 21SERIAL) glued without GS,
        // DO NOT silently corrupt it unless unambiguously delimited; flag a warning!
        if (remaining.length > (def.maxLength || 20)) {
          hadMissingGs = true;
          warnings.push(`Posible separador FNC1 (ASCII 29) ausente tras AI (${ai}). Verifica lote/serie contra el vial.`);
        }
        ais[ai] = remaining;
        pos = s.length;
      }
    }
  }

  if (Object.keys(ais).length === 0) return null;
  return { ais, warnings, hadMissingGs };
}

/**
 * Main entry point: parses any scanned barcode or manual input string.
 *
 * @param {string} rawInput Raw string returned by BarcodeDetector, ZXing, ML Kit, or typed input
 * @param {string} [detectedSymbologyHint] Optional symbology hint from scanner engine (e.g. 'data_matrix', 'code_128', 'upc_e')
 * @returns {object} Structured parse result with GS1 fields, GTIN validation, expiry evaluation, diagnostics, and warnings.
 */
export function parseBarcode(rawInput, detectedSymbologyHint = '') {
  const original = String(rawInput ?? '');
  const warnings = [];
  const diagnostics = {
    rawLength: original.length,
    containsAscii29: original.includes(GS_CHAR),
    ascii29Count: (original.match(/\x1d/g) || []).length,
    symbologyPrefix: null,
    symbologyHint: detectedSymbologyHint || null,
    controlChars: [],
  };

  // Record non-printable control characters for diagnostics
  for (let i = 0; i < original.length; i++) {
    const code = original.charCodeAt(i);
    if (code < 32 || code === 127) {
      diagnostics.controlChars.push({ index: i, code, hex: '0x' + code.toString(16).padStart(2, '0') });
    }
  }

  const normalized = normalizeFnc1Tokens(original).trim();
  if (!normalized) {
    return {
      ok: false,
      raw: original,
      format: 'UNKNOWN',
      isGS1: false,
      ais: {},
      gtin: null,
      gtinValid: null,
      gtinIndicator: null,
      expiry: null,
      expiryStatus: evaluateExpiration(null),
      productionDate: null,
      lot: null,
      serial: null,
      nhrnNdc: null,
      rawNdcCandidate: null,
      warnings: ['Código vacío.'],
      diagnostics,
    };
  }

  // 1. Extract ISO/IEC 15424 symbology identifier if present (e.g., ]d2, ]C1, ]Q3, ]E0)
  let body = normalized;
  let format = detectedSymbologyHint || 'Desconocido';
  let isGS1 = false;

  const symMatch = body.match(/^(\][A-Za-z][0-9A-Za-z])/);
  if (symMatch) {
    const sym = symMatch[1];
    diagnostics.symbologyPrefix = sym;
    if (SYMBOLOGY_MAP[sym]) {
      format = SYMBOLOGY_MAP[sym].format;
      isGS1 = SYMBOLOGY_MAP[sym].isGS1;
    } else {
      format = `Symbology ${sym}`;
    }
    body = body.slice(3);
  }

  // 2. Check GS1 Digital Link URL (QR codes)
  const digitalLinkAis = parseGs1DigitalLink(body);
  if (digitalLinkAis) {
    return buildResult({
      original,
      format: 'GS1 Digital Link (QR)',
      isGS1: true,
      ais: digitalLinkAis,
      warnings,
      diagnostics,
    });
  }

  // 3. Check parenthesized GS1: (01)...(17)...(10)...
  const paren = parseParenthesizedGs1(body);
  if (paren) {
    return buildResult({
      original,
      format: isGS1 ? format : 'GS1 (formato legible)',
      isGS1: true,
      ais: paren.ais,
      warnings: [...warnings, ...paren.warnings],
      diagnostics,
    });
  }

  // 4. Check unparenthesized GS1 element string
  // Trigger if: explicitly marked GS1 (]d2, ]C1, ]Q3, ]e0), OR contains \x1d, OR starts with "01" followed by 14 digits + more data (or exact 16 digits)
  const looksLikeRawGs1 =
    isGS1 ||
    body.includes(GS_CHAR) ||
    /^01\d{14}(?:$|17\d{6}|10|21|11\d{6}|15\d{6}|30|37|240|71[0-5])/.test(body) ||
    /^(?:17\d{6}|11\d{6})01\d{14}/.test(body);

  if (looksLikeRawGs1) {
    const rawGs1 = parseRawGs1(body);
    if (rawGs1 && (rawGs1.ais['01'] || rawGs1.ais['02'] || rawGs1.ais['17'] || rawGs1.ais['10'] || rawGs1.ais['21'])) {
      const resolvedFormat =
        format !== 'Desconocido'
          ? format
          : detectedSymbologyHint === 'data_matrix'
            ? 'GS1 DataMatrix'
            : detectedSymbologyHint === 'code_128'
              ? 'GS1-128'
              : 'GS1 Concatenado';
      return buildResult({
        original,
        format: resolvedFormat,
        isGS1: true,
        ais: rawGs1.ais,
        warnings: [...warnings, ...rawGs1.warnings],
        diagnostics,
      });
    }
  }

  // 5. Check UPC-E (6, 7, or 8 digits when symbology is upc_e OR 8 digits starting with 0/1 that fails EAN-8 or explicit hint)
  const hintLower = String(detectedSymbologyHint || '').toLowerCase();
  if ((hintLower.includes('upc_e') || hintLower.includes('upce')) && /^\d{6,8}$/.test(body)) {
    const upca = expandUpceToUpca(body);
    if (upca) {
      const gtin14 = upca.padStart(14, '0');
      return buildResult({
        original,
        format: 'UPC-E (expandido a UPC-A / GTIN-14)',
        isGS1: false,
        ais: {},
        directGtin: gtin14,
        expandedFromUpce: upca,
        warnings,
        diagnostics,
      });
    }
    warnings.push('Código UPC-E con dígito verificador o estructura inválida.');
  }

  // 6. Check EAN-8 (8 digits)
  if (/^\d{8}$/.test(body)) {
    const validEan8 = isValidGtinCheckDigit(body);
    if (validEan8) {
      return buildResult({
        original,
        format: 'EAN-8 / GTIN-8',
        isGS1: false,
        ais: {},
        directGtin: body.padStart(14, '0'),
        explicitGtinValid: true,
        warnings: [
          ...warnings,
          'EAN-8 no contiene un NDC de 10 dígitos de la FDA. Verifica el NDC impreso en el vial.',
        ],
        diagnostics,
      });
    }
    // Maybe an unhinted UPC-E
    const upca = expandUpceToUpca(body);
    if (upca) {
      return buildResult({
        original,
        format: 'UPC-E (expandido a UPC-A / GTIN-14)',
        isGS1: false,
        ais: {},
        directGtin: upca.padStart(14, '0'),
        expandedFromUpce: upca,
        warnings,
        diagnostics,
      });
    }
  }

  // 7. Check pure GTIN-12 (UPC-A), GTIN-13 (EAN-13), GTIN-14
  if (/^\d{12,14}$/.test(body)) {
    // Special guard: 12-digit could be UPC-A OR future 12-digit NDC; validate check digit first!
    const valid = isValidGtinCheckDigit(body);
    const fmt =
      body.length === 12
        ? 'UPC-A / GTIN-12'
        : body.length === 13
          ? 'EAN-13 / GTIN-13'
          : 'GTIN-14';
    const gtin14 = body.padStart(14, '0');
    return buildResult({
      original,
      format: fmt,
      isGS1: false,
      ais: {},
      directGtin: gtin14,
      explicitGtinValid: valid,
      warnings: valid
        ? warnings
        : [...warnings, `El dígito de verificación Mod-10 de ${fmt} no coincide. No se asumirá equivalencia automática.`],
      diagnostics,
    });
  }

  // 8. Check direct NDC string (e.g. from Code 128, Code 39, OCR, or manual input)
  // Examples: "0409-7332-01", "NDC 71288-023-20", "7128802320", "00409733201", "123456-1234-12"
  const ndcClean = body.replace(/^NDC\s*:?\s*/i, '').trim();
  if (/^\d{4,6}-\d{3,4}-\d{1,2}$/.test(ndcClean) || /^\d{10,11}$/.test(ndcClean)) {
    return {
      ok: true,
      raw: original,
      format: detectedSymbologyHint ? `${detectedSymbologyHint} (NDC directo)` : 'NDC directo',
      isGS1: false,
      ais: {},
      gtin: null,
      gtinValid: null,
      gtinIndicator: null,
      expiry: null,
      expiryStatus: evaluateExpiration(null),
      productionDate: null,
      lot: null,
      serial: null,
      nhrnNdc: null,
      rawNdcCandidate: ndcClean,
      warnings,
      diagnostics,
    };
  }

  // 9. Fallback: free text / drug name / unrecognized barcode
  return {
    ok: false,
    raw: original,
    format,
    isGS1: false,
    ais: {},
    gtin: null,
    gtinValid: null,
    gtinIndicator: null,
    expiry: null,
    expiryStatus: evaluateExpiration(null),
    productionDate: null,
    lot: null,
    serial: null,
    nhrnNdc: null,
    rawNdcCandidate: null,
    warnings: [
      ...warnings,
      'No se identificó una estructura GS1, GTIN ni NDC válida en este código.',
    ],
    diagnostics,
  };
}

/**
 * Helper to assemble a normalized parse result from extracted GS1 AIs or direct GTIN.
 */
function buildResult({
  original,
  format,
  isGS1,
  ais,
  directGtin = null,
  explicitGtinValid = null,
  expandedFromUpce = null,
  warnings = [],
  diagnostics = {},
}) {
  const rawGtin = ais['01'] || ais['02'] || directGtin || null;
  const gtin = rawGtin && /^\d{14}$/.test(rawGtin) ? rawGtin : rawGtin;
  const gtinValid =
    explicitGtinValid !== null
      ? explicitGtinValid
      : gtin
        ? isValidGtinCheckDigit(gtin)
        : null;

  if (gtin && gtinValid === false) {
    warnings.push(`GTIN ${gtin} falló la verificación del dígito de control Mod-10.`);
  }

  const expiry = ais['17'] ? parseGs1Date(ais['17']) : null;
  if (ais['17'] && !expiry) {
    warnings.push(`Fecha de expiración AI (17) inválida: "${ais['17']}".`);
  }

  const productionDate = ais['11'] ? parseGs1Date(ais['11']) : null;
  if (ais['11'] && !productionDate) {
    warnings.push(`Fecha de fabricación AI (11) inválida: "${ais['11']}".`);
  }

  const expiryStatus = evaluateExpiration(expiry);

  return {
    ok: Boolean(gtinValid || ais['715'] || Object.keys(ais).length > 0),
    raw: original,
    format,
    isGS1,
    ais,
    gtin,
    gtinValid,
    gtinIndicator: gtin && /^\d{14}$/.test(gtin) ? gtin[0] : null,
    expandedFromUpce,
    expiry,
    expiryStatus,
    productionDate,
    lot: ais['10'] || null,
    serial: ais['21'] || null,
    nhrnNdc: ais['715'] || null,
    rawNdcCandidate: ais['715'] || null,
    warnings,
    diagnostics,
  };
}
