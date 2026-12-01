/**
 * @module ui/views-timeline
 * IV Therapy Timeline — Visual Home Infusion Calendar, Refill/Dispatch Planner & Supplies Calculator.
 *
 * ZERO PHI: No patient names, DOB, or MRN stored or accepted. Runs 100% locally in-memory.
 */

import { h, copyToClipboard } from './components.js';
import {
  TIMELINE_FREQUENCIES,
  DELIVERY_SYSTEMS,
  LINE_TYPES,
  calculateIvTimeline,
  formatIsoDateEs,
  formatTimelineSummary,
} from '../core/iv-timeline.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';

function todayIsoLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function renderTimelinePanel(prefill = {}) {
  const wrap = h('div', { id: 'iv-timeline-panel' });
  const resultsSlot = h('div', { id: 'timeline-results-slot' });

  const fDrugPreset = h(
    'select',
    {
      id: 'tl-drug-preset',
      className: 'select',
      onChange: () => {
        const found = DRUG_LIBRARY.find((d) => d.id === fDrugPreset.value);
        if (found) {
          fDrugName.value = found.genericName;
          if (found.calcPreset?.doseValue && found.calcPreset?.doseUnit) {
            fDoseDisplay.value = `${found.calcPreset.doseValue} ${found.calcPreset.doseUnit}`;
          }
          const refrigH = found.stability?.physicochemicalHoursRefrig;
          if (refrigH && refrigH >= 24) {
            fBudDays.value = String(Math.min(14, Math.floor(refrigH / 24)));
          }
        }
      },
    },
    h('option', { value: '' }, '— Seleccionar de biblioteca o escribir abajo —'),
    ...DRUG_LIBRARY.map((d) =>
      h('option', { value: d.id }, `${d.genericName} · ${d.manufacturer}`)
    )
  );

  const fDrugName = h('input', {
    id: 'tl-drug-name',
    className: 'input',
    value: prefill.drugName || 'Vancomycin Hydrochloride',
    placeholder: 'Ej. Vancomycin, Ceftriaxone, Ertapenem…',
  });

  const fDoseDisplay = h('input', {
    id: 'tl-dose-display',
    className: 'input',
    value: prefill.doseDisplay || '1 g',
    placeholder: 'Ej. 1 g, 2 g, 500 mg',
  });

  const fStartDate = h('input', {
    id: 'tl-start-date',
    className: 'input',
    type: 'date',
    value: prefill.startDate || todayIsoLocal(),
  });

  const fStartTime = h('input', {
    id: 'tl-start-time',
    className: 'input',
    type: 'time',
    value: prefill.startTime || '08:00',
  });

  const defaultFreq = prefill.frequencyId || 'q12h';
  const fFreq = h(
    'select',
    { id: 'tl-freq', className: 'select' },
    ...TIMELINE_FREQUENCIES.map((f) =>
      h('option', { value: f.id, selected: f.id === defaultFreq }, f.label)
    )
  );

  const fDurMode = h(
    'select',
    {
      id: 'tl-dur-mode',
      className: 'select',
      onChange: () => {
        const isDoses = fDurMode.value === 'doses';
        durLabel.textContent = isDoses ? 'Total de dosis prescritas *' : 'Duración del tratamiento (días) *';
        fDurValue.placeholder = isDoses ? 'Ej. 28 dosis' : 'Ej. 14, 28, 42 días';
        durChipsWrap.hidden = isDoses;
      },
    },
    h('option', { value: 'days', selected: true }, 'Por días de tratamiento'),
    h('option', { value: 'doses' }, 'Por cantidad total de dosis')
  );

  const durLabel = h('label', { for: 'tl-dur-value' }, 'Duración del tratamiento (días) *');
  const fDurValue = h('input', {
    id: 'tl-dur-value',
    className: 'input',
    type: 'number',
    min: '1',
    step: '1',
    inputmode: 'numeric',
    value: String(prefill.totalDays || 14),
  });

  const durChipsWrap = h(
    'div',
    { className: 'chip-group', style: 'margin-top:6px' },
    ...[7, 14, 21, 28, 42].map((d) =>
      h(
        'button',
        {
          type: 'button',
          className: 'chip',
          style: 'min-height:32px;padding:4px 10px;font-size:0.78rem',
          onClick: () => {
            fDurValue.value = String(d);
          },
        },
        `${d} d`
      )
    )
  );

  const fAlreadyGiven = h('input', {
    id: 'tl-given',
    className: 'input',
    type: 'number',
    min: '0',
    step: '1',
    inputmode: 'numeric',
    value: String(prefill.dosesAlreadyGiven ?? 0),
    placeholder: 'Ej. 0 (o dosis recibidas en hospital)',
  });

  const fCycleDays = h('input', {
    id: 'tl-cycle-days',
    className: 'input',
    type: 'number',
    min: '1',
    step: '1',
    inputmode: 'numeric',
    value: String(prefill.dispenseCycleDays ?? 7),
  });

  const cycleChips = h(
    'div',
    { className: 'chip-group', style: 'margin-top:6px' },
    ...[3, 4, 7, 14].map((c) =>
      h(
        'button',
        {
          type: 'button',
          className: 'chip',
          style: 'min-height:32px;padding:4px 10px;font-size:0.78rem',
          onClick: () => {
            fCycleDays.value = String(c);
          },
        },
        `${c} d`
      )
    )
  );

  const fBudDays = h('input', {
    id: 'tl-bud-days',
    className: 'input',
    type: 'number',
    min: '1',
    step: '1',
    inputmode: 'numeric',
    value: prefill.budDays ? String(prefill.budDays) : '',
    placeholder: 'Ej. 7, 9, 10 (opcional USP <797>)',
  });

  const fLeadDays = h('input', {
    id: 'tl-lead-days',
    className: 'input',
    type: 'number',
    min: '0',
    max: '7',
    step: '1',
    value: '1',
  });

  const fSystem = h(
    'select',
    { id: 'tl-system', className: 'select' },
    ...DELIVERY_SYSTEMS.map((s) => h('option', { value: s.id }, s.label))
  );

  const fLine = h(
    'select',
    { id: 'tl-line', className: 'select' },
    ...LINE_TYPES.map((l) => h('option', { value: l.id }, l.label))
  );

  const fVialsPerDose = h('input', {
    id: 'tl-vials-per-dose',
    className: 'input',
    type: 'number',
    min: '1',
    step: '1',
    value: '1',
  });

  function computeTimeline() {
    const isDoses = fDurMode.value === 'doses';
    const out = calculateIvTimeline({
      drugName: fDrugName.value,
      doseDisplay: fDoseDisplay.value,
      startDate: fStartDate.value,
      startTime: fStartTime.value,
      frequencyId: fFreq.value,
      durationMode: fDurMode.value,
      totalDays: isDoses ? undefined : Number(fDurValue.value),
      totalDoses: isDoses ? Number(fDurValue.value) : undefined,
      dosesAlreadyGiven: Number(fAlreadyGiven.value || 0),
      dispenseCycleDays: Number(fCycleDays.value || 7),
      budDays: fBudDays.value === '' ? null : Number(fBudDays.value),
      deliveryLeadDays: Number(fLeadDays.value || 0),
      deliverySystem: fSystem.value,
      lineType: fLine.value,
      vialsPerDose: Number(fVialsPerDose.value || 1),
    });

    if (!out.ok) {
      resultsSlot.replaceChildren(h('div', { className: 'alert-box alert-danger' }, out.errors.join(' ')));
      return;
    }

    const tl = out.timeline;
    const sup = tl.totalRemainingSupplies;
    const summaryText = formatTimelineSummary(tl);
    const nextDispatch = tl.dispatches[0] || null;

    // 1. Overview & Progress Card
    const overviewCard = h(
      'section',
      { id: 'tl-overview-card', className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          {},
          h('span', { className: 'section-label' }, 'Resumen del Plan de Infusión'),
          h('h2', {}, `${tl.drugName}${tl.doseDisplay ? ` · ${tl.doseDisplay}` : ''}`)
        ),
        h(
          'button',
          {
            id: 'btn-copy-timeline',
            className: 'btn btn-secondary btn-sm',
            onClick: () => copyToClipboard(summaryText, 'Plan de terapia (sin PHI) copiado ✓'),
          },
          '📋 Copiar Plan'
        )
      ),
      ...out.alerts.map((a) =>
        h(
          'div',
          {
            className: `alert-box ${a.severity === 'warning' ? 'alert-warning' : 'alert-protocol'}`,
            style: 'font-size:0.84rem;margin-bottom:10px',
          },
          a.message
        )
      ),
      h(
        'div',
        { style: 'margin-bottom:14px' },
        h(
          'div',
          { className: 'row-between', style: 'font-size:0.84rem;font-weight:700' },
          h('span', {}, `Progreso: ${tl.dosesCompleted} de ${tl.totalDoses} dosis (${tl.percentComplete}%)`),
          h('span', { style: 'color:var(--accent)' }, `Restantes: ${tl.dosesRemaining} dosis`)
        ),
        h(
          'div',
          { className: 'timeline-progress-track' },
          h('div', { className: 'timeline-progress-fill', style: `width:${tl.percentComplete}%` })
        )
      ),
      h(
        'div',
        { className: 'kv-grid' },
        metricTile('Inicio de Terapia', formatIsoDateEs(tl.startDate), false, `1ra dosis: ${tl.startTime}`),
        metricTile('Última Dosis / Fin', formatIsoDateEs(tl.endDate), true, `Última dosis: ${tl.lastDoseTime} · ${tl.therapySpanDays} día(s)`),
        metricTile('Dosis Restantes', `${tl.dosesRemaining} dosis`, true, `${tl.remainingSpanDays} día(s) restantes · ${tl.frequencyId}`),
        metricTile(
          'Próximo Despacho',
          nextDispatch ? formatIsoDateEs(nextDispatch.recommendedDeliveryDate) : 'Completado',
          false,
          nextDispatch
            ? `Despacho #1 · ${nextDispatch.doseCount} dosis (${tl.dispatches.length} despacho(s) total)`
            : 'Sin despachos pendientes'
        )
      )
    );

    // 2. Visual Calendar Card
    const calendarCard = h(
      'section',
      { id: 'tl-calendar-card', className: 'card' },
      h('span', { className: 'section-label' }, 'Calendario Visual de Infusión (Dom–Sáb)'),
      h('h2', { style: 'margin-bottom:10px' }, 'Vista Mensual de Dosis y Despachos'),
      h(
        'div',
        { className: 'cal-legend' },
        legendItem('var(--accent)', 'Inicio / Fin'),
        legendItem('rgba(20, 184, 166, 0.28)', 'Día activo (#d = dosis)'),
        legendItem('var(--bg-surface-elevated)', 'Completado'),
        h('span', { className: 'cal-legend-item' }, '🚚 Entrega/Despacho'),
        h('span', { className: 'cal-legend-item' }, '🩹 Curación semanal')
      ),
      ...tl.calendarMonths.map((month) => renderMonthGrid(month))
    );

    // 3. Home Infusion Dispatches / Refills Card
    const dispatchesCard = h(
      'section',
      { id: 'tl-dispatches-card', className: 'card' },
      h('span', { className: 'section-label' }, `Próximos Despachos · Ciclo ${tl.effectiveCycleDays} Día(s)`),
      h('h2', { style: 'margin-bottom:10px' }, `Calendario de Entregas (${tl.dispatches.length} Despacho(s))`),
      tl.dispatches.length === 0
        ? h('div', { className: 'alert-box alert-ok' }, '✓ Todas las dosis del tratamiento ya fueron completadas.')
        : h(
            'div',
            {},
            ...tl.dispatches.map((d) =>
              h(
                'div',
                { className: 'card card-compact', style: 'background:var(--bg-subtle);margin-bottom:10px' },
                h(
                  'div',
                  { className: 'row-between', style: 'margin-bottom:6px' },
                  h('h3', {}, `🚚 Despacho #${d.dispatchNumber} — Entrega: ${formatIsoDateEs(d.recommendedDeliveryDate)}`),
                  h('span', { className: 'badge badge-verified' }, `${d.doseCount} dosis`)
                ),
                h(
                  'div',
                  { className: 'text-secondary', style: 'font-size:0.84rem;margin-bottom:4px' },
                  `Cubre: ${formatIsoDateEs(d.startDate)} al ${formatIsoDateEs(d.endDate)} (${d.spanDays} día(s) · Dosis #${d.firstDoseNumber}–#${d.lastDoseNumber})`
                ),
                d.sundayAdjusted
                  ? h('div', { className: 'text-muted', style: 'font-size:0.78rem;color:var(--warn-fg);margin-bottom:4px' }, '⚠ Fecha ajustada desde domingo → confirmar entrega sábado o viernes.')
                  : null,
                h(
                  'div',
                  { className: 'text-muted', style: 'font-size:0.8rem' },
                  `Suplidos del despacho: ${d.supplies.deliveryUnits} ${d.supplies.deliveryUnitLabel} · ${d.supplies.vials} vial(es) · ${d.supplies.nsFlushes} NS flushes${d.supplies.heparinFlushes ? ` · ${d.supplies.heparinFlushes} Heparin` : ''}${d.supplies.tubingSets ? ` · ${d.supplies.tubingSets} sets IV` : ''} · ${d.supplies.dressingKits} kit(s) curación`
                )
              )
            )
          )
    );

    // 4. Total Remaining Materials / Supplies Card
    const supplyRows = [
      { title: `Dispositivos / Bolsas (${sup.deliveryUnitLabel})`, qty: `${sup.deliveryUnits} unidad(es)` },
      { title: `Viales de ${tl.drugName}`, qty: `${sup.vials} vial(es) (confirmar SDV vs MDV)` },
      { title: 'Sets de administración IV (Tubing)', qty: `${sup.tubingSets} set(s) · ${sup.tubingNote}` },
      { title: 'Jeringas de lavado Salina NS 0.9% (10 mL)', qty: `${sup.nsFlushes} jeringas (2 por dosis: pre y post)` },
      ...(sup.heparinFlushes > 0
        ? [{ title: 'Jeringas Heparin Lock (según tipo de catéter)', qty: `${sup.heparinFlushes} jeringas (1 por dosis · confirmar si catéter es valvulado)` }]
        : []),
      { title: 'Alcohol Pads 70% y Tapones desinfectantes (Curos/SwabCaps)', qty: `${sup.alcoholPads} alcohol pads · ${sup.disinfectingCaps} tapones` },
      { title: 'Kits de curación de línea semanal', qty: `${sup.dressingKits} kit(s) (1 cada 7 días)` },
      ...(sup.huberNeedles > 0
        ? [{ title: 'Agujas Huber para Port-a-Cath', qty: `${sup.huberNeedles} aguja(s) (cambio cada 7 días)` }]
        : []),
      ...(sup.caddBatteries > 0
        ? [{ title: 'Baterías de repuesto para bomba CADD', qty: `${sup.caddBatteries} baterías` }]
        : []),
    ];

    const suppliesCard = h(
      'section',
      { id: 'tl-supplies-card', className: 'card' },
      h('span', { className: 'section-label' }, 'Lista de Materiales · Home Infusion'),
      h('h2', { style: 'margin-bottom:8px' }, 'Suplidos Totales Restantes'),
      h(
        'div',
        {},
        ...supplyRows.map((row) =>
          h(
            'label',
            { className: 'checklist-row', style: 'cursor:pointer' },
            h('input', { type: 'checkbox' }),
            h(
              'div',
              {},
              h('div', { style: 'font-weight:700;font-size:0.9rem' }, row.title),
              h('div', { className: 'text-muted', style: 'font-size:0.82rem' }, row.qty)
            )
          )
        )
      ),
      h(
        'details',
        { className: 'disclosure', style: 'margin-top:12px' },
        h('summary', {}, 'Ver Resumen Copiable Completo (Sin PHI)'),
        h('div', { className: 'disclosure-body' }, h('pre', { className: 'instruction-box', style: 'font-size:0.8rem' }, summaryText))
      )
    );

    resultsSlot.replaceChildren(overviewCard, calendarCard, dispatchesCard, suppliesCard);
  }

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
          h('span', { className: 'section-label' }, '📅 Home Infusion · Planificador Visual'),
          h('h1', {}, 'IV Therapy Timeline')
        ),
        h('span', { className: 'badge badge-verified' }, 'Cero PHI')
      ),
      h(
        'div',
        { className: 'alert-box alert-warning', style: 'font-size:0.83rem;margin-bottom:12px' },
        '🔒 Planificación local sin PHI: no ingreses nombres, DOB ni MRN. Si se utiliza con datos reales de pacientes, debe hacerse en un entorno institucional autorizado (ej. CPR+ / CareTend).'
      ),
      h('div', { className: 'field' }, h('label', { for: 'tl-drug-preset' }, 'Autocompletar desde biblioteca (opcional)'), fDrugPreset),
      h(
        'div',
        { className: 'grid-2' },
        h('div', { className: 'field' }, h('label', { for: 'tl-drug-name' }, 'Medicamento *'), fDrugName),
        h('div', { className: 'field' }, h('label', { for: 'tl-dose-display' }, 'Dosis (referencia)'), fDoseDisplay),
        h('div', { className: 'field' }, h('label', { for: 'tl-start-date' }, 'Fecha de inicio *'), fStartDate),
        h('div', { className: 'field' }, h('label', { for: 'tl-start-time' }, 'Hora 1ra dosis'), fStartTime),
        h('div', { className: 'field' }, h('label', { for: 'tl-freq' }, 'Frecuencia *'), fFreq),
        h('div', { className: 'field' }, h('label', { for: 'tl-dur-mode' }, 'Calcular duración por'), fDurMode),
        h('div', { className: 'field' }, durLabel, fDurValue, durChipsWrap),
        h('div', { className: 'field' }, h('label', { for: 'tl-given' }, 'Dosis ya administradas'), fAlreadyGiven),
        h('div', { className: 'field' }, h('label', { for: 'tl-cycle-days' }, 'Ciclo de despacho (días) *'), fCycleDays, cycleChips),
        h('div', { className: 'field' }, h('label', { for: 'tl-bud-days' }, 'Límite BUD USP <797> (días)'), fBudDays)
      ),
      h(
        'details',
        { className: 'disclosure', style: 'margin-bottom:14px' },
        h('summary', {}, 'Dispositivo de Infusión, Acceso Venoso, Viales y Logística'),
        h(
          'div',
          { className: 'disclosure-body grid-2' },
          h('div', { className: 'field' }, h('label', { for: 'tl-system' }, 'Sistema de infusión'), fSystem),
          h('div', { className: 'field' }, h('label', { for: 'tl-line' }, 'Acceso venoso / Catéter'), fLine),
          h('div', { className: 'field' }, h('label', { for: 'tl-vials-per-dose' }, 'Viales por dosis'), fVialsPerDose),
          h('div', { className: 'field' }, h('label', { for: 'tl-lead-days' }, 'Anticipación de entrega (días)'), fLeadDays)
        )
      ),
      h(
        'button',
        { id: 'btn-calc-timeline', className: 'btn btn-primary btn-block', onClick: computeTimeline },
        '📅 Calcular Calendario, Despachos y Materiales'
      )
    ),
    resultsSlot
  );

  // Auto-calculate on first load so calendar is immediately visible & useful!
  setTimeout(() => computeTimeline(), 20);

  return wrap;
}

function renderMonthGrid(month) {
  return h(
    'div',
    { className: 'cal-month' },
    h('div', { className: 'cal-month-title' }, month.title),
    h(
      'div',
      { className: 'cal-grid' },
      ...month.weekdays.map((wd) => h('div', { className: 'cal-weekday' }, wd)),
      ...month.cells.map((c) => {
        if (c.empty) return h('div', { className: 'cal-cell cal-cell-empty' });
        const classes = ['cal-cell'];
        if (c.inTherapy) classes.push('cal-cell-active');
        if (c.allCompleted) classes.push('cal-cell-done');
        if (c.isStart) classes.push('cal-cell-start');
        if (c.isEnd) classes.push('cal-cell-end');
        if (c.isDeliveryDay) classes.push('cal-cell-delivery');

        const markers = [];
        if (c.isDeliveryDay) markers.push('🚚');
        if (c.isDressingDay) markers.push('🩹');

        return h(
          'div',
          {
            className: classes.join(' '),
            title: `${c.iso}${c.dosesCount ? ` · ${c.dosesCount} dosis` : ''}${c.isDeliveryDay ? ' · Entrega/Despacho' : ''}`,
          },
          h('span', { className: 'cal-day-num' }, String(c.day)),
          c.dosesCount > 0 ? h('span', { className: 'cal-dose-tag' }, `${c.dosesCount}d`) : null,
          markers.length ? h('div', { className: 'cal-markers' }, markers.join('')) : null
        );
      })
    )
  );
}

function legendItem(bg, text) {
  return h(
    'span',
    { className: 'cal-legend-item' },
    h('span', { className: 'cal-swatch', style: `background:${bg}` }),
    text
  );
}

function metricTile(label, value, accent = false, sub = '') {
  return h(
    'div',
    { className: 'kv-item' },
    h('span', { className: 'kv-label' }, label),
    h('div', { className: `big-metric ${accent ? 'big-metric-accent' : ''}`, style: 'font-size:1.12rem' }, value),
    sub ? h('div', { className: 'text-muted', style: 'font-size:0.75rem;margin-top:4px' }, sub) : null
  );
}
