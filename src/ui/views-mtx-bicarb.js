/**
 * @module ui/views-mtx-bicarb
 * Dedicated Samsung One UI View for High-Dose Methotrexate + D5W + Sodium Bicarbonate (NaHCO3).
 *
 * Features:
 * - Mode 1: Single-Bag Preparation (MTX mg/g + D5W mL + NaHCO3 mEq/L -> exact mL, vials, final volume & mL/hr)
 * - Mode 2: Multi-Bag / Split-Hours Continuous Infusion (e.g. 23.5 hr -> 16 hr + 7.5 hr, or 8 hr + 8 hr + 7.5 hr)
 * - Quick NaHCO3 concentration chips: 30 mEq/L, 40 mEq/L, 50 mEq/L + custom input
 * - NaHCO3 stock selector: 8.4% (1 mEq/mL) vs 4.2% (0.5 mEq/mL)
 * - Calculation base selector: (MTX + D5W) [default pharmacy workflow] vs D5W solamente
 * - Mandatory USP <800> NIOSH Table 1 & Preservative-Free Methotrexate alerts
 * - One-tap copy compounding worksheet (ZERO PHI)
 */

import { h, copyToClipboard } from './components.js';
import {
  MTX_DEFAULTS,
  MTX_VIAL_PRESETS,
  BICARB_STOCK_PRESETS,
  calculateMtxBicarbSingle,
  calculateMtxBicarbSplitBags,
  formatMtxCompoundingNote,
} from '../core/mtx-bicarb.js';

export function renderMtxBicarbPanel(prefill = {}) {
  const wrap = h('div', {});
  let mode = 'single'; // 'single' | 'split'
  const panelSlot = h('div', {});

  const btnSingle = h(
    'button',
    {
      id: 'mtx-mode-single',
      className: 'chip active',
      onClick: () => setMode('single'),
    },
    '1 Bolsa / Dosis Única'
  );
  const btnSplit = h(
    'button',
    {
      id: 'mtx-mode-split',
      className: 'chip',
      onClick: () => setMode('split'),
    },
    'Dividir por Horas (Múltiples Bolsas)'
  );

  function setMode(next) {
    mode = next;
    btnSingle.classList.toggle('active', next === 'single');
    btnSplit.classList.toggle('active', next === 'split');
    panelSlot.replaceChildren(next === 'single' ? buildSingleMode() : buildSplitMode());
  }

  function buildBicarbQuickChips(bicarbInput) {
    return h(
      'div',
      { className: 'chip-group', style: 'margin-top:6px' },
      ...[20, 30, 40, 50].map((v) =>
        h(
          'button',
          {
            type: 'button',
            className: 'chip',
            style: 'min-height:34px;padding:6px 12px;font-size:0.82rem',
            onClick: () => {
              bicarbInput.value = String(v);
              bicarbInput.dispatchEvent(new Event('input'));
            },
          },
          `${v} mEq/L`
        )
      )
    );
  }

  function buildSingleMode() {
    const preUnit = prefill.mtxDoseUnit === 'g' ? 'g' : 'mg';
    const fDose = h('input', {
      id: 'mtx-dose',
      className: 'input',
      type: 'number',
      min: '0',
      step: 'any',
      inputmode: 'decimal',
      placeholder: 'Ej. 15000 o 15',
      value: prefill.mtxDoseValue != null && prefill.mtxDoseValue !== '' ? String(prefill.mtxDoseValue) : '',
    });
    const fUnit = h(
      'select',
      { id: 'mtx-unit', className: 'select' },
      h('option', { value: 'mg', selected: preUnit === 'mg' }, 'mg'),
      h('option', { value: 'g', selected: preUnit === 'g' }, 'g (gramos)')
    );
    const fMtxConc = h('input', { id: 'mtx-conc', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: String(MTX_DEFAULTS.mtxConcMgPerMl) });
    const fD5w = h('input', {
      id: 'mtx-d5w',
      className: 'input',
      type: 'number',
      min: '0',
      step: 'any',
      inputmode: 'decimal',
      placeholder: 'Ej. 630 o 665',
      value: prefill.d5wVolumeMl != null && prefill.d5wVolumeMl !== '' ? String(prefill.d5wVolumeMl) : '',
    });
    const fBicarb = h('input', {
      id: 'mtx-bicarb-meql',
      className: 'input',
      type: 'number',
      min: '0',
      step: 'any',
      inputmode: 'decimal',
      value: prefill.bicarbMeqPerLiter != null && prefill.bicarbMeqPerLiter !== '' ? String(prefill.bicarbMeqPerLiter) : '40',
    });
    const fHours = h('input', {
      id: 'mtx-hours',
      className: 'input',
      type: 'number',
      min: '0',
      step: 'any',
      inputmode: 'decimal',
      placeholder: 'Ej. 4 (opcional)',
      value: prefill.infusionHours != null && prefill.infusionHours !== '' ? String(prefill.infusionHours) : '',
    });

    const fBicarbStock = h(
      'select',
      { id: 'mtx-bicarb-stock', className: 'select' },
      ...BICARB_STOCK_PRESETS.map((s) => h('option', { value: String(s.meqPerMl), selected: s.meqPerMl === 1 }, s.label))
    );
    const fBaseMode = h(
      'select',
      { id: 'mtx-base-mode', className: 'select' },
      h('option', { value: 'mtx_plus_d5w', selected: true }, 'Volumen (MTX + D5W) × mEq/L (Estándar farmacia)'),
      h('option', { value: 'd5w_only' }, 'Volumen D5W solamente × mEq/L')
    );
    const fVialSize = h(
      'select',
      { id: 'mtx-vial-size', className: 'select' },
      ...MTX_VIAL_PRESETS.map((v) => h('option', { value: String(v.mg), selected: v.mg === 1000 }, v.label))
    );

    const resultsSlot = h('div', { id: 'mtx-single-results' });

    function compute() {
      const stockObj = BICARB_STOCK_PRESETS.find((s) => String(s.meqPerMl) === fBicarbStock.value) || BICARB_STOCK_PRESETS[0];
      const out = calculateMtxBicarbSingle({
        mtxDoseValue: fDose.value,
        mtxDoseUnit: fUnit.value,
        mtxConcMgPerMl: fMtxConc.value,
        d5wVolumeMl: fD5w.value,
        bicarbMeqPerLiter: fBicarb.value,
        bicarbConcMeqPerMl: stockObj.meqPerMl,
        bicarbVialMeq: stockObj.vialMeq,
        infusionHours: fHours.value,
        baseMode: fBaseMode.value,
        mtxVialMg: Number(fVialSize.value),
      });

      if (!out.ok) {
        resultsSlot.replaceChildren(h('div', { className: 'alert-box alert-danger' }, out.errors.join(' ')));
        return;
      }

      const r = out.result;
      const noteText = formatMtxCompoundingNote(r, false);

      resultsSlot.replaceChildren(
        h(
          'section',
          { className: 'card' },
          h(
            'div',
            { className: 'card-header' },
            h('div', {}, h('span', { className: 'section-label' }, 'Resultado · Preparación Methotrexate + NaHCO3'), h('h2', {}, `${r.mtxDoseMg.toLocaleString('en-US')} mg (${r.mtxDoseGrams} g) MTX`)),
            h('button', { id: 'btn-copy-mtx-note', className: 'btn btn-secondary btn-sm', onClick: () => copyToClipboard(noteText, 'Cálculo MTX copiado ✓') }, '📋 Copiar')
          ),
          ...out.alerts.map((a) => h('div', { className: `alert-box ${a.severity === 'danger' ? 'alert-danger' : 'alert-warning'}`, style: 'font-size:0.86rem' }, a.message)),
          h(
            'div',
            { className: 'kv-grid', style: 'margin-bottom:14px' },
            bigMetric('Volumen Methotrexate', `${r.mtxVolumeMl} mL`, true, `${r.mtxDoseMg} mg ÷ ${r.mtxConcMgPerMl} mg/mL · ${r.mtxVialsNeeded} vial(es) de ${r.mtxVialMg} mg`),
            bigMetric('Volumen D5W', `${r.d5wVolumeMl} mL`, false, `Subtotal (MTX + D5W): ${r.subtotalMtxD5wMl} mL`),
            bigMetric('NaHCO3 a Añadir', `${r.bicarbVolumeMl} mL`, true, `${r.bicarbMeq} mEq (${r.bicarbMeqPerLiter} mEq/L × ${r.bicarbBaseVolumeMl} mL) · ${r.bicarbVialsNeeded} vial(es)`),
            bigMetric('Volumen Final Total', `${r.finalTotalVolumeMl} mL`, false, `MTX ${r.mtxVolumeMl} + D5W ${r.d5wVolumeMl} + NaHCO3 ${r.bicarbVolumeMl}`),
            r.rateTotalMlPerHr
              ? bigMetric(`Velocidad (${r.infusionHours} hr)`, `${r.rateTotalMlPerHr} mL/h`, true, `Sobre vol. total · (Subtotal: ${r.rateSubtotalMlPerHr} mL/h${r.rateD5wOnlyMlPerHr ? ` · Solo D5W: ${r.rateD5wOnlyMlPerHr} mL/h` : ''})`)
              : null,
            r.finalMtxConcMgPerMl
              ? bigMetric('Conc. Final MTX', `${r.finalMtxConcMgPerMl} mg/mL`, false, 'Sobre volumen final total')
              : null
          ),
          h('span', { className: 'section-label' }, 'Resumen Copiable (Sin PHI)'),
          h('pre', { className: 'instruction-box', style: 'font-size:0.84rem' }, noteText)
        )
      );
      resultsSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const singleWrap = h(
      'div',
      {},
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, '☣ Oncología / Alta Dosis IV · USP <800>'),
        h('h2', { style: 'margin-bottom:6px' }, 'Calculadora Methotrexate + D5W + Bicarbonato'),
        h('p', { className: 'text-muted', style: 'font-size:0.86rem;margin-bottom:14px' }, 'Calcula volumen de Methotrexate (PF), subtotal con D5W, mEq y mL exactos de NaHCO3 (30, 40 mEq/L o personalizado), volumen final total y velocidad de infusión.'),
        prefill.fromRxVision
          ? h('div', { className: 'alert-box alert-protocol', style: 'font-size:0.85rem' }, '👁 Campos precargados desde Rx Vision. Confirma dosis, volumen de D5W, mEq/L de NaHCO3 y duración contra la orden original antes de preparar.')
          : null,
        h(
          'div',
          { className: 'grid-2' },
          h('div', { className: 'field' }, h('label', { for: 'mtx-dose' }, 'Dosis de Methotrexate *'), fDose),
          h('div', { className: 'field' }, h('label', { for: 'mtx-unit' }, 'Unidad de dosis *'), fUnit),
          h('div', { className: 'field' }, h('label', { for: 'mtx-conc' }, 'Concentración vial MTX (mg/mL) *'), fMtxConc),
          h('div', { className: 'field' }, h('label', { for: 'mtx-d5w' }, 'Volumen de D5W (mL) *'), fD5w),
          h('div', { className: 'field' }, h('label', { for: 'mtx-bicarb-meql' }, 'Bicarbonato ordenado (mEq/L) *'), fBicarb, buildBicarbQuickChips(fBicarb)),
          h('div', { className: 'field' }, h('label', { for: 'mtx-hours' }, 'Duración de infusión (horas)'), fHours)
        ),
        h(
          'details',
          { className: 'disclosure', style: 'margin-bottom:14px' },
          h('summary', {}, 'Opciones de Vial, Stock NaHCO3 y Base de Cálculo'),
          h(
            'div',
            { className: 'disclosure-body grid-2' },
            h('div', { className: 'field' }, h('label', { for: 'mtx-vial-size' }, 'Presentación vial MTX (PF)'), fVialSize),
            h('div', { className: 'field' }, h('label', { for: 'mtx-bicarb-stock' }, 'Concentración stock NaHCO3'), fBicarbStock),
            h('div', { className: 'field' }, h('label', { for: 'mtx-base-mode' }, 'Base para cálculo mEq/L'), fBaseMode)
          )
        ),
        h('button', { id: 'btn-calc-mtx-single', className: 'btn btn-primary btn-block', onClick: compute }, 'Calcular Methotrexate + D5W + NaHCO3')
      ),
      resultsSlot
    );

    if (prefill.autoCalculate && fDose.value && fD5w.value) {
      setTimeout(() => compute(), 30);
    }

    return singleWrap;
  }

  function buildSplitMode() {
    const fTotalDose = h('input', { id: 'mtx-split-dose', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', placeholder: 'Ej. 8190' });
    const fUnit = h(
      'select',
      { id: 'mtx-split-unit', className: 'select' },
      h('option', { value: 'mg', selected: true }, 'mg'),
      h('option', { value: 'g' }, 'g (gramos)')
    );
    const fMtxConc = h('input', { id: 'mtx-split-conc', className: 'input', type: 'number', min: '0', step: 'any', value: String(MTX_DEFAULTS.mtxConcMgPerMl) });
    const fTotalD5w = h('input', { id: 'mtx-split-d5w', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', placeholder: 'Ej. 5347' });
    const fTotalHours = h('input', { id: 'mtx-split-total-hr', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: '23.5' });
    const fBicarb = h('input', { id: 'mtx-split-bicarb', className: 'input', type: 'number', min: '0', step: 'any', inputmode: 'decimal', value: '40' });
    const fBagSplitsText = h('input', { id: 'mtx-split-bags-input', className: 'input mono', value: '16, 7.5', placeholder: 'Horas por bolsa separadas por coma, ej: 16, 7.5' });

    const fBicarbStock = h(
      'select',
      { className: 'select' },
      ...BICARB_STOCK_PRESETS.map((s) => h('option', { value: String(s.meqPerMl), selected: s.meqPerMl === 1 }, s.label))
    );
    const fBaseMode = h(
      'select',
      { className: 'select' },
      h('option', { value: 'mtx_plus_d5w', selected: true }, 'Volumen (MTX + D5W) × mEq/L (Estándar farmacia)'),
      h('option', { value: 'd5w_only' }, 'Volumen D5W solamente × mEq/L')
    );

    const resultsSlot = h('div', { id: 'mtx-split-results' });

    const splitPresets = h(
      'div',
      { className: 'chip-group', style: 'margin-top:6px' },
      ...[
        { label: '16 h + 7.5 h (23.5 h)', total: '23.5', splits: '16, 7.5' },
        { label: '8 h + 8 h + 7.5 h (23.5 h)', total: '23.5', splits: '8, 8, 7.5' },
        { label: '12 h + 12 h (24 h)', total: '24', splits: '12, 12' },
        { label: '8 h + 8 h + 8 h (24 h)', total: '24', splits: '8, 8, 8' },
      ].map((p) =>
        h(
          'button',
          {
            type: 'button',
            className: 'chip',
            style: 'min-height:34px;padding:6px 10px;font-size:0.8rem',
            onClick: () => {
              fTotalHours.value = p.total;
              fBagSplitsText.value = p.splits;
            },
          },
          p.label
        )
      )
    );

    function computeSplit() {
      const hoursArr = fBagSplitsText.value
        .split(/[,+;/\s]+/)
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      const stockObj = BICARB_STOCK_PRESETS.find((s) => String(s.meqPerMl) === fBicarbStock.value) || BICARB_STOCK_PRESETS[0];

      const out = calculateMtxBicarbSplitBags({
        totalMtxDoseValue: fTotalDose.value,
        totalMtxDoseUnit: fUnit.value,
        mtxConcMgPerMl: fMtxConc.value,
        totalD5wVolumeMl: fTotalD5w.value,
        totalInfusionHours: fTotalHours.value,
        bagHoursList: hoursArr,
        bicarbMeqPerLiter: fBicarb.value,
        bicarbConcMeqPerMl: stockObj.meqPerMl,
        bicarbVialMeq: stockObj.vialMeq,
        baseMode: fBaseMode.value,
      });

      if (!out.ok) {
        resultsSlot.replaceChildren(h('div', { className: 'alert-box alert-danger' }, out.errors.join(' ')));
        return;
      }

      const r = out.result;
      const noteText = formatMtxCompoundingNote(r, true);

      resultsSlot.replaceChildren(
        h(
          'section',
          { className: 'card' },
          h(
            'div',
            { className: 'card-header' },
            h('div', {}, h('span', { className: 'section-label' }, `Infusión Dividida · ${r.bags.length} Bolsa(s) (${r.sumBagHours} / ${r.totalHours} hr)`), h('h2', {}, 'Desglose Proporcional por Bolsa')),
            h('button', { className: 'btn btn-secondary btn-sm', onClick: () => copyToClipboard(noteText, 'Hoja dividida copiada ✓') }, '📋 Copiar')
          ),
          ...out.alerts.map((a) => h('div', { className: `alert-box ${a.severity === 'danger' ? 'alert-danger' : 'alert-warning'}`, style: 'font-size:0.86rem' }, a.message)),
          h(
            'div',
            { className: 'kv-item', style: 'margin-bottom:14px;background:var(--ok-bg);border-color:var(--ok-border)' },
            h('span', { className: 'kv-label', style: 'color:var(--ok-fg)' }, 'TOTAL COMPLETO DE LA INFUSIÓN'),
            h('div', { style: 'font-weight:800;font-size:0.95rem' }, `MTX: ${r.overall.mtxDoseMg} mg (${r.totalMtxVolumeMl} mL) · D5W: ${r.overall.d5wVolumeMl} mL · NaHCO3: ${r.overall.bicarbMeq} mEq (${r.overall.bicarbVolumeMl} mL) · Total final: ${r.overall.finalTotalVolumeMl} mL`)
          ),
          ...r.bags.map((b) =>
            h(
              'div',
              { className: 'card card-compact', style: 'background:var(--bg-subtle);margin-bottom:12px' },
              h(
                'div',
                { className: 'row-between', style: 'margin-bottom:8px' },
                h('h3', {}, `Bolsa #${b.bagNumber} — ${b.bagHours} hora(s)`),
                h('span', { className: 'badge badge-verified' }, `${b.fractionPercent}% del total`)
              ),
              h(
                'div',
                { className: 'kv-grid' },
                bigMetric('Methotrexate', `${b.mtxVolumeMl} mL`, true, `${b.mtxDoseMg} mg (${b.mtxVialsNeeded} vial(es) de 1 g)`),
                bigMetric('D5W', `${b.d5wVolumeMl} mL`, false, `Subtotal MTX+D5W: ${b.subtotalMtxD5wMl} mL`),
                bigMetric(`NaHCO3 (${b.bicarbMeqPerLiter} mEq/L)`, `${b.bicarbVolumeMl} mL`, true, `${b.bicarbMeq} mEq (${b.bicarbVialsNeeded} vial(es))`),
                bigMetric('Vol. Final / Rate', `${b.finalTotalVolumeMl} mL`, false, `${b.rateTotalMlPerHr} mL/h en ${b.bagHours} h`)
              )
            )
          ),
          h('span', { className: 'section-label' }, 'Resumen Copiable (Sin PHI)'),
          h('pre', { className: 'instruction-box', style: 'font-size:0.82rem' }, noteText)
        )
      );
      resultsSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    return h(
      'div',
      {},
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, '☣ Infusión Continua Dividida por Horas'),
        h('h2', { style: 'margin-bottom:6px' }, 'Prorrateo de MTX + D5W + NaHCO3'),
        h('p', { className: 'text-muted', style: 'font-size:0.86rem;margin-bottom:14px' }, 'Divide automáticamente la dosis total de Methotrexate, el volumen total de D5W y calcula el NaHCO3 proporcional de cada bolsa según sus horas.'),
        h(
          'div',
          { className: 'grid-2' },
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-dose' }, 'Dosis TOTAL Methotrexate *'), fTotalDose),
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-unit' }, 'Unidad *'), fUnit),
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-conc' }, 'Conc. vial MTX (mg/mL) *'), fMtxConc),
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-d5w' }, 'Volumen TOTAL D5W (mL) *'), fTotalD5w),
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-total-hr' }, 'Horas TOTALES de infusión *'), fTotalHours),
          h('div', { className: 'field' }, h('label', { for: 'mtx-split-bicarb' }, 'NaHCO3 ordenado (mEq/L) *'), fBicarb, buildBicarbQuickChips(fBicarb))
        ),
        h(
          'div',
          { className: 'field' },
          h('label', { for: 'mtx-split-bags-input' }, 'Horas por cada bolsa (separadas por coma) *'),
          fBagSplitsText,
          splitPresets
        ),
        h(
          'details',
          { className: 'disclosure', style: 'margin-bottom:14px' },
          h('summary', {}, 'Stock NaHCO3 y Base de Cálculo'),
          h(
            'div',
            { className: 'disclosure-body grid-2' },
            h('div', { className: 'field' }, h('label', {}, 'Stock NaHCO3'), fBicarbStock),
            h('div', { className: 'field' }, h('label', {}, 'Base mEq/L'), fBaseMode)
          )
        ),
        h('button', { id: 'btn-calc-mtx-split', className: 'btn btn-primary btn-block', onClick: computeSplit }, 'Calcular Bolsas Divididas')
      ),
      resultsSlot
    );
  }

  wrap.append(
    h('div', { className: 'chip-group', style: 'margin-bottom:12px' }, btnSingle, btnSplit),
    panelSlot
  );

  setMode('single');
  return wrap;
}

function bigMetric(label, value, accent = false, sub = '') {
  return h(
    'div',
    { className: 'kv-item' },
    h('span', { className: 'kv-label' }, label),
    h('div', { className: `big-metric ${accent ? 'big-metric-accent' : ''}`, style: 'font-size:1.28rem' }, value),
    sub ? h('div', { className: 'text-muted', style: 'font-size:0.75rem;margin-top:4px' }, sub) : null
  );
}
