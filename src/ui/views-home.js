/**
 * @module ui/views-home
 * Home Dashboard Screen (Samsung One UI inspired, one-handed Galaxy S25 Ultra layout).
 * Contains quick scan hero, unified smart search, and the 6 primary operational entry points:
 *  - Escanear vial
 *  - Buscar medicamento
 *  - Calculadora IV
 *  - Modo Compounding
 *  - Favoritos
 *  - Historial
 */

import { h } from './components.js';
import { getFavorites, getHistory } from '../data/storage.js';
import { DRUG_LIBRARY } from '../data/drug-library.js';

export function renderHomeView(ctx) {
  const wrap = h('div', {});

  // Smart Search Card
  const searchInput = h('input', {
    id: 'home-search-input',
    className: 'input',
    type: 'search',
    placeholder: 'NDC (ej. 71288-023-20), GTIN, genérico o fabricante…',
    autocomplete: 'off',
    onKeydown: (e) => {
      if (e.key === 'Enter' && searchInput.value.trim()) {
        ctx.performLookup(searchInput.value.trim());
      }
    },
  });

  const searchBtn = h(
    'button',
    {
      id: 'home-search-btn',
      className: 'btn btn-primary btn-block',
      onClick: () => ctx.performLookup(searchInput.value.trim()),
    },
    'Consultar Ficha Oficial'
  );

  wrap.append(
    h(
      'section',
      { className: 'card' },
      h('span', { className: 'section-label' }, 'Flujo Rápido · Farmacia IV'),
      h('h1', { style: 'margin-bottom:6px' }, 'Identifica y prepara con precisión'),
      h(
        'p',
        { className: 'text-muted', style: 'margin-bottom:14px' },
        'Escanear vial → Confirmar presentación → Consultar preparación → Calcular dosis → Copiar a CPR+ / CareTend.'
      ),
      h('div', { className: 'field', style: 'margin-bottom:10px' }, searchInput),
      h('div', { className: 'grid-2' }, searchBtn, h(
        'button',
        {
          id: 'home-scan-cta',
          className: 'btn btn-secondary btn-block',
          onClick: () => ctx.navigate('scanner', { autoStart: true }),
        },
        '📷 Escanear Vial Ahora'
      ))
    )
  );

  // 6 Primary Operational Tiles (One UI ergonomic grid)
  const favCount = getFavorites().length;
  const histCount = getHistory().length;

  const grid = h(
    'section',
    { className: 'action-grid', 'aria-label': 'Accesos rápidos principales' },
    h(
      'button',
      {
        id: 'tile-scan',
        className: 'action-tile action-tile-hero',
        onClick: () => ctx.navigate('scanner', { autoStart: true }),
      },
      h('span', { className: 'tile-icon' }, '▣'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Escanear Vial (GS1 DataMatrix / 128 / UPC / OCR)'),
        h('div', { className: 'tile-desc' }, 'Cámara en vivo con linterna, zoom, lote, expiración y foto/galería')
      )
    ),
    h(
      'button',
      {
        id: 'tile-rxvision',
        className: 'action-tile',
        onClick: () => ctx.navigate('scanner', { tab: 'rxvision' }),
      },
      h('span', { className: 'tile-icon' }, '👁'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Rx Vision (Orden Médica)'),
        h('div', { className: 'tile-desc' }, 'Foto OCR 100% local · extrae dosis, frecuencia, vía y alertas')
      )
    ),
    h(
      'button',
      {
        id: 'tile-search',
        className: 'action-tile',
        onClick: () => ctx.navigate('library', { tab: 'catalog' }),
      },
      h('span', { className: 'tile-icon' }, '🔎'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Buscar Medicamento'),
        h('div', { className: 'tile-desc' }, `${DRUG_LIBRARY.length} fichas IV verificadas + openFDA / RxNav`)
      )
    ),
    h(
      'button',
      {
        id: 'tile-calc',
        className: 'action-tile',
        onClick: () => ctx.navigate('calculator'),
      },
      h('span', { className: 'tile-icon' }, '🧮'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Calculadora IV'),
        h('div', { className: 'tile-desc' }, 'Viales, mL/h, velocidad máx., overfill y doble verificación')
      )
    ),
    h(
      'button',
      {
        id: 'tile-compounding',
        className: 'action-tile',
        onClick: () => ctx.navigate('compounding'),
      },
      h('span', { className: 'tile-icon' }, '🧪'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Modo Compounding'),
        h('div', { className: 'tile-desc' }, 'Múltiples dosis, materiales, USP <797> BUD y USP <800>')
      )
    ),
    h(
      'button',
      {
        id: 'tile-mtx',
        className: 'action-tile',
        onClick: () => ctx.navigate('calculator', { tab: 'mtx' }),
      },
      h('span', { className: 'tile-icon' }, '☣'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'MTX + Bicarbonato'),
        h('div', { className: 'tile-desc' }, 'Methotrexate + D5W + NaHCO3 (30/40 mEq/L) y bolsas por horas')
      )
    ),
    h(
      'button',
      {
        id: 'tile-timeline',
        className: 'action-tile',
        onClick: () => ctx.navigate('compounding', { tab: 'timeline' }),
      },
      h('span', { className: 'tile-icon' }, '📅'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'IV Therapy Timeline'),
        h('div', { className: 'tile-desc' }, 'Calendario visual, despachos, dosis restantes y suplidos')
      )
    ),
    h(
      'button',
      {
        id: 'tile-favorites',
        className: 'action-tile',
        onClick: () => ctx.navigate('library', { tab: 'favorites' }),
      },
      h('span', { className: 'tile-icon' }, '★'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Favoritos y Protocolos'),
        h('div', { className: 'tile-desc' }, `${favCount} guardado(s) · protocolos internos aprobados`)
      )
    ),
    h(
      'button',
      {
        id: 'tile-history',
        className: 'action-tile',
        onClick: () => ctx.navigate('library', { tab: 'history' }),
      },
      h('span', { className: 'tile-icon' }, '🕘'),
      h(
        'div',
        {},
        h('div', { className: 'tile-title' }, 'Historial'),
        h('div', { className: 'tile-desc' }, `${histCount} consulta(s) reciente(s) en este dispositivo`)
      )
    )
  );
  wrap.append(grid);

  // Quick Home Infusion Shortcuts (most frequent daily vials)
  const frequentIds = [
    'vancomycin-meitheal-1g',
    'ceftriaxone-hospira-1g',
    'cefepime-sagent-2g',
    'daptomycin-northstar-500mg',
    'ertapenem-sagent-1g',
    'meropenem-xellia-1g',
    'piptazo-wg-3375',
    'ganciclovir-pharmascience-500mg',
  ];
  const frequentChips = h(
    'div',
    { className: 'chip-group' },
    ...frequentIds
      .map((id) => DRUG_LIBRARY.find((d) => d.id === id))
      .filter(Boolean)
      .map((drug) =>
        h(
          'button',
          {
            className: 'chip',
            onClick: () => ctx.openMonograph(drug),
          },
          drug.genericName.split(' ')[0] + (drug.id.includes('ganciclovir') ? ' ☣' : '')
        )
      )
  );

  wrap.append(
    h(
      'section',
      { className: 'card card-compact' },
      h('span', { className: 'section-label' }, 'Acceso Directo · Home Infusion Frecuentes'),
      frequentChips
    )
  );

  // Clinical Safety Footer
  wrap.append(
    h(
      'div',
      { className: 'alert-box alert-warning', style: 'font-size:0.84rem' },
      'Herramienta auxiliar profesional. No almacena información de pacientes (cero PHI). No sustituye el criterio del farmacéutico ni la verificación de la etiqueta oficial y protocolos institucionales vigentes.'
    )
  );

  return wrap;
}
