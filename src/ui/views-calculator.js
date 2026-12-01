/**
 * @module ui/views-calculator
 * Smart IV Preparation Calculator + Double-Check Verification Modal + CPR+/CareTend Generator.
 */

import { h, copyToClipboard, openModal, showToast } from './components.js';
import { calculateIvPreparation } from '../core/iv-calculator.js';
import { PIGGYBACK_SIZES_ML, BAG_OVERFILL_PROFILES } from '../core/piggyback.js';
import { generateCprInstructions } from '../core/cpr-generator.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';
import { getSettings, saveSettings } from '../data/storage.js';
import { renderMtxBicarbPanel } from './views-mtx-bicarb.js';

export function renderCalculatorView(ctx, init = {}) {
  const outer = h('div', {});
  let activeCalcTab = init.tab === 'mtx' ? 'mtx' : 'general';
  const bodySlot = h('div', {});

  const tabGeneral = h(
    'button',
    {
      id: 'calc-tab-general',
      className: `chip ${activeCalcTab === 'general' ? 'active' : ''}`,
      onClick: () => selectCalcTab('general'),
    },
    '🧮 Calculadora IV General'
  );
  const tabMtx = h(
    'button',
    {
      id: 'calc-tab-mtx',
      className: `chip ${activeCalcTab === 'mtx' ? 'active' : ''}`,
      onClick: () => selectCalcTab('mtx'),
    },
    '☣ Methotrexate + NaHCO3'
  );

  function selectCalcTab(tab) {
    activeCalcTab = tab;
    tabGeneral.classList.toggle('active', tab === 'general');
    tabMtx.classList.toggle('active', tab === 'mtx');
    bodySlot.replaceChildren(tab === 'mtx' ? renderMtxBicarbPanel(init.mtxPrefill || {}) : buildGeneralCalculator(ctx, init));
  }

  outer.append(
    h('div', { className: 'chip-group', style: 'margin-bottom:14px' }, tabGeneral, tabMtx),
    bodySlot
  );

  selectCalcTab(activeCalcTab);
  return outer;
}

function buildGeneralCalculator(ctx, init = {}) {
  const wrap = h('div', {});
  const settings = getSettings();
  let selectedMonograph = init.monograph || ctx.state.currentMonograph || DRUG_LIBRARY[0];
  let lastCalcOutput = null;

  const preset = {
    ...(selectedMonograph?.calcPreset || {}),
    ...(init.overrides || {}),
  };

  // Drug Selector
  const drugSelect = h(
    'select',
    {
      id: 'calc-drug-select',
      className: 'select',
      onChange: () => {
        const found = DRUG_LIBRARY.find((d) => d.id === drugSelect.value);
        if (found) {
          selectedMonograph = found;
          ctx.openCalculatorWith(found);
        }
      },
    },
    ...(selectedMonograph && !DRUG_LIBRARY.some((d) => d.id === selectedMonograph.id)
      ? [h('option', { value: selectedMonograph.id, selected: true }, `${selectedMonograph.genericName} (${selectedMonograph.manufacturer})`)]
      : []),
    ...DRUG_LIBRARY.map((d) =>
      h('option', { value: d.id, selected: d.id === selectedMonograph?.id }, `${d.genericName} · ${d.manufacturer}`)
    )
  );

  // Inputs
  const fDose = h('input', { id: 'calc-dose', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: preset.doseValue ?? '' });
  const fDoseUnit = h('select', { id: 'calc-dose-unit', className: 'select' }, ...['mg', 'g', 'mcg', 'units', 'mL'].map((u) => h('option', { value: u, selected: u === (preset.doseUnit || 'mg') }, u)));

  const fVialStr = h('input', { id: 'calc-vial-str', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: preset.vialStrengthValue ?? '' });
  const fVialUnit = h('select', { id: 'calc-vial-unit', className: 'select' }, ...['mg', 'g', 'mcg', 'units', 'mL'].map((u) => h('option', { value: u, selected: u === (preset.vialStrengthUnit || 'mg') }, u)));

  const fReconConc = h('input', { id: 'calc-recon-conc', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: preset.reconstitutedConcValue ?? '' });
  const fReconUnit = h('select', { id: 'calc-recon-unit', className: 'select' }, ...['mg', 'g', 'mcg', 'units', 'mL'].map((u) => h('option', { value: u, selected: u === (preset.reconstitutedConcUnit || 'mg') }, `${u}/mL`)));

  const fReconDilMl = h('input', { id: 'calc-recon-dil', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: preset.reconDiluentPerVialMl ?? 0 });
  const fVialType = h(
    'select',
    { id: 'calc-vial-type', className: 'select' },
    h('option', { value: 'SDV', selected: (preset.vialType || 'SDV') === 'SDV' }, 'SDV (Vial de dosis única)'),
    h('option', { value: 'MDV', selected: preset.vialType === 'MDV' }, 'MDV (Vial multidosis)'),
    h('option', { value: 'PBP', selected: preset.vialType === 'PBP' }, 'PBP (Pharmacy Bulk Package)'),
    h('option', { value: 'PREMIX', selected: preset.vialType === 'PREMIX' }, 'Premezclado (Ready-to-Use)')
  );

  const fBagVol = h(
    'select',
    {
      id: 'calc-bag-vol',
      className: 'select',
      onChange: () => syncOverfillDefault(),
    },
    ...PIGGYBACK_SIZES_ML.map((sz) => h('option', { value: sz, selected: sz === (preset.nominalBagVolumeMl || 250) }, `${sz} mL`))
  );

  const fDiluentName = h('input', { id: 'calc-diluent-name', className: 'input', value: preset.dilutionSolution || 'NSS 0.9%' });

  const fOverfillProfile = h(
    'select',
    {
      id: 'calc-overfill-profile',
      className: 'select',
      onChange: () => {
        saveSettings({ overfillProfile: fOverfillProfile.value });
        syncOverfillDefault();
      },
    },
    ...Object.values(BAG_OVERFILL_PROFILES).map((p) =>
      h('option', { value: p.id, selected: p.id === settings.overfillProfile }, p.label)
    )
  );

  const fOverfillMl = h('input', { id: 'calc-overfill-ml', className: 'input', type: 'number', min: '0', step: 'any', value: '0' });
  const fWithdrawnMl = h('input', { id: 'calc-withdrawn-ml', className: 'input', type: 'number', min: '0', step: 'any', value: '0' });
  const fInfMin = h('input', { id: 'calc-inf-min', className: 'input', type: 'number', min: '1', step: 'any', inputmode: 'decimal', value: preset.infusionTimeMinutes ?? 60 });
  const fNumDoses = h('input', { id: 'calc-num-doses', className: 'input', type: 'number', min: '1', step: '1', value: '1' });

  function syncOverfillDefault() {
    const prof = BAG_OVERFILL_PROFILES[fOverfillProfile.value] || BAG_OVERFILL_PROFILES.none;
    const bag = Number(fBagVol.value);
    fOverfillMl.value = String(prof.overfillMl[bag] ?? 0);
  }
  syncOverfillDefault();

  const resultsSlot = h('div', { id: 'calc-results-slot' });
  const cprSlot = h('div', { id: 'cpr-generator-slot' });

  function runCalculation(requireDoubleCheck = false) {
    const payload = {
      doseValue: fDose.value,
      doseUnit: fDoseUnit.value,
      vialStrengthValue: fVialStr.value,
      vialStrengthUnit: fVialUnit.value,
      reconstitutedConcValue: fReconConc.value,
      reconstitutedConcUnit: fReconUnit.value,
      reconDiluentPerVialMl: fReconDilMl.value,
      nominalBagVolumeMl: fBagVol.value,
      bagOverfillMl: fOverfillMl.value,
      withdrawnFromBagMl: fWithdrawnMl.value,
      infusionTimeMinutes: fInfMin.value,
      numberOfDoses: Number(fNumDoses.value),
      vialType: fVialType.value,
      maxRateMgPerMin: preset.maxRateMgPerMin || null,
      labelMinInfusionMin: preset.labelMinInfusionMin || null,
      maxFinalConcMgPerMl: preset.maxFinalConcMgPerMl || null,
      minFinalConcMgPerMl: preset.minFinalConcMgPerMl || null,
    };

    const out = calculateIvPreparation(payload);
    lastCalcOutput = { payload, out };

    if (!out.ok) {
      resultsSlot.replaceChildren(
        h('div', { className: 'alert-box alert-danger' }, out.errors.join(' '))
      );
      cprSlot.replaceChildren();
      return;
    }

    if (requireDoubleCheck) {
      openDoubleCheckModal(selectedMonograph, payload, out.result, () => {
        renderCalcResults(resultsSlot, cprSlot, selectedMonograph, payload, out, settings);
        resultsSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } else {
      renderCalcResults(resultsSlot, cprSlot, selectedMonograph, payload, out, settings);
      resultsSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, 'Calculadora Inteligente de Preparación IV'),
      h('h1', { style: 'margin-bottom:6px' }, 'Cálculo de Dosis, Volumen y Velocidad'),
      h('p', { className: 'text-muted', style: 'margin-bottom:14px' }, 'Valida unidades (mg/g/mcg/unidades/mL), velocidad máxima documentada, volumen nominal vs real (overfill + volumen del fármaco) y restricciones SDV.'),
      h('div', { className: 'field' }, h('label', { for: 'calc-drug-select' }, 'Medicamento y Fabricante'), drugSelect),
      preset.maxRateMgPerMin
        ? h('div', { className: 'alert-box alert-protocol', style: 'font-size:0.86rem' }, `Límite documentado activo: velocidad máx. ${preset.maxRateMgPerMin} mg/min${preset.maxFinalConcMgPerMl ? ` · concentración máx. ${preset.maxFinalConcMgPerMl} mg/mL` : ''}.`)
        : null,
      h(
        'div',
        { className: 'grid-2' },
        h('div', { className: 'field' }, h('label', { for: 'calc-dose' }, 'Dosis prescrita *'), fDose),
        h('div', { className: 'field' }, h('label', { for: 'calc-dose-unit' }, 'Unidad de dosis *'), fDoseUnit),
        h('div', { className: 'field' }, h('label', { for: 'calc-vial-str' }, 'Potencia por vial'), fVialStr),
        h('div', { className: 'field' }, h('label', { for: 'calc-vial-unit' }, 'Unidad del vial'), fVialUnit),
        h('div', { className: 'field' }, h('label', { for: 'calc-recon-conc' }, 'Concentración reconstituida / vial *'), fReconConc),
        h('div', { className: 'field' }, h('label', { for: 'calc-recon-unit' }, 'Unidad concentración *'), fReconUnit),
        h('div', { className: 'field' }, h('label', { for: 'calc-recon-dil' }, 'Diluyente reconstitución (mL/vial)'), fReconDilMl),
        h('div', { className: 'field' }, h('label', { for: 'calc-vial-type' }, 'Tipo de vial'), fVialType),
        h('div', { className: 'field' }, h('label', { for: 'calc-bag-vol' }, 'Bolsa Piggyback Nominal (mL) *'), fBagVol),
        h('div', { className: 'field' }, h('label', { for: 'calc-diluent-name' }, 'Solución IV / Diluyente'), fDiluentName),
        h('div', { className: 'field' }, h('label', { for: 'calc-inf-min' }, 'Tiempo de infusión (minutos) *'), fInfMin),
        h('div', { className: 'field' }, h('label', { for: 'calc-num-doses' }, 'Número de dosis'), fNumDoses)
      ),
      h(
        'details',
        { className: 'disclosure', style: 'margin-bottom:14px' },
        h('summary', {}, 'Opciones de Sobrellenado (Overfill) y Volumen Retirado'),
        h(
          'div',
          { className: 'disclosure-body grid-2' },
          h('div', { className: 'field' }, h('label', {}, 'Perfil de sobrellenado de bolsa'), fOverfillProfile),
          h('div', { className: 'field' }, h('label', {}, 'Sobrellenado (mL)'), fOverfillMl),
          h('div', { className: 'field' }, h('label', {}, 'Volumen retirado previo de bolsa (mL)'), fWithdrawnMl)
        )
      ),
      h(
        'div',
        { className: 'grid-2' },
        h('button', { id: 'btn-run-calc', className: 'btn btn-primary btn-block', onClick: () => runCalculation(false) }, 'Calcular Preparación'),
        h('button', { id: 'btn-double-check', className: 'btn btn-secondary btn-block', onClick: () => runCalculation(true) }, '✓ Modo Verificación Doble')
      )
    ),
    resultsSlot,
    cprSlot
  );

  return wrap;
}

/**
 * Mandatory Double-Check Verification Modal (Section 14) before accepting/copying a calculation.
 */
function openDoubleCheckModal(monograph, payload, res, onConfirmed) {
  const checks = [
    `Medicamento: ${monograph?.genericName || 'Confirmar'}`,
    `Fabricante: ${monograph?.manufacturer || 'Confirmar'}`,
    `NDC: ${monograph?.matchedNdc || monograph?.packageNdcs?.[0] || 'Confirmar impreso en vial'}`,
    `Potencia del vial: ${payload.vialStrengthValue || 'N/A'} ${payload.vialStrengthUnit || ''} (${payload.vialType})`,
    `Dosis prescrita: ${res.dose.value} ${res.dose.unit}`,
    `Diluyente y bolsa nominal: ${payload.nominalBagVolumeMl} mL (vol. final real ${res.volume.actualFinalVolumeMl} mL)`,
    `Concentración final real: ${res.finalConcentration.actualDisplay}`,
    `Tiempo de infusión y velocidad: ${res.infusion.plannedMinutes} min → ${res.infusion.rateActualMlPerHr} mL/h`,
  ];

  const boxStates = checks.map(() => false);
  const confirmBtn = h('button', { className: 'btn btn-primary', disabled: true, onClick: () => { modal.close(); onConfirmed(); showToast('Doble verificación completada ✓'); } }, 'Confirmar Doble Verificación');

  const list = h(
    'div',
    {},
    ...checks.map((text, idx) => {
      const cb = h('input', {
        type: 'checkbox',
        onChange: () => {
          boxStates[idx] = cb.checked;
          confirmBtn.disabled = !boxStates.every(Boolean);
        },
      });
      return h('label', { className: 'checklist-row', style: 'cursor:pointer' }, cb, h('span', { style: 'font-weight:600;font-size:0.92rem' }, text));
    })
  );

  const modal = openModal({
    title: 'Verificación Doble Obligatoria',
    subtitle: 'Confirma cada parámetro contra la orden médica y el vial físico',
    body: list,
    actions: [confirmBtn],
  });
}

/**
 * Renders full calculation cards and interactive CPR+ / CareTend Instruction Generator.
 */
function renderCalcResults(resultsSlot, cprSlot, monograph, payload, out, settings) {
  const r = out.result;
  resultsSlot.replaceChildren(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, 'Resultados del Cálculo Matemático'),
      h('p', { className: 'text-muted', style: 'font-size:0.82rem;margin-bottom:12px' }, r.disclaimer),
      ...out.alerts.map((a) => h('div', { className: `alert-box ${a.severity === 'danger' ? 'alert-danger' : 'alert-warning'}` }, a.message)),
      ...out.warnings.map((w) => h('div', { className: 'alert-box alert-protocol', style: 'font-size:0.86rem' }, w)),
      h(
        'div',
        { className: 'kv-grid', style: 'margin-bottom:14px' },
        metricCard('Volumen a Extraer / Dosis', `${r.reconstitution.drawVolumeMl} mL`, true),
        metricCard('Velocidad Real (Bomba)', `${r.infusion.rateActualMlPerHr} mL/h`, true),
        metricCard('Volumen Final Real', `${r.volume.actualFinalVolumeMl} mL`, false, `Nominal: ${r.volume.nominalBagMl} mL (+${r.volume.drugAddedMl} fármaco +${r.volume.overfillMl} overfill)`),
        metricCard('Concentración Final Real', r.finalConcentration.actualDisplay || 'N/A', false, `Nominal: ${r.finalConcentration.nominalDisplay || 'N/A'}`),
        metricCard('Viales / Dosis', r.vials.wholeVialsPerDose != null ? `${r.vials.wholeVialsPerDose} vial(es)` : 'No indicado', false, r.vials.exactVialsPerDose != null ? `Exacto: ${r.vials.exactVialsPerDose} · Sobrante: ${r.vials.leftoverPerDoseValue} ${r.vials.leftoverPerDoseUnit}` : ''),
        metricCard('Tiempo Mínimo Seguro', r.infusion.minTimeEval.requiredMinMinutes ? `${r.infusion.minTimeEval.requiredMinMinutes} min` : 'Confirmar etiqueta', false, r.infusion.actualRateMgPerMin ? `Tasa planificada: ${r.infusion.actualRateMgPerMin} mg/min` : '')
      ),
      r.courseTotals.numberOfDoses > 1
        ? h(
            'div',
            { className: 'kv-item', style: 'margin-top:8px' },
            h('span', { className: 'kv-label' }, `TOTALES PARA ${r.courseTotals.numberOfDoses} DOSIS`),
            h('div', { style: 'font-weight:700;font-size:0.95rem' }, `Medicamento total: ${r.courseTotals.totalDrugValue} ${r.courseTotals.totalDrugUnit} · Viales totales: ${r.courseTotals.totalVialsForCourse ?? 'Confirmar'} · Bolsas: ${r.courseTotals.totalBags} · Diluyente reconstitución: ${r.courseTotals.totalReconDiluentMl ?? 0} mL`)
          )
        : null
    )
  );

  // Render CPR+ / CareTend Generator right below!
  renderCprGenerator(cprSlot, monograph, payload, r, settings);
}

function renderCprGenerator(container, monograph, payload, r, settings) {
  let lang = settings.cprLang || 'es';
  let fmt = 'short';
  let abbrev = { ...settings.cprAbbrev };
  const fBud = h('input', { className: 'input', placeholder: 'Ej. 9 días refrigerado (confirmar USP <797>)' });
  const fStorage = h('input', { className: 'input', value: monograph?.stability?.refrigeration ? 'Mantener refrigerado (2°C–8°C) según estabilidad documentada' : 'Mantener según estabilidad documentada' });
  const fFreq = h('input', { className: 'input', placeholder: 'Ej. q12h, q24h (opcional)' });
  const fGramAbbrev = h('select', { className: 'select', onChange: () => { abbrev.gram = fGramAbbrev.value; saveSettings({ cprAbbrev: abbrev }); refresh(); } },
    h('option', { value: 'gm', selected: abbrev.gram === 'gm' }, 'gm'),
    h('option', { value: 'g', selected: abbrev.gram === 'g' }, 'g')
  );
  const fNsAbbrev = h('select', { className: 'select', onChange: () => { abbrev.normalSaline = fNsAbbrev.value; saveSettings({ cprAbbrev: abbrev }); refresh(); } },
    h('option', { value: 'NSS 0.9%', selected: abbrev.normalSaline === 'NSS 0.9%' }, 'NSS 0.9%'),
    h('option', { value: '0.9% NaCl', selected: abbrev.normalSaline === '0.9% NaCl' }, '0.9% NaCl'),
    h('option', { value: 'NS', selected: abbrev.normalSaline === 'NS' }, 'NS')
  );

  const previewEl = h('pre', { id: 'cpr-output-box', className: 'instruction-box' });
  const lineBadge = h('span', { className: 'badge badge-neutral' }, '');

  function refresh() {
    const gen = generateCprInstructions({
      drugName: monograph?.genericName || 'MEDICAMENTO',
      doseValue: r.dose.value,
      doseUnit: r.dose.unit,
      diluent: document.getElementById('calc-diluent-name')?.value || 'NSS 0.9%',
      nominalBagMl: r.volume.nominalBagMl,
      actualFinalVolumeMl: r.volume.actualFinalVolumeMl,
      infusionMinutes: r.infusion.plannedMinutes,
      rateMlPerHr: r.infusion.rateActualMlPerHr,
      frequency: fFreq.value,
      bud: fBud.value,
      storage: fStorage.value,
      manufacturer: monograph?.manufacturer,
      ndc: monograph?.matchedNdc || monograph?.packageNdcs?.[0],
      filterNote: monograph?.administration?.filterRequirement,
      lang,
      format: fmt,
      abbreviations: abbrev,
    });
    previewEl.textContent = gen.text;
    lineBadge.textContent = `${gen.lineCount} línea(s) · ${lang.toUpperCase()}`;
  }

  [fBud, fStorage, fFreq].forEach((el) => el.addEventListener('input', refresh));

  const btnEs = h('button', { className: `chip ${lang === 'es' ? 'active' : ''}`, onClick: () => { lang = 'es'; saveSettings({ cprLang: 'es' }); btnEs.classList.add('active'); btnEn.classList.remove('active'); refresh(); } }, 'Español');
  const btnEn = h('button', { className: `chip ${lang === 'en' ? 'active' : ''}`, onClick: () => { lang = 'en'; saveSettings({ cprLang: 'en' }); btnEn.classList.add('active'); btnEs.classList.remove('active'); refresh(); } }, 'English');
  const btnShort = h('button', { className: 'chip active', onClick: () => { fmt = 'short'; btnShort.classList.add('active'); btnDet.classList.remove('active'); refresh(); } }, 'Corto (≤ 5 líneas)');
  const btnDet = h('button', { className: 'chip', onClick: () => { fmt = 'detailed'; btnDet.classList.add('active'); btnShort.classList.remove('active'); refresh(); } }, 'Detallado');

  refresh();

  container.replaceChildren(
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, 'Generador CPR+ / CareTend'), h('h2', {}, 'Instrucciones Listas para Copiar')),
        lineBadge
      ),
      h('div', { className: 'row-flex', style: 'margin-bottom:12px' }, btnEs, btnEn, btnShort, btnDet),
      h(
        'div',
        { className: 'grid-2', style: 'margin-bottom:10px' },
        h('div', { className: 'field' }, h('label', {}, 'Frecuencia (opcional)'), fFreq),
        h('div', { className: 'field' }, h('label', {}, 'BUD validado'), fBud),
        h('div', { className: 'field' }, h('label', {}, 'Almacenamiento'), fStorage),
        h('div', { className: 'row-flex' },
          h('div', { className: 'field', style: 'flex:1' }, h('label', {}, 'Gramos'), fGramAbbrev),
          h('div', { className: 'field', style: 'flex:1' }, h('label', {}, 'Salina'), fNsAbbrev)
        )
      ),
      previewEl,
      h(
        'button',
        {
          id: 'btn-copy-cpr',
          className: 'btn btn-primary btn-block',
          style: 'margin-top:12px',
          onClick: () => copyToClipboard(previewEl.textContent, 'Instrucciones copiadas para CPR+ / CareTend ✓'),
        },
        '📋 Copiar Instrucciones para CPR+ / CareTend'
      )
    )
  );
}

function metricCard(label, value, accent = false, sub = '') {
  return h(
    'div',
    { className: 'kv-item' },
    h('span', { className: 'kv-label' }, label),
    h('div', { className: `big-metric ${accent ? 'big-metric-accent' : ''}`, style: 'font-size:1.3rem' }, value),
    sub ? h('div', { className: 'text-muted', style: 'font-size:0.76rem;margin-top:4px' }, sub) : null
  );
}
