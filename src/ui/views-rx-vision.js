/**
 * @module ui/views-rx-vision
 * Rx Vision — 100% Local On-Device Medical Order Reader & Inconsistency Auditor.
 *
 * Workflow:
 *  1. Photograph a medical order, import an image, or paste de-identified order text.
 *  2. Local on-device OCR (Tesseract.js in browser memory — zero image upload).
 *  3. Automatic PHI redaction + structured extraction (medication, dose, frequency,
 *     infusion/treatment duration, route, diluent, volume, NaHCO3, ordered rate).
 *  4. Human verification form + live re-audit for missing fields & clinical inconsistencies.
 *  5. 1-tap handoff to MTX + NaHCO3 Calculator, Smart IV Calculator, or Drug Monograph.
 *  6. Instant memory wipe ("Limpiar Memoria"); ZERO PHI ever persisted to localStorage.
 */

import { h, copyToClipboard, showToast } from './components.js';
import { runLocalOrderOcr } from '../scanner/camera-scanner.js';
import {
  parseRxOrderText,
  auditParsedOrder,
  formatRxVisionAuditSummary,
} from '../core/rx-vision-parser.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';
import { PIGGYBACK_SIZES_ML } from '../core/piggyback.js';

const SYNTHETIC_SAMPLES = [
  {
    id: 'rxv-sample-mtx',
    label: 'Ejemplo: MTX + D5W + NaHCO3',
    text:
      'Methotrexate 15,000 mg (12 g/m2) IV in 630 mL of D5W with 40 mEq/L NaHCO3 over 4 hours at 157 mL/h once. BSA = 1.25 m2.',
  },
  {
    id: 'rxv-sample-vanco',
    label: 'Ejemplo: Vancomycin (con alertas)',
    text:
      'Vancomycin 1 g IVPB in 100 mL NSS 0.9% over 60 minutes q12h for 14 days.',
  },
];

export function renderRxVisionPanel(ctx) {
  const wrap = h('div', { id: 'rx-vision-panel' });

  let currentParse = null;
  let currentRawSegment = '';

  const statusEl = h(
    'p',
    { id: 'rxv-status', className: 'text-secondary', role: 'status', 'aria-live': 'polite', style: 'font-size:0.86rem;margin-bottom:10px' },
    'Toma una foto de la orden médica, importa una imagen o pega el texto (sin datos del paciente) para extraer y auditar los campos.'
  );
  const errorBox = h('div', { id: 'rxv-error', className: 'alert-box alert-danger', hidden: true });

  const photoInput = h('input', { id: 'rxv-photo-input', type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const galleryInput = h('input', { id: 'rxv-gallery-input', type: 'file', accept: 'image/*', hidden: true });

  const textInput = h('textarea', {
    id: 'rxv-text-input',
    className: 'input mono',
    rows: '4',
    style: 'min-height:100px;resize:vertical;font-size:0.85rem;line-height:1.45',
    placeholder: 'Texto de la orden (sin nombre de paciente ni DOB). Ej: Vancomycin 1 g IVPB in 250 mL NSS 0.9% over 120 min q12h for 14 days',
  });

  const resultsSlot = h('div', { id: 'rxv-results-slot' });

  function showError(msg) {
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function clearMemory() {
    currentParse = null;
    currentRawSegment = '';
    textInput.value = '';
    photoInput.value = '';
    galleryInput.value = '';
    showError('');
    resultsSlot.replaceChildren();
    statusEl.textContent = 'Memoria limpia. Ninguna imagen ni dato clínico quedó almacenado en el dispositivo.';
    showToast('Memoria de Rx Vision limpiada ✓');
  }

  function runParseAndRender(rawText, ocrMeta = null) {
    showError('');
    const parsed = parseRxOrderText(rawText);
    if (!parsed.ok) {
      showError(parsed.error);
      resultsSlot.replaceChildren();
      return;
    }
    currentParse = parsed;
    currentRawSegment = parsed.focusSegment || rawText;
    if (ocrMeta?.confidence != null) {
      statusEl.textContent = `OCR local completado (confianza aprox. ${ocrMeta.confidence}%). Revisa y confirma cada campo antes de preparar.`;
    } else {
      statusEl.textContent = 'Orden analizada 100 % localmente. Revisa las alertas y confirma cada campo.';
    }
    renderAuditWorkspace(parsed, ocrMeta);
  }

  async function handleOrderImage(file) {
    if (!file) return;
    showError('');
    resultsSlot.replaceChildren();
    statusEl.textContent = 'Iniciando lectura OCR local en tu dispositivo (cero envío externo)…';
    const res = await runLocalOrderOcr(file, (msg) => {
      statusEl.textContent = msg;
    });
    if (!res.ok) {
      showError(res.error);
      statusEl.textContent = 'No se pudo completar el OCR local. Intenta con mejor iluminación o pega el texto manualmente.';
      return;
    }
    // Redact PHI before placing OCR output in the visible textarea!
    const parsed = parseRxOrderText(res.rawText);
    if (parsed.ok) {
      textInput.value = parsed.redactedText;
      currentParse = parsed;
      currentRawSegment = parsed.focusSegment || res.rawText;
      statusEl.textContent = `OCR local completado${res.confidence != null ? ` (confianza ${res.confidence}%)` : ''}${parsed.redactedLineCount ? ` · ${parsed.redactedLineCount} línea(s) con posible PHI ocultadas automáticamente` : ''}. Confirma cada campo.`;
      renderAuditWorkspace(parsed, { confidence: res.confidence });
    } else {
      showError(parsed.error);
    }
  }

  photoInput.onchange = () => {
    const f = photoInput.files[0];
    photoInput.value = '';
    handleOrderImage(f);
  };

  galleryInput.onchange = () => {
    const f = galleryInput.files[0];
    galleryInput.value = '';
    handleOrderImage(f);
  };

  function renderAuditWorkspace(parsed, ocrMeta = null) {
    const ex = { ...parsed.extracted };
    const alertsContainer = h('div', { id: 'rxv-alerts-container' });
    const handoffContainer = h('div', { id: 'rxv-handoff-container', style: 'margin-top:12px' });

    // Editable Human Verification Form inputs
    const fMed = h('input', { id: 'rxv-f-med', className: 'input', value: ex.medication || '', placeholder: 'Ej. Vancomycin, Methotrexate' });
    const fDose = h('input', { id: 'rxv-f-dose', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: ex.doseValue != null ? String(ex.doseValue) : '' });
    const fUnit = h(
      'select',
      { id: 'rxv-f-unit', className: 'select' },
      ...['', 'mg', 'g', 'mcg', 'units', 'mL'].map((u) =>
        h('option', { value: u, selected: (ex.doseUnit || '') === u }, u || '— Seleccionar —')
      )
    );
    const fRoute = h(
      'select',
      { id: 'rxv-f-route', className: 'select' },
      ...['', 'IV', 'IVPB', 'IM', 'SC', 'IT', 'PO'].map((r) =>
        h('option', { value: r, selected: (ex.route || '') === r }, r || '— Faltante —')
      )
    );
    const fFreq = h('input', { id: 'rxv-f-freq', className: 'input', value: ex.frequency || '', placeholder: 'Ej. q12h, q24h, Dosis única' });
    const fInfMin = h('input', { id: 'rxv-f-infmin', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: ex.infusionMinutes != null ? String(ex.infusionMinutes) : '', placeholder: 'Ej. 60, 120, 240' });
    const fDays = h('input', { id: 'rxv-f-days', className: 'input', type: 'number', min: '0', step: '1', inputmode: 'numeric', value: ex.treatmentDays != null ? String(ex.treatmentDays) : '', placeholder: 'Ej. 7, 14 (opcional)' });
    const fDiluent = h(
      'select',
      { id: 'rxv-f-diluent', className: 'select' },
      ...['', 'NSS 0.9%', 'D5W', "Lactated Ringer's (LR)", 'SWFI'].map((d) =>
        h('option', { value: d, selected: (ex.diluent || '') === d }, d || '— No especificado —')
      )
    );
    const fBagVol = h('input', { id: 'rxv-f-bagvol', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: ex.bagVolumeMl != null ? String(ex.bagVolumeMl) : '', placeholder: 'Ej. 100, 250, 630' });
    const fBicarb = h('input', { id: 'rxv-f-bicarb', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: ex.bicarbMeqPerLiter != null ? String(ex.bicarbMeqPerLiter) : '', placeholder: 'Ej. 30 o 40 (opcional)' });
    const fRate = h('input', { id: 'rxv-f-rate', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: ex.orderedRateMlPerHr != null ? String(ex.orderedRateMlPerHr) : '', placeholder: 'Ej. 125 (opcional)' });

    function readEditedFields() {
      const medVal = fMed.value.trim() || null;
      const doseVal = fDose.value !== '' && Number.isFinite(Number(fDose.value)) ? Number(fDose.value) : null;
      const unitVal = fUnit.value || null;
      const bagVolVal = fBagVol.value !== '' && Number.isFinite(Number(fBagVol.value)) ? Number(fBagVol.value) : null;
      const infMinVal = fInfMin.value !== '' && Number.isFinite(Number(fInfMin.value)) ? Number(fInfMin.value) : null;
      const daysVal = fDays.value !== '' && Number.isFinite(Number(fDays.value)) ? Number(fDays.value) : null;
      const bicarbVal = fBicarb.value !== '' && Number.isFinite(Number(fBicarb.value)) ? Number(fBicarb.value) : null;
      const rateVal = fRate.value !== '' && Number.isFinite(Number(fRate.value)) ? Number(fRate.value) : null;

      return {
        ...ex,
        medication: medVal,
        doseValue: doseVal,
        doseUnit: unitVal,
        doseMg:
          doseVal !== null
            ? unitVal === 'g'
              ? Number((doseVal * 1000).toPrecision(10))
              : unitVal === 'mg'
                ? doseVal
                : unitVal === 'mcg'
                  ? Number((doseVal / 1000).toPrecision(10))
                  : null
            : null,
        route: fRoute.value || null,
        frequency: fFreq.value.trim() || null,
        infusionMinutes: infMinVal,
        treatmentDays: daysVal,
        diluent: fDiluent.value || null,
        bagVolumeMl: bagVolVal,
        bicarbMeqPerLiter: bicarbVal,
        orderedRateMlPerHr: rateVal,
        isMethotrexateBicarbOrder: Boolean(
          medVal && /methotrexate|mtx/i.test(medVal) && (bicarbVal !== null || ex.isMethotrexateBicarbOrder)
        ),
      };
    }

    function refreshAuditAndHandoff(stateObj, missingFields, inconsistencies) {
      const alertCards = [];

      // Status summary header
      if (inconsistencies.length === 0 && missingFields.length === 0) {
        alertCards.push(
          h(
            'div',
            { id: 'rxv-all-clear', className: 'alert-box alert-ok' },
            '✓ Sin inconsistencias clínicas ni campos incompletos detectados automáticamente. Confirmar siempre contra la orden médica original y RPh.'
          )
        );
      }

      if (inconsistencies.length > 0) {
        alertCards.push(
          h(
            'section',
            { id: 'rxv-inconsistencies-card', className: 'card card-compact' },
            h(
              'div',
              { className: 'row-between', style: 'margin-bottom:10px' },
              h('span', { className: 'section-label', style: 'margin:0' }, `Alertas e Inconsistencias Clínicas (${inconsistencies.length})`),
              h('span', { className: 'badge badge-danger' }, 'Revisión Humana Requerida')
            ),
            ...inconsistencies.map((item) =>
              h(
                'div',
                {
                  className: `alert-box ${
                    item.severity === 'danger'
                      ? 'alert-danger'
                      : item.severity === 'warning'
                        ? 'alert-warning'
                        : 'alert-protocol'
                  }`,
                  style: 'font-size:0.86rem;margin-bottom:8px',
                },
                item.message
              )
            )
          )
        );
      }

      if (missingFields.length > 0) {
        alertCards.push(
          h(
            'section',
            { id: 'rxv-missing-card', className: 'card card-compact' },
            h(
              'div',
              { className: 'row-between', style: 'margin-bottom:10px' },
              h('span', { className: 'section-label', style: 'margin:0' }, `Campos Incompletos (${missingFields.length})`),
              h('span', { className: 'badge badge-warning' }, 'Confirmar en Orden')
            ),
            ...missingFields.map((m) =>
              h('div', { className: 'alert-box alert-warning', style: 'font-size:0.85rem;margin-bottom:8px' }, `⚠ ${m}`)
            )
          )
        );
      }

      if (stateObj.additionalMedications?.length) {
        alertCards.push(
          h(
            'div',
            { className: 'alert-box alert-protocol', style: 'font-size:0.84rem' },
            `Otros medicamentos detectados en el mismo documento: ${stateObj.additionalMedications.join(', ')}. Revisa cada orden por separado.`
          )
        );
      }

      alertsContainer.replaceChildren(...alertCards);

      // Build 1-Tap Handoff Action Buttons
      const buttons = [];

      if (stateObj.isMethotrexateBicarbOrder || (stateObj.medication && /methotrexate|mtx/i.test(stateObj.medication))) {
        buttons.push(
          h(
            'button',
            {
              id: 'rxv-handoff-mtx',
              className: 'btn btn-primary btn-block',
              onClick: () => {
                ctx.navigate('calculator', {
                  tab: 'mtx',
                  mtxPrefill: {
                    mtxDoseValue: stateObj.doseValue,
                    mtxDoseUnit: stateObj.doseUnit === 'g' ? 'g' : 'mg',
                    d5wVolumeMl: stateObj.bagVolumeMl,
                    bicarbMeqPerLiter: stateObj.bicarbMeqPerLiter ?? 40,
                    infusionHours: stateObj.infusionMinutes ? Number((stateObj.infusionMinutes / 60).toFixed(2)) : '',
                    fromRxVision: true,
                    autoCalculate: Boolean(stateObj.doseValue && stateObj.bagVolumeMl),
                  },
                });
              },
            },
            '☣ Abrir en Calculadora MTX + NaHCO3 (Precargado)'
          )
        );
      }

      if (stateObj.medication) {
        const matchedLib =
          DRUG_LIBRARY.find((d) =>
            d.genericName.toLowerCase().includes(stateObj.medication.toLowerCase().split('/')[0])
          ) || DRUG_LIBRARY[0];

        // Snap bagVolumeMl to closest standard piggyback size if present
        let snapBag = matchedLib?.calcPreset?.nominalBagVolumeMl || 250;
        if (stateObj.bagVolumeMl && PIGGYBACK_SIZES_ML.includes(stateObj.bagVolumeMl)) {
          snapBag = stateObj.bagVolumeMl;
        }

        buttons.push(
          h(
            'button',
            {
              id: 'rxv-handoff-calc',
              className: 'btn btn-secondary btn-block',
              onClick: () => {
                ctx.openCalculatorWith(matchedLib, {
                  doseValue: stateObj.doseValue ?? matchedLib?.calcPreset?.doseValue,
                  doseUnit: stateObj.doseUnit || matchedLib?.calcPreset?.doseUnit || 'mg',
                  nominalBagVolumeMl: snapBag,
                  dilutionSolution: stateObj.diluent || matchedLib?.calcPreset?.dilutionSolution || 'NSS 0.9%',
                  infusionTimeMinutes: stateObj.infusionMinutes ?? matchedLib?.calcPreset?.infusionTimeMinutes ?? 60,
                });
              },
            },
            '🧮 Enviar a Calculadora IV General'
          )
        );

        buttons.push(
          h(
            'button',
            {
              id: 'rxv-handoff-timeline',
              className: 'btn btn-secondary btn-sm',
              onClick: () => {
                const freqText = String(stateObj.frequency || '').toLowerCase();
                let freqId = 'q12h';
                if (/q24h|diario|daily/.test(freqText)) freqId = 'q24h';
                else if (/q12h|bid/.test(freqText)) freqId = 'q12h';
                else if (/q8h|tid/.test(freqText)) freqId = 'q8h';
                else if (/q6h|qid/.test(freqText)) freqId = 'q6h';
                else if (/q4h/.test(freqText)) freqId = 'q4h';
                else if (/q48h|48h/.test(freqText)) freqId = 'q48h';
                else if (/continua|continuous/.test(freqText)) freqId = 'continuous_24h';

                ctx.navigate('compounding', {
                  tab: 'timeline',
                  timelinePrefill: {
                    drugName: stateObj.medication,
                    doseDisplay: stateObj.doseValue != null ? `${stateObj.doseValue} ${stateObj.doseUnit || ''}`.trim() : '',
                    frequencyId: freqId,
                    totalDays: stateObj.treatmentDays || 14,
                  },
                });
              },
            },
            '📅 Planificar en IV Therapy Timeline'
          )
        );

        buttons.push(
          h(
            'button',
            {
              id: 'rxv-handoff-lookup',
              className: 'btn btn-secondary btn-sm',
              onClick: () => ctx.performLookup(stateObj.medication),
            },
            `📖 Buscar Ficha Oficial (${stateObj.medication})`
          )
        );
      }

      buttons.push(
        h(
          'button',
          {
            id: 'rxv-btn-copy-summary',
            className: 'btn btn-ghost btn-sm',
            onClick: () => {
              const summary = formatRxVisionAuditSummary(stateObj, missingFields, inconsistencies);
              copyToClipboard(summary, 'Resumen auditado (sin PHI) copiado ✓');
            },
          },
          '📋 Copiar Resumen Auditado (Sin PHI)'
        )
      );

      handoffContainer.replaceChildren(
        h('span', { className: 'section-label' }, 'Continuar Flujo de Trabajo'),
        h('div', { className: 'row-flex', style: 'flex-direction:column;align-items:stretch;gap:8px' }, ...buttons)
      );
    }

    refreshAuditAndHandoff(ex, parsed.missingFields, parsed.inconsistencies);

    const reviewCard = h(
      'section',
      { id: 'rxv-review-form', className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          {},
          h('span', { className: 'section-label' }, 'Revisión Humana Obligatoria'),
          h('h2', {}, 'Datos Extraídos de la Orden')
        ),
        ocrMeta?.confidence != null
          ? h('span', { className: 'badge badge-neutral' }, `OCR ${ocrMeta.confidence}%`)
          : h('span', { className: 'badge badge-verified' }, 'Local')
      ),
      h('p', { className: 'text-muted', style: 'font-size:0.84rem;margin-bottom:12px' }, parsed.verificationNotice),
      h(
        'div',
        { className: 'grid-2' },
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-med' }, 'Medicamento *'), fMed),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-route' }, 'Vía de administración *'), fRoute),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-dose' }, 'Dosis *'), fDose),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-unit' }, 'Unidad *'), fUnit),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-freq' }, 'Frecuencia *'), fFreq),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-infmin' }, 'Duración infusión (min)'), fInfMin),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-diluent' }, 'Diluyente'), fDiluent),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-bagvol' }, 'Volumen bolsa (mL)'), fBagVol),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-days' }, 'Duración tratamiento (días)'), fDays),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-bicarb' }, 'NaHCO3 (mEq/L, opcional)'), fBicarb),
        h('div', { className: 'field' }, h('label', { for: 'rxv-f-rate' }, 'Velocidad ordenada (mL/h)'), fRate)
      ),
      h(
        'button',
        {
          id: 'rxv-btn-reaudit',
          className: 'btn btn-secondary btn-block',
          style: 'margin-top:4px',
          onClick: () => {
            const updated = readEditedFields();
            const audit = auditParsedOrder(updated, null, currentRawSegment);
            refreshAuditAndHandoff(updated, audit.missingFields, audit.inconsistencies);
            showToast('Auditoría clínica actualizada ✓');
          },
        },
        '↻ Re-auditar Cambios'
      ),
      handoffContainer
    );

    const redactedPreview = h(
      'details',
      { className: 'disclosure', style: 'margin-bottom:14px' },
      h(
        'summary',
        {},
        `Texto OCR Redactado (Sin PHI${parsed.redactedLineCount ? ` · ${parsed.redactedLineCount} línea(s) ocultadas` : ''})`
      ),
      h(
        'div',
        { className: 'disclosure-body' },
        h('pre', { className: 'instruction-box', style: 'font-size:0.8rem;white-space:pre-wrap' }, parsed.redactedText)
      )
    );

    resultsSlot.replaceChildren(alertsContainer, reviewCard, redactedPreview);
  }

  // Main Capture & Input Card
  wrap.append(
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          {},
          h('span', { className: 'section-label' }, '👁 Rx Vision · 100 % Local en Dispositivo'),
          h('h1', {}, 'Leer y Auditar Orden Médica')
        ),
        h('span', { className: 'badge badge-verified' }, 'Cero PHI')
      ),
      h(
        'div',
        { className: 'alert-box alert-ok', style: 'font-size:0.84rem;margin-bottom:12px' },
        '🔒 Privacidad protegida: el reconocimiento óptico (OCR) y la auditoría clínica corren 100 % localmente en la memoria de tu dispositivo. Las fotos NO se suben a internet ni se guardan en el historial.'
      ),
      errorBox,
      statusEl,
      h(
        'div',
        { className: 'grid-2', style: 'margin-bottom:10px' },
        h(
          'button',
          { id: 'rxv-btn-photo', className: 'btn btn-primary btn-block', onClick: () => photoInput.click() },
          '📸 Fotografiar Orden'
        ),
        h(
          'button',
          { id: 'rxv-btn-gallery', className: 'btn btn-secondary btn-block', onClick: () => galleryInput.click() },
          '🖼 Importar Imagen'
        )
      ),
      h(
        'div',
        { className: 'row-flex', style: 'margin-bottom:14px' },
        h(
          'button',
          {
            id: 'rxv-btn-clear',
            className: 'btn btn-ghost btn-sm',
            onClick: clearMemory,
          },
          '🗑 Limpiar Memoria'
        )
      ),
      photoInput,
      galleryInput,
      h(
        'div',
        { className: 'field', style: 'margin-bottom:10px' },
        h('label', { for: 'rxv-text-input' }, 'Texto de la orden (o resultado OCR editable — sin datos del paciente)'),
        textInput
      ),
      h(
        'button',
        {
          id: 'rxv-btn-analyze',
          className: 'btn btn-primary btn-block',
          style: 'margin-bottom:12px',
          onClick: () => runParseAndRender(textInput.value),
        },
        '🔍 Analizar y Auditar Orden'
      ),
      h('span', { className: 'section-label' }, 'Pruebas Rápidas (Ejemplos Sintéticos sin PHI)'),
      h(
        'div',
        { className: 'chip-group' },
        ...SYNTHETIC_SAMPLES.map((s) =>
          h(
            'button',
            {
              id: s.id,
              type: 'button',
              className: 'chip',
              style: 'font-size:0.8rem',
              onClick: () => {
                textInput.value = s.text;
                runParseAndRender(s.text);
              },
            },
            s.label
          )
        )
      )
    ),
    resultsSlot
  );

  return wrap;
}
