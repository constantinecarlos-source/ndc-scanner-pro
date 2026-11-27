/**
 * @module core/cpr-generator
 * Pharmacy Dispensing & Label Instruction Generator for CPR+ and CareTend.
 *
 * Features:
 * - Bilingual output: Spanish (es) and English (en)
 * - Short format (strictly <= 5 lines for CPR+/CareTend SIG fields)
 * - Detailed format (includes exact volumes, mL/h rate, manufacturer/NDC, storage, validated BUD)
 * - Configurable pharmacy abbreviations (gm vs g, NSS 0.9% vs 0.9% NaCl, IVPB, etc.)
 * - Never inserts unverified clinical instructions; uses explicit verification placeholders when unconfirmed.
 */

export const DEFAULT_ABBREVIATIONS = {
  gram: 'gm',         // 'gm' or 'g'
  normalSaline: 'NSS 0.9%', // 'NSS 0.9%' or '0.9% NaCl' or 'NS'
  d5w: 'D5W',         // 'D5W' or '5% Dextrose'
  ivRoute: 'IV',      // 'IV' or 'IVPB'
  hours: 'hr',        // 'hr' or 'h'
  minutes: 'min',     // 'min' or 'minutos'
};

/**
 * Applies user-configured pharmacy abbreviations cleanly.
 */
function applyAbbrev(text, abbrev) {
  let out = String(text || '');
  if (abbrev.normalSaline) {
    out = out.replace(/\b(?:0\.9%\s*Sodium\s*Chloride|NSS\s*0\.9%|NS\s*0\.9%|0\.9%\s*NaCl)\b/gi, abbrev.normalSaline);
  }
  if (abbrev.d5w) {
    out = out.replace(/\b(?:5%\s*Dextrose|D5W)\b/gi, abbrev.d5w);
  }
  return out;
}

/**
 * Formats dose unit with configured gram abbreviation.
 */
function formatDoseUnit(unit, abbrev) {
  const u = String(unit || '').trim().toLowerCase();
  if (u === 'g' || u === 'gm') return abbrev.gram || 'gm';
  return unit;
}

/**
 * Generates CPR+ / CareTend pharmacy instructions.
 *
 * @param {object} params
 * @param {string} params.drugName Generic or brand name
 * @param {string} params.doseValue Dose amount (e.g. "1" or "1000")
 * @param {string} params.doseUnit Dose unit (e.g. "g", "mg")
 * @param {string} [params.diluent] Verified compatible diluent (e.g. "NSS 0.9%")
 * @param {number|string} [params.nominalBagMl] Nominal piggyback bag volume (mL)
 * @param {number|string} [params.actualFinalVolumeMl] Real final volume (mL)
 * @param {number|string} [params.infusionMinutes] Validated infusion duration (minutes)
 * @param {number|string} [params.rateMlPerHr] Calculated infusion rate (mL/h)
 * @param {string} [params.frequency] Optional frequency (e.g. "q12h", "q24h")
 * @param {string} [params.bud] Validated BUD text (never fabricated!)
 * @param {string} [params.storage] Verified storage text
 * @param {string} [params.manufacturer] Manufacturer name
 * @param {string} [params.ndc] Confirmed NDC
 * @param {string} [params.filterNote] Verified filter requirement, if any
 * @param {'es'|'en'} [params.lang='es'] Output language
 * @param {'short'|'detailed'} [params.format='short'] Format mode
 * @param {object} [params.abbreviations] Custom abbreviations
 * @returns {{ text: string, lineCount: number, lang: string, format: string }}
 */
export function generateCprInstructions(params) {
  const lang = params.lang === 'en' ? 'en' : 'es';
  const format = params.format === 'detailed' ? 'detailed' : 'short';
  const abbrev = { ...DEFAULT_ABBREVIATIONS, ...(params.abbreviations || {}) };

  const drugUpper = String(params.drugName || 'MEDICAMENTO').trim().toUpperCase();
  const unitFmt = formatDoseUnit(params.doseUnit || 'mg', abbrev);
  const doseStr = params.doseValue ? `${params.doseValue} ${unitFmt}` : '[CONFIRMAR DOSIS]';
  const route = abbrev.ivRoute || 'IV';
  const diluent = params.diluent ? applyAbbrev(params.diluent, abbrev) : null;
  const volNominal = Number(params.nominalBagMl) > 0 ? Number(params.nominalBagMl) : null;
  const volActual = Number(params.actualFinalVolumeMl) > 0 ? Number(params.actualFinalVolumeMl) : null;
  const mins = Number(params.infusionMinutes) > 0 ? Number(params.infusionMinutes) : null;
  const rate = Number(params.rateMlPerHr) > 0 ? Number(params.rateMlPerHr) : null;
  const freq = params.frequency ? String(params.frequency).trim() : '';

  const budText =
    params.bud && String(params.bud).trim()
      ? String(params.bud).trim()
      : lang === 'en'
        ? 'Per USP <797> prep & validated protocol'
        : 'Según preparación USP <797> y protocolo validado';

  const storageText =
    params.storage && String(params.storage).trim()
      ? String(params.storage).trim()
      : lang === 'en'
        ? 'Store per documented stability'
        : 'Mantener según estabilidad documentada';

  if (format === 'short') {
    // Strictly <= 5 lines for CPR+ / CareTend SIG box
    const lines = [];
    lines.push(`${drugUpper} ${doseStr} ${route}${freq ? ' ' + freq.toUpperCase() : ''}`.trim());

    if (lang === 'en') {
      const bagPart = volNominal && diluent
        ? `in ${volNominal} mL ${diluent}${volActual && volActual !== volNominal ? ` (final vol ${volActual} mL)` : ''}`
        : 'in verified compatible diluent';
      lines.push(`Administer ${doseStr} ${bagPart}.`);

      if (mins && rate) {
        lines.push(`Infuse over ${mins} ${abbrev.minutes} (${rate} mL/${abbrev.hours}) per validated order.`);
      } else if (mins) {
        lines.push(`Infuse over ${mins} ${abbrev.minutes} per validated order & max rate.`);
      } else {
        lines.push('Infuse per validated duration, max rate & physician order.');
      }

      lines.push(`BUD: ${budText}.`);
      lines.push(`${storageText}.`);
    } else {
      const bagPart = volNominal && diluent
        ? `en ${volNominal} mL ${diluent}${volActual && volActual !== volNominal ? ` (vol. final ${volActual} mL)` : ''}`
        : 'en diluyente compatible verificado';
      lines.push(`Administrar ${doseStr} ${bagPart}.`);

      if (mins && rate) {
        lines.push(`Infundir en ${mins} ${abbrev.minutes} (${rate} mL/${abbrev.hours}) según orden validada.`);
      } else if (mins) {
        lines.push(`Infundir en ${mins} ${abbrev.minutes} según velocidad máxima y orden médica.`);
      } else {
        lines.push('Infundir según tiempo y velocidad validados.');
      }

      lines.push(`BUD: ${budText}.`);
      lines.push(`${storageText}.`);
    }

    const finalLines = lines.slice(0, 5);
    return {
      text: finalLines.join('\n'),
      lineCount: finalLines.length,
      lang,
      format,
    };
  }

  // Detailed format
  const lines = [];
  if (lang === 'en') {
    lines.push(`${drugUpper} ${doseStr} ${route}${freq ? ' ' + freq.toUpperCase() : ''}`);
    if (params.manufacturer || params.ndc) {
      lines.push(`Product: ${params.manufacturer || 'Verify mfr'}${params.ndc ? ` | NDC: ${params.ndc}` : ''}`);
    }
    lines.push(
      `Preparation: ${doseStr} in ${volNominal ? `${volNominal} mL` : '[Verify vol]'} ${diluent || '[Verify diluent]'}.`
    );
    if (volActual) {
      lines.push(`Final Actual Volume: ${volActual} mL (includes drug volume/overfill if applicable).`);
    }
    lines.push(
      mins
        ? `Administration: Infuse IV over ${mins} ${abbrev.minutes}${rate ? ` at ${rate} mL/${abbrev.hours}` : ''}. Verify max rate.`
        : 'Administration: Infuse per official prescribing information and validated order.'
    );
    if (params.filterNote) {
      lines.push(`Filter: ${params.filterNote}`);
    }
    lines.push(`Storage: ${storageText}`);
    lines.push(`BUD: ${budText}`);
    lines.push('Verify order, patient allergies, and pharmacist final check prior to dispensing.');
  } else {
    lines.push(`${drugUpper} ${doseStr} ${route}${freq ? ' ' + freq.toUpperCase() : ''}`);
    if (params.manufacturer || params.ndc) {
      lines.push(`Producto: ${params.manufacturer || 'Confirmar fabricante'}${params.ndc ? ` | NDC: ${params.ndc}` : ''}`);
    }
    lines.push(
      `Preparación: ${doseStr} en ${volNominal ? `${volNominal} mL` : '[Confirmar vol.]'} ${diluent || '[Confirmar diluyente]'}.`
    );
    if (volActual) {
      lines.push(`Volumen final real: ${volActual} mL (considera volumen añadido/sobrellenado aplicable).`);
    }
    lines.push(
      mins
        ? `Administración: Infundir IV en ${mins} ${abbrev.minutes}${rate ? ` a ${rate} mL/${abbrev.hours}` : ''}. Confirmar velocidad máxima.`
        : 'Administración: Infundir según etiqueta oficial y orden médica validada.'
    );
    if (params.filterNote) {
      lines.push(`Filtro: ${params.filterNote}`);
    }
    lines.push(`Almacenamiento: ${storageText}`);
    lines.push(`BUD: ${budText}`);
    lines.push('Verificar orden médica, etiqueta oficial y validación farmacéutica antes de dispensar.');
  }

  return {
    text: lines.join('\n'),
    lineCount: lines.length,
    lang,
    format,
  };
}
