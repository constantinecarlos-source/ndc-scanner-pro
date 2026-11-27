/**
 * @module ui/views-library
 * Library & Tools View:
 *  - Smart Search Catalog (27+ verified home infusion monographs + live FDA search)
 *  - Manufacturer Comparator (side-by-side diff highlighting reconstitution, dilution, conc, stability differences)
 *  - Favorites & Approved Internal Protocols Manager
 *  - Local Consultation History
 */

import { h, provenanceBadge, showToast, formatLocalDate } from './components.js';
import { DRUG_LIBRARY, getMonographById, UNCONFIRMED_TEXT } from '../data/drug-library.js';
import { getFavorites, getHistory, clearHistory, getInternalProtocols, deleteInternalProtocol, getOfflineCacheMap } from '../data/storage.js';
import { openNewProtocolModal } from './views-monograph.js';
import { lookupNioshStatus } from '../core/usp-bud.js';

export function renderLibraryView(ctx, opts = {}) {
  const wrap = h('div', {});
  let activeTab = opts.tab || 'catalog';
  const bodySlot = h('div', {});

  const tabs = [
    { id: 'catalog', label: '📚 Biblioteca IV' },
    { id: 'compare', label: '⇄ Comparador' },
    { id: 'favorites', label: '★ Favoritos' },
    { id: 'protocols', label: '📋 Protocolos' },
    { id: 'history', label: '🕘 Historial' },
  ];

  const tabButtons = {};
  const tabBar = h(
    'div',
    { className: 'chip-group', style: 'margin-bottom:14px' },
    ...tabs.map((t) => {
      const btn = h('button', { className: `chip ${activeTab === t.id ? 'active' : ''}`, onClick: () => selectTab(t.id) }, t.label);
      tabButtons[t.id] = btn;
      return btn;
    })
  );

  function selectTab(id) {
    activeTab = id;
    for (const [k, btn] of Object.entries(tabButtons)) {
      btn.classList.toggle('active', k === id);
    }
    if (id === 'catalog') bodySlot.replaceChildren(buildCatalog());
    else if (id === 'compare') bodySlot.replaceChildren(buildComparator(opts.compareDrug));
    else if (id === 'favorites') bodySlot.replaceChildren(buildFavorites());
    else if (id === 'protocols') bodySlot.replaceChildren(buildProtocols());
    else if (id === 'history') bodySlot.replaceChildren(buildHistory());
  }

  function buildCatalog() {
    const filterInput = h('input', {
      id: 'library-filter',
      className: 'input',
      type: 'search',
      placeholder: 'Filtrar por genérico, marca, NDC o fabricante…',
      onInput: () => renderList(filterInput.value),
    });

    const listEl = h('div', {});

    function renderList(q = '') {
      const norm = q.toLowerCase().trim();
      const filtered = DRUG_LIBRARY.filter((d) => {
        if (!norm) return true;
        return [d.genericName, d.brandName, d.manufacturer, d.category, d.productNdc, ...(d.packageNdcs || [])]
          .join(' ')
          .toLowerCase()
          .includes(norm);
      });

      listEl.replaceChildren();
      if (!filtered.length) {
        listEl.append(
          h(
            'div',
            { className: 'card card-compact' },
            h('p', { className: 'text-muted' }, `No está en las ${DRUG_LIBRARY.length} fichas offline locales.`),
            h('button', { className: 'btn btn-primary btn-sm', onClick: () => ctx.performLookup(q) }, `Buscar "${q}" en openFDA / NIH RxNav`)
          )
        );
        return;
      }

      for (const drug of filtered) {
        const niosh = lookupNioshStatus(drug.genericName);
        listEl.append(
          h(
            'button',
            {
              className: 'drug-list-item',
              onClick: () => ctx.openMonograph(drug),
            },
            h(
              'div',
              { style: 'min-width:0' },
              h('div', { style: 'font-weight:800;font-size:1rem' }, drug.genericName),
              h('div', { className: 'text-secondary', style: 'font-size:0.84rem' }, `${drug.manufacturer} · ${drug.strength}`),
              h('div', { className: 'text-muted mono', style: 'font-size:0.78rem;margin-top:2px' }, `NDC: ${drug.packageNdcs[0] || drug.productNdc} · SPL ${drug.source.revisionDate}`)
            ),
            h(
              'div',
              { style: 'display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0' },
              h('span', { className: 'badge badge-verified' }, drug.vialType),
              niosh.status === 'HAZARDOUS' ? h('span', { className: 'badge badge-danger' }, '☣ NIOSH') : null
            )
          )
        );
      }
    }

    renderList('');

    return h(
      'div',
      {},
      h(
        'section',
        { className: 'card card-compact' },
        h('span', { className: 'section-label' }, `Biblioteca Verificada Offline (${DRUG_LIBRARY.length} presentaciones · 27 medicamentos prioritarios)`),
        h('div', { className: 'field', style: 'margin-bottom:8px' }, filterInput),
        h(
          'button',
          {
            className: 'btn btn-secondary btn-sm',
            onClick: () => {
              if (filterInput.value.trim()) ctx.performLookup(filterInput.value.trim());
            },
          },
          'Buscar cualquier otro medicamento en openFDA / RxNav ↗'
        )
      ),
      listEl
    );
  }

  function buildComparator(preselectedDrug = null) {
    let drugA = preselectedDrug || DRUG_LIBRARY[0]; // Vancomycin Meitheal
    // Default second drug to same generic different manufacturer if available!
    let drugB =
      DRUG_LIBRARY.find((d) => d.id !== drugA.id && d.genericName.toLowerCase() === drugA.genericName.toLowerCase()) ||
      DRUG_LIBRARY[1];

    const tableSlot = h('div', {});

    const selA = h(
      'select',
      {
        className: 'select',
        onChange: () => {
          drugA = getMonographById(selA.value) || drugA;
          renderDiff();
        },
      },
      ...DRUG_LIBRARY.map((d) => h('option', { value: d.id, selected: d.id === drugA.id }, `${d.genericName} · ${d.manufacturer}`))
    );

    const selB = h(
      'select',
      {
        className: 'select',
        onChange: () => {
          drugB = getMonographById(selB.value) || drugB;
          renderDiff();
        },
      },
      ...DRUG_LIBRARY.map((d) => h('option', { value: d.id, selected: d.id === drugB.id }, `${d.genericName} · ${d.manufacturer}`))
    );

    function renderDiff() {
      const rows = [
        ['Fabricante', drugA.manufacturer, drugB.manufacturer],
        ['NDC Empaque', drugA.packageNdcs?.join(', '), drugB.packageNdcs?.join(', ')],
        ['Tipo de Vial', drugA.vialTypeLabel, drugB.vialTypeLabel],
        ['Preservativos', drugA.preservative || UNCONFIRMED_TEXT, drugB.preservative || UNCONFIRMED_TEXT],
        ['Diluyente Reconstitución', drugA.reconstitution?.diluent || UNCONFIRMED_TEXT, drugB.reconstitution?.diluent || UNCONFIRMED_TEXT],
        ['Volumen Reconstitución', drugA.reconstitution?.volumeText || UNCONFIRMED_TEXT, drugB.reconstitution?.volumeText || UNCONFIRMED_TEXT],
        ['Concentración Reconstituida', drugA.reconstitution?.resultingConcentration || UNCONFIRMED_TEXT, drugB.reconstitution?.resultingConcentration || UNCONFIRMED_TEXT],
        ['Soluciones Compatibles', (drugA.dilution?.compatibleSolutions || []).join(', '), (drugB.dilution?.compatibleSolutions || []).join(', ')],
        ['Concentración Final Permitida', drugA.dilution?.allowedFinalConcentration || UNCONFIRMED_TEXT, drugB.dilution?.allowedFinalConcentration || UNCONFIRMED_TEXT],
        ['Tiempo de Infusión', drugA.administration?.infusionTime || UNCONFIRMED_TEXT, drugB.administration?.infusionTime || UNCONFIRMED_TEXT],
        ['Estabilidad Reconstituida', drugA.stability?.afterReconstitution || UNCONFIRMED_TEXT, drugB.stability?.afterReconstitution || UNCONFIRMED_TEXT],
        ['Estabilidad Diluida', drugA.stability?.afterDilution || UNCONFIRMED_TEXT, drugB.stability?.afterDilution || UNCONFIRMED_TEXT],
        ['Almacenamiento Sin Abrir', drugA.stability?.storageUnopened || UNCONFIRMED_TEXT, drugB.stability?.storageUnopened || UNCONFIRMED_TEXT],
        ['Revisión SPL', drugA.source?.revisionDate, drugB.source?.revisionDate],
      ];

      tableSlot.replaceChildren(
        h(
          'div',
          { style: 'overflow-x:auto' },
          h(
            'table',
            { className: 'compare-table' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Parámetro'), h('th', {}, `A: ${drugA.manufacturer}`), h('th', {}, `B: ${drugB.manufacturer}`))),
            h(
              'tbody',
              {},
              ...rows.map(([label, a, b]) => {
                const isDiff = String(a || '').trim() !== String(b || '').trim();
                return h(
                  'tr',
                  { className: isDiff ? 'compare-diff' : '' },
                  h('td', { style: 'font-weight:700' }, label, isDiff ? ' ⚠' : ''),
                  h('td', {}, a || UNCONFIRMED_TEXT),
                  h('td', {}, b || UNCONFIRMED_TEXT)
                );
              })
            )
          )
        )
      );
    }

    renderDiff();

    return h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, 'Comparador de Fabricantes y Presentaciones'),
      h('h2', { style: 'margin-bottom:6px' }, 'Identifica Diferencias Críticas'),
      h('p', { className: 'text-muted', style: 'font-size:0.86rem;margin-bottom:14px' }, 'Las filas resaltadas en amarillo muestran diferencias entre fabricantes (ej. EDTA en Pip/Tazo, PBP vs SDV en Ceftriaxone, concentraciones o estabilidad).'),
      h(
        'div',
        { className: 'grid-2', style: 'margin-bottom:14px' },
        h('div', { className: 'field' }, h('label', {}, 'Presentación A'), selA),
        h('div', { className: 'field' }, h('label', {}, 'Presentación B'), selB)
      ),
      tableSlot
    );
  }

  function buildFavorites() {
    const favs = getFavorites();
    const offlineMap = getOfflineCacheMap();
    if (!favs.length) {
      return h('section', { className: 'card' }, h('h2', {}, 'Sin favoritos guardados'), h('p', { className: 'text-muted' }, 'Abre cualquier ficha técnica y toca "☆ Favorito" para acceso rápido y descarga offline.'));
    }
    return h(
      'div',
      {},
      ...favs.map((f) =>
        h(
          'button',
          {
            className: 'drug-list-item',
            onClick: () => {
              const found = getMonographById(f.id) || offlineMap[f.id]?.monograph;
              if (found) ctx.openMonograph(found);
              else ctx.performLookup(f.ndc || f.genericName);
            },
          },
          h('div', {}, h('div', { style: 'font-weight:800' }, f.genericName), h('div', { className: 'text-muted', style: 'font-size:0.84rem' }, `${f.manufacturer} · NDC ${f.ndc}`)),
          h('span', { className: 'badge badge-verified' }, '★ Abrir')
        )
      )
    );
  }

  function buildProtocols() {
    const list = getInternalProtocols();
    return h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, 'Protocolos Internos de Farmacia'), h('h2', {}, 'Protocolos Aprobados')),
        h('button', { className: 'btn btn-primary btn-sm', onClick: () => openNewProtocolModal(null, () => selectTab('protocols')) }, '+ Nuevo')
      ),
      h('p', { className: 'text-muted', style: 'font-size:0.84rem;margin-bottom:14px' }, 'Cada protocolo queda estrictamente vinculado al fabricante indicado y requiere aprobación profesional y fecha de revisión.'),
      ...(list.length
        ? list.map((p) =>
            h(
              'div',
              { className: 'kv-item', style: 'margin-bottom:10px' },
              h(
                'div',
                { className: 'row-between' },
                h('strong', {}, `${p.drugName} ${p.doseValue} ${p.doseUnit} → ${p.bagVolumeMl} mL ${p.diluent}`),
                provenanceBadge('INTERNAL_VALIDATED_PROTOCOL')
              ),
              h('div', { className: 'text-secondary', style: 'font-size:0.85rem;margin-top:4px' }, `Fabricante: ${p.manufacturer}${p.ndc ? ` · NDC ${p.ndc}` : ''} · Infusión: ${p.infusionMinutes} min`),
              h('div', { className: 'text-muted', style: 'font-size:0.8rem;margin-top:4px' }, `BUD: ${p.budText} · Aprobado: ${p.approvedBy} · Rev: ${p.reviewDate}`),
              h(
                'button',
                {
                  className: 'btn btn-danger btn-sm',
                  style: 'margin-top:8px',
                  onClick: () => {
                    deleteInternalProtocol(p.id);
                    showToast('Protocolo eliminado');
                    selectTab('protocols');
                  },
                },
                'Eliminar'
              )
            )
          )
        : [h('p', { className: 'text-muted' }, 'No hay protocolos internos guardados todavía.')])
    );
  }

  function buildHistory() {
    const hist = getHistory();
    return h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h('div', {}, h('span', { className: 'section-label' }, 'Solo en este dispositivo (Cero PHI)'), h('h2', {}, 'Historial Reciente')),
        hist.length
          ? h('button', { className: 'btn btn-ghost btn-sm', onClick: () => { clearHistory(); showToast('Historial borrado'); selectTab('history'); } }, 'Limpiar')
          : null
      ),
      ...(hist.length
        ? hist.map((item) =>
            h(
              'button',
              {
                className: 'drug-list-item',
                onClick: () => {
                  const local = item.monographId ? getMonographById(item.monographId) : null;
                  if (local) ctx.openMonograph(local);
                  else ctx.performLookup(item.query);
                },
              },
              h('div', {}, h('div', { style: 'font-weight:700' }, item.title), h('div', { className: 'text-muted mono', style: 'font-size:0.8rem' }, `${item.manufacturer || item.query} · ${formatLocalDate(item.timestamp)}`)),
              h('span', { className: 'text-muted' }, '→')
            )
          )
        : [h('p', { className: 'text-muted' }, 'Aún no hay consultas registradas.')])
    );
  }

  wrap.append(tabBar, bodySlot);
  selectTab(activeTab);
  return wrap;
}
