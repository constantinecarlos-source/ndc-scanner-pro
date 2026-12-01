/**
 * @module ui/views-compounding
 * Specialized Multi-Dose Compounding Mode + USP <797> BUD & USP <800> NIOSH Module.
 */

import { h, copyToClipboard } from './components.js';
import { FREQUENCY_OPTIONS, generateCompoundingWorksheet } from '../core/compounding.js';
import { PIGGYBACK_SIZES_ML } from '../core/piggyback.js';
import { evaluateUsp797Bud, lookupNioshStatus, USP_797_VERSION, NIOSH_VERSION } from '../core/usp-bud.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';
import { renderTimelinePanel } from './views-timeline.js';

export function renderCompoundingView(ctx, opts = {}) {
  const wrap = h('div', {});
  let activeTab = opts.tab || 'batch';
  let selectedDrug = opts.drug || ctx.state.currentMonograph || DRUG_LIBRARY[0];

  const tabSlot = h('div', {});

  const tabBatch = h('button', { id: 'comp-tab-batch', className: `chip ${activeTab === 'batch' ? 'active' : ''}`, onClick: () => switchTab('batch') }, '🧪 Compounding');
  const tabTimeline = h('button', { id: 'comp-tab-timeline', className: `chip ${activeTab === 'timeline' ? 'active' : ''}`, onClick: () => switchTab('timeline') }, '📅 IV Timeline');
  const tabUsp = h('button', { id: 'comp-tab-usp', className: `chip ${activeTab === 'usp' ? 'active' : ''}`, onClick: () => switchTab('usp') }, '🛡 USP <797>/<800>');

  function switchTab(t) {
    activeTab = t;
    tabBatch.classList.toggle('active', t === 'batch');
    tabTimeline.classList.toggle('active', t === 'timeline');
    tabUsp.classList.toggle('active', t === 'usp');
    if (t === 'timeline') {
      tabSlot.replaceChildren(renderTimelinePanel(opts.timelinePrefill || {}));
    } else if (t === 'usp') {
      tabSlot.replaceChildren(buildUspPanel());
    } else {
      tabSlot.replaceChildren(buildBatchPanel());
    }
  }

  function buildBatchPanel() {
    const preset = selectedDrug?.calcPreset || {};
    const niosh = lookupNioshStatus(selectedDrug?.genericName);
    const outSlot = h('div', {});

    const fDrug = h(
      'select',
      {
        className: 'select',
        onChange: () => {
          selectedDrug = DRUG_LIBRARY.find((d) => d.id === fDrug.value) || selectedDrug;
          switchTab('batch');
        },
      },
      ...DRUG_LIBRARY.map((d) => h('option', { value: d.id, selected: d.id === selectedDrug?.id }, `${d.genericName} · ${d.manufacturer}`))
    );

    const fDose = h('input', { className: 'input', type: 'number', step: 'any', value: preset.doseValue ?? 1000 });
    const fUnit = h('select', { className: 'select' }, ...['mg', 'g', 'mcg', 'units', 'mL'].map((u) => h('option', { value: u, selected: u === (preset.doseUnit || 'mg') }, u)));
    const fFreq = h('select', { className: 'select' }, ...FREQUENCY_OPTIONS.map((f) => h('option', { value: f.id, selected: f.id === 'q12h' }, f.label)));
    const fDays = h('input', { className: 'input', type: 'number', min: '1', value: '7' });
    const fExplicitDoses = h('input', { className: 'input', type: 'number', min: '1', placeholder: 'Opcional: sobrescribe frecuencia × días' });
    const fVialStr = h('input', { className: 'input', type: 'number', step: 'any', value: preset.vialStrengthValue ?? 1000 });
    const fReconConc = h('input', { className: 'input', type: 'number', step: 'any', value: preset.reconstitutedConcValue ?? 50 });
    const fReconDil = h('input', { className: 'input', type: 'number', step: 'any', value: preset.reconDiluentPerVialMl ?? 20 });
    const fBag = h('select', { className: 'select' }, ...PIGGYBACK_SIZES_ML.map((sz) => h('option', { value: sz, selected: sz === (preset.nominalBagVolumeMl || 250) }, `${sz} mL`)));
    const fInfMin = h('input', { className: 'input', type: 'number', min: '1', value: preset.infusionTimeMinutes ?? 60 });

    function generateSheet() {
      const res = generateCompoundingWorksheet({
        drugName: selectedDrug.genericName,
        manufacturer: selectedDrug.manufacturer,
        ndc: selectedDrug.matchedNdc || selectedDrug.packageNdcs?.[0],
        doseValue: fDose.value,
        doseUnit: fUnit.value,
        vialStrengthValue: fVialStr.value,
        vialStrengthUnit: fUnit.value,
        reconstitutedConcValue: fReconConc.value,
        reconstitutedConcUnit: fUnit.value,
        reconDiluentPerVialMl: fReconDil.value,
        nominalBagVolumeMl: fBag.value,
        infusionTimeMinutes: fInfMin.value,
        frequencyId: fFreq.value,
        days: fDays.value,
        explicitDoses: fExplicitDoses.value ? Number(fExplicitDoses.value) : null,
        vialType: selectedDrug.vialType || 'SDV',
        reconstitutionDiluent: selectedDrug.reconstitution?.diluent,
        dilutionSolution: preset.dilutionSolution || 'NSS 0.9%',
        maxRateMgPerMin: preset.maxRateMgPerMin || null,
        labelMinInfusionMin: preset.labelMinInfusionMin || null,
        maxFinalConcMgPerMl: preset.maxFinalConcMgPerMl || null,
        isHazardousNiosh: niosh.status === 'HAZARDOUS',
        filterRequirement: selectedDrug.administration?.filterRequirement,
        protectFromLight: /obligatorio/i.test(selectedDrug.stability?.lightProtection || ''),
      });

      if (!res.ok) {
        outSlot.replaceChildren(h('div', { className: 'alert-box alert-danger' }, res.errors.join(' ')));
        return;
      }

      const ws = res.worksheet;
      const c = ws.calculation;
      const plainSummary = [
        `HOJA DE PREPARACIÓN COMPOUNDING — ${ws.drugName} (${ws.manufacturer})`,
        `NDC: ${ws.ndc || 'Confirmar'} | Dosis: ${c.dose.value} ${c.dose.unit} | Frecuencia: ${ws.frequencyLabel} | Total dosis: ${ws.numberOfDoses}`,
        `Total medicamento: ${c.courseTotals.totalDrugValue} ${c.courseTotals.totalDrugUnit} | Viales (${c.vials.vialType}): ${c.courseTotals.totalVialsForCourse ?? 'Confirmar'} | Diluyente recon.: ${c.courseTotals.totalReconDiluentMl ?? 0} mL`,
        `Extracción/dosis: ${c.reconstitution.drawVolumeMl} mL | Bolsas (${c.volume.nominalBagMl} mL): ${c.courseTotals.totalBags} | Vol. final real: ${c.volume.actualFinalVolumeMl} mL | Conc. final real: ${c.finalConcentration.actualDisplay}`,
      ].join('\n');

      outSlot.replaceChildren(
        h(
          'section',
          { className: 'card' },
          h(
            'div',
            { className: 'card-header' },
            h('div', {}, h('span', { className: 'section-label' }, 'Hoja de Preparación Generada'), h('h2', {}, `${ws.numberOfDoses} Dosis · ${ws.drugName}`)),
            h('button', { className: 'btn btn-secondary btn-sm', onClick: () => copyToClipboard(plainSummary, 'Resumen de compounding copiado') }, '📋 Copiar Hoja')
          ),
          h(
            'div',
            { className: 'kv-grid', style: 'margin-bottom:14px' },
            kvBox('Total Medicamento', `${c.courseTotals.totalDrugValue} ${c.courseTotals.totalDrugUnit}`),
            kvBox(`Total Viales (${c.vials.vialType})`, `${c.courseTotals.totalVialsForCourse ?? 'Confirmar'}`),
            kvBox('Total Diluyente Recon.', `${c.courseTotals.totalReconDiluentMl ?? 0} mL`),
            kvBox('Volumen Extraer / Dosis', `${c.reconstitution.drawVolumeMl} mL`),
            kvBox('Total Bolsas IV', `${c.courseTotals.totalBags} × ${c.volume.nominalBagMl} mL`),
            kvBox('Volumen Final Real', `${c.volume.actualFinalVolumeMl} mL`),
            kvBox('Concentración Final Real', c.finalConcentration.actualDisplay || 'N/A'),
            kvBox('Velocidad Bomba', `${c.infusion.rateActualMlPerHr} mL/h`)
          ),
          h('h3', { style: 'margin:14px 0 8px' }, 'Lista de Verificación de Materiales'),
          h(
            'div',
            {},
            ...ws.checklist.map((item) =>
              h(
                'label',
                { className: 'checklist-row', style: 'cursor:pointer' },
                h('input', { type: 'checkbox' }),
                h('div', {}, h('div', { style: 'font-weight:700;font-size:0.92rem' }, `${item.category}: ${item.item}`), h('div', { className: 'text-muted', style: 'font-size:0.84rem' }, `Cantidad: ${item.quantity}`))
              )
            )
          ),
          h('h3', { style: 'margin:16px 0 8px' }, 'Advertencias Aplicables'),
          ...ws.warnings.map((w) => h('div', { className: 'alert-box alert-warning', style: 'font-size:0.88rem' }, w))
        )
      );
    }

    return h(
      'div',
      {},
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, 'Modo Compounding · Múltiples Dosis'),
        h('h1', { style: 'margin-bottom:8px' }, 'Preparación por Lote'),
        niosh.status === 'HAZARDOUS'
          ? h('div', { className: 'alert-box alert-danger' }, `☣ ${selectedDrug.genericName} está listado en ${niosh.table}. Preparar exclusivamente bajo USP <800>.`)
          : null,
        h('div', { className: 'field' }, h('label', {}, 'Medicamento y Presentación'), fDrug),
        h(
          'div',
          { className: 'grid-2' },
          h('div', { className: 'field' }, h('label', {}, 'Dosis prescrita'), fDose),
          h('div', { className: 'field' }, h('label', {}, 'Unidad'), fUnit),
          h('div', { className: 'field' }, h('label', {}, 'Frecuencia'), fFreq),
          h('div', { className: 'field' }, h('label', {}, 'Número de días'), fDays),
          h('div', { className: 'field' }, h('label', {}, 'Dosis exactas a preparar (opcional)'), fExplicitDoses),
          h('div', { className: 'field' }, h('label', {}, 'Potencia por vial'), fVialStr),
          h('div', { className: 'field' }, h('label', {}, 'Concentración reconstituida'), fReconConc),
          h('div', { className: 'field' }, h('label', {}, 'Diluyente reconstitución (mL/vial)'), fReconDil),
          h('div', { className: 'field' }, h('label', {}, 'Tamaño Piggyback'), fBag),
          h('div', { className: 'field' }, h('label', {}, 'Tiempo de infusión (min)'), fInfMin)
        ),
        h('button', { id: 'btn-generate-batch', className: 'btn btn-primary btn-block', onClick: generateSheet }, 'Generar Hoja de Compounding y Materiales')
      ),
      outSlot
    );
  }

  function buildUspPanel() {
    const outSlot = h('div', {});
    const nioshOut = h('div', {});

    const fCat = h(
      'select',
      { className: 'select' },
      h('option', { value: '' }, '— Seleccionar Categoría USP <797> —'),
      h('option', { value: 'cat1' }, 'Categoría 1 (PEC ISO 5 en SCA no clasificada)'),
      h('option', { value: 'cat2' }, 'Categoría 2 (PEC ISO 5 en Sala Limpia ISO 7 / ISO 8)'),
      h('option', { value: 'cat3' }, 'Categoría 3 (Controles ampliados + USP <71>/<85> + estabilidad validada)')
    );

    const fMethod = h(
      'select',
      { className: 'select' },
      h('option', { value: '' }, '— Seleccionar Técnica y Pruebas —'),
      h('option', { value: 'sterile_aseptic_notest' }, 'Aséptica · Solo componentes estériles · Sin prueba de esterilidad'),
      h('option', { value: 'nonsterile_aseptic_notest' }, 'Aséptica · Con componente(s) no estériles · Sin prueba de esterilidad'),
      h('option', { value: 'terminal_notest' }, 'Esterilización terminal · Sin prueba de esterilidad'),
      h('option', { value: 'aseptic_tested' }, 'Aséptica · CON prueba de esterilidad USP <71> aprobada'),
      h('option', { value: 'terminal_tested' }, 'Esterilización terminal · CON prueba de esterilidad USP <71> aprobada')
    );

    const fStorage = h(
      'select',
      { className: 'select' },
      h('option', { value: '' }, '— Condición de Almacenamiento —'),
      h('option', { value: 'crt' }, 'Temperatura ambiente controlada (20°C–25°C)'),
      h('option', { value: 'refrig' }, 'Refrigerado (2°C–8°C)'),
      h('option', { value: 'frozen' }, 'Congelado (-25°C a -10°C)')
    );

    const fPhysHours = h('input', {
      className: 'input',
      type: 'number',
      min: '0',
      placeholder: 'Ej. 336 (14 días) o 24 — dejar vacío si no confirmada',
      value: selectedDrug?.stability?.physicochemicalHoursRefrig ?? '',
    });

    const fInstHours = h('input', { className: 'input', type: 'number', min: '0', placeholder: 'Tope máximo por política institucional (opcional)' });
    const fCat3Valid = h('input', { type: 'checkbox' });

    function evalBud() {
      const res = evaluateUsp797Bud({
        category: fCat.value,
        prepMethod: fMethod.value,
        storageCondition: fStorage.value,
        physicochemicalStabilityHours: fPhysHours.value === '' ? null : Number(fPhysHours.value),
        institutionalPolicyMaxHours: fInstHours.value === '' ? null : Number(fInstHours.value),
        hasValidatedStabilityStudy: fCat3Valid.checked,
      });

      if (!res.determined) {
        outSlot.replaceChildren(
          h(
            'div',
            { className: 'alert-box alert-warning' },
            h('strong', {}, 'BUD requiere determinación profesional: '),
            res.message,
            res.microbiologicalLimitDisplay ? h('div', { style: 'margin-top:6px;font-weight:700' }, `Límite microbiológico USP <797>: ${res.microbiologicalLimitDisplay}`) : null,
            res.missingParameters?.length ? h('div', { style: 'margin-top:6px;font-size:0.85rem' }, `Faltan: ${res.missingParameters.join(' · ')}`) : null
          )
        );
        return;
      }

      outSlot.replaceChildren(
        h(
          'div',
          { className: 'alert-box alert-ok' },
          h('div', { className: 'big-metric', style: 'font-size:1.35rem;margin-bottom:6px' }, `BUD Máximo de Referencia: ${res.assignedMaxBudDisplay}`),
          h('div', { style: 'font-weight:700;margin-bottom:6px' }, `Factor limitante: ${res.limitingFactor}`),
          h('div', { style: 'font-size:0.86rem;margin-bottom:6px' }, `Límite microbiológico USP <797>: ${res.microbiologicalLimitDisplay} · Estabilidad fisicoquímica ingresada: ${res.physicochemicalLimitDisplay}`),
          h('div', { style: 'font-size:0.82rem' }, res.mandatoryNotice)
        )
      );
    }

    // NIOSH 2024 Hazardous Drug Checker
    const fNioshQuery = h('input', { className: 'input', placeholder: 'Ej. Ganciclovir, Vancomycin, Voriconazole, Methotrexate…', value: selectedDrug?.genericName || '' });
    function runNioshCheck() {
      const r = lookupNioshStatus(fNioshQuery.value);
      const cls = r.status === 'HAZARDOUS' ? 'alert-danger' : r.status === 'NOT_LISTED' ? 'alert-ok' : 'alert-warning';
      nioshOut.replaceChildren(
        h(
          'div',
          { className: `alert-box ${cls}` },
          h('div', { style: 'font-weight:800;margin-bottom:4px' }, r.table || 'Estado no confirmado en tabla local'),
          r.category ? h('div', { style: 'margin-bottom:4px' }, r.category) : null,
          h('div', { style: 'font-size:0.88rem;margin-bottom:4px' }, r.usp800Requirements),
          h('div', { className: 'text-muted', style: 'font-size:0.78rem' }, `Fuente: ${r.source}`)
        )
      );
    }
    runNioshCheck();

    return h(
      'div',
      {},
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, USP_797_VERSION),
        h('h2', { style: 'margin-bottom:8px' }, 'Evaluador de BUD · USP <797>'),
        h('p', { className: 'text-muted', style: 'font-size:0.86rem' }, 'Diferencia estrictamente: estabilidad fisicoquímica, estabilidad microbiológica, BUD de preparación estéril y fecha de expiración comercial.'),
        h(
          'div',
          { className: 'grid-2' },
          h('div', { className: 'field' }, h('label', {}, 'Categoría CSP *'), fCat),
          h('div', { className: 'field' }, h('label', {}, 'Técnica y Componentes *'), fMethod),
          h('div', { className: 'field' }, h('label', {}, 'Almacenamiento *'), fStorage),
          h('div', { className: 'field' }, h('label', {}, 'Estabilidad Fisicoquímica Documentada (horas)'), fPhysHours),
          h('div', { className: 'field' }, h('label', {}, 'Tope Política Institucional (horas, opcional)'), fInstHours)
        ),
        h('label', { className: 'checklist-row', style: 'border:none;padding-top:0;cursor:pointer' }, fCat3Valid, h('span', { style: 'font-size:0.88rem' }, 'Estudios de estabilidad validados específicos para Categoría 3 disponibles')),
        h('button', { id: 'btn-eval-bud', className: 'btn btn-primary btn-block', onClick: evalBud }, 'Evaluar Límite BUD USP <797>'),
        h('div', { style: 'margin-top:12px' }, outSlot)
      ),
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, `USP <800> · ${NIOSH_VERSION}`),
        h('h2', { style: 'margin-bottom:8px' }, 'Verificador de Medicamentos Peligrosos (NIOSH)'),
        h('div', { className: 'field' }, h('label', {}, 'Nombre genérico del medicamento'), fNioshQuery),
        h('button', { className: 'btn btn-secondary btn-sm', style: 'margin-bottom:12px', onClick: runNioshCheck }, 'Verificar Estado NIOSH 2024'),
        nioshOut
      )
    );
  }

  wrap.append(
    h('div', { className: 'chip-group', style: 'margin-bottom:14px' }, tabBatch, tabTimeline, tabUsp),
    tabSlot
  );

  switchTab(activeTab);
  return wrap;
}

function kvBox(label, val) {
  return h('div', { className: 'kv-item' }, h('span', { className: 'kv-label' }, label), h('span', { className: 'kv-value' }, val));
}
