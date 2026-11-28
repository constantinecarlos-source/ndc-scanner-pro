/**
 * @module app
 * Main Application Orchestrator for NDC Scanner Pro — IV Pharmacy (v2.0.0).
 */

import { h, showToast } from './ui/components.js';
import { renderHomeView } from './ui/views-home.js';
import { renderScannerView, stopActiveCamera } from './ui/views-scanner.js';
import { renderMonographView, renderDisambiguationView } from './ui/views-monograph.js';
import { renderCalculatorView } from './ui/views-calculator.js';
import { renderCompoundingView } from './ui/views-compounding.js';
import { renderLibraryView } from './ui/views-library.js';
import { resolveDrugQuery } from './data/api-client.js';
import { addHistoryItem, getSettings, saveSettings } from './data/storage.js';

export const APP_VERSION = '2.2.0';

const state = {
  route: 'home',
  currentMonograph: null,
  lastScanContext: null,
  deferredInstallPrompt: null,
  lookupBusy: false,
};

const outlet = () => document.getElementById('app-main');
const bannerSlot = () => document.getElementById('app-status-banner');

const ctx = {
  state,

  navigate(route, opts = {}) {
    stopActiveCamera();
    state.route = route;
    updateBottomNav(route);
    window.scrollTo({ top: 0, behavior: 'instant' });

    const root = outlet();
    if (!root) return;

    if (route === 'home') {
      root.replaceChildren(renderHomeView(ctx));
    } else if (route === 'scanner') {
      root.replaceChildren(renderScannerView(ctx, opts));
    } else if (route === 'monograph') {
      root.replaceChildren(renderMonographView(ctx, opts.monograph || state.currentMonograph, opts.scanContext || state.lastScanContext));
    } else if (route === 'calculator') {
      root.replaceChildren(renderCalculatorView(ctx, opts));
    } else if (route === 'compounding') {
      root.replaceChildren(renderCompoundingView(ctx, opts));
    } else if (route === 'library') {
      root.replaceChildren(renderLibraryView(ctx, opts));
    }
  },

  openMonograph(monograph, scanContext = null) {
    state.currentMonograph = monograph;
    state.lastScanContext = scanContext;
    addHistoryItem({
      id: monograph.id,
      query: monograph.matchedNdc || monograph.packageNdcs?.[0] || monograph.genericName,
      title: monograph.genericName,
      manufacturer: monograph.manufacturer,
      ndc: monograph.matchedNdc || monograph.packageNdcs?.[0] || '',
      monographId: monograph.id,
    });
    ctx.navigate('monograph', { monograph, scanContext });
  },

  openCalculatorWith(monograph, overrides = {}) {
    state.currentMonograph = monograph;
    ctx.navigate('calculator', { monograph, overrides });
  },

  openCompoundingWith(monograph) {
    state.currentMonograph = monograph;
    ctx.navigate('compounding', { tab: 'batch', drug: monograph });
  },

  openComparatorWith(monograph) {
    ctx.navigate('library', { tab: 'compare', compareDrug: monograph });
  },

  async performLookup(query, options = {}) {
    if (!query || state.lookupBusy) return;
    state.lookupBusy = true;
    const root = outlet();

    // Non-blocking loading state (never freezes!)
    root.replaceChildren(
      h(
        'section',
        { className: 'card' },
        h('span', { className: 'section-label' }, 'Consulta Oficial en Progreso'),
        h('h2', { style: 'margin-bottom:8px' }, `Consultando: ${query}`),
        h('p', { className: 'text-muted' }, 'Verificando biblioteca local, openFDA SPL, NIH RxNav y Directorio NDC de la FDA…')
      )
    );

    try {
      const res = await resolveDrugQuery(query, options);

      if (res.requiresDisambiguation && res.ambiguousCandidates?.length) {
        updateBottomNav('home');
        root.replaceChildren(renderDisambiguationView(ctx, res));
        return;
      }

      if (res.ok && res.monographs.length === 1) {
        ctx.openMonograph(res.monographs[0], res);
        return;
      }

      if (res.ok && res.monographs.length > 1) {
        // Multiple products matched (e.g. text search or multi-manufacturer): let technician confirm presentation!
        updateBottomNav('library');
        root.replaceChildren(
          h(
            'section',
            { className: 'card' },
            h('div', { className: 'row-between', style: 'margin-bottom:10px' },
              h('div', {}, h('span', { className: 'section-label' }, `${res.monographs.length} coincidencia(s) encontradas`), h('h2', {}, 'Confirma la presentación y fabricante')),
              h('button', { className: 'btn btn-ghost btn-sm', onClick: () => ctx.navigate('home') }, '← Volver')
            ),
            h('p', { className: 'text-muted', style: 'font-size:0.86rem;margin-bottom:12px' }, 'No se aplican instrucciones universales por genérico; selecciona el fabricante y presentación exactos del vial.'),
            ...res.monographs.map((m) =>
              h(
                'button',
                {
                  className: 'drug-list-item',
                  onClick: () => ctx.openMonograph(m, res),
                },
                h(
                  'div',
                  {},
                  h('div', { style: 'font-weight:800' }, `${m.genericName}${m.brandName && m.brandName.toLowerCase() !== m.genericName.toLowerCase() ? ` (${m.brandName})` : ''}`),
                  h('div', { className: 'text-secondary', style: 'font-size:0.85rem' }, `${m.manufacturer} · ${m.strength}`),
                  h('div', { className: 'text-muted mono', style: 'font-size:0.78rem' }, `NDC: ${m.matchedNdc || m.packageNdcs?.[0] || m.productNdc || 'Ver SPL'} · SPL ${m.source?.revisionDate || ''}`)
                ),
                h('span', { className: 'badge badge-verified' }, 'Abrir →')
              )
            )
          )
        );
        return;
      }

      // No match or error
      root.replaceChildren(
        h(
          'section',
          { className: 'card' },
          h('span', { className: 'section-label' }, 'Sin Coincidencia Verificada'),
          h('h2', { style: 'margin-bottom:10px' }, 'No se pudo identificar automáticamente'),
          h('div', { className: 'alert-box alert-warning' }, res.error || 'No se encontró coincidencia oficial.'),
          res.dailyMedSearchUrl
            ? h('p', {}, h('a', { href: res.dailyMedSearchUrl, target: '_blank', rel: 'noopener noreferrer', className: 'btn btn-secondary btn-sm' }, 'Buscar en DailyMed ↗'))
            : null,
          ...(res.dailyMedLinks || []).map((l) =>
            h('p', {}, h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', className: 'btn btn-secondary btn-sm' }, l.label))
          ),
          h(
            'div',
            { className: 'row-flex', style: 'margin-top:14px' },
            h('button', { className: 'btn btn-primary btn-sm', onClick: () => ctx.navigate('scanner') }, '📷 Escanear de Nuevo'),
            h('button', { className: 'btn btn-secondary btn-sm', onClick: () => ctx.navigate('home') }, '← Volver a Inicio')
          )
        )
      );
    } catch (err) {
      root.replaceChildren(
        h(
          'section',
          { className: 'card' },
          h('div', { className: 'alert-box alert-danger' }, `Error inesperado en la consulta: ${err.message}`),
          h('button', { className: 'btn btn-secondary btn-sm', onClick: () => ctx.navigate('home') }, '← Volver a Inicio')
        )
      );
    } finally {
      state.lookupBusy = false;
    }
  },
};

function updateBottomNav(activeRoute) {
  const mapped = activeRoute === 'monograph' ? 'home' : activeRoute;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    const isActive = btn.dataset.route === mapped;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-current', isActive ? 'page' : 'false');
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#081320');
  }
  const btn = document.getElementById('btn-theme-toggle');
  if (btn) btn.textContent = theme === 'light' ? '🌙' : '☀';
}

function updateNetworkBanner() {
  const slot = bannerSlot();
  if (!slot) return;
  if (navigator.onLine === false) {
    slot.replaceChildren(
      h('div', { className: 'alert-box alert-warning', style: 'margin:0;padding:10px 14px;font-size:0.84rem' }, 'Modo sin internet activo · Acceso disponible a las 30 fichas verificadas offline y caché local.')
    );
  } else {
    slot.replaceChildren();
  }
}

function setupPwaAndServiceWorker() {
  const installBtn = document.getElementById('btn-pwa-install');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    if (installBtn) installBtn.hidden = false;
  });

  installBtn?.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('Instalando NDC Scanner Pro…');
    }
    state.deferredInstallPrompt = null;
    installBtn.hidden = true;
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          newWorker?.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              const slot = bannerSlot();
              slot?.replaceChildren(
                h(
                  'div',
                  { className: 'alert-box alert-protocol row-between', style: 'margin:0;padding:10px 14px;font-size:0.85rem' },
                  h('span', {}, 'Nueva versión de NDC Scanner Pro disponible.'),
                  h(
                    'button',
                    {
                      className: 'btn btn-primary btn-sm',
                      onClick: () => {
                        newWorker.postMessage({ type: 'SKIP_WAITING' });
                        location.reload();
                      },
                    },
                    'Actualizar Ahora'
                  )
                )
              );
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW errors in restricted preview contexts
      });
  }
}

function init() {
  const settings = getSettings();
  applyTheme(settings.theme);

  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    const next = getSettings().theme === 'light' ? 'dark' : 'light';
    saveSettings({ theme: next });
    applyTheme(next);
  });

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.route));
  });

  window.addEventListener('online', updateNetworkBanner);
  window.addEventListener('offline', updateNetworkBanner);
  updateNetworkBanner();
  setupPwaAndServiceWorker();

  // Support PWA shortcut deep links (?view=scanner / ?view=calculator / ?view=compounding)
  const params = new URLSearchParams(location.search);
  const initialView = params.get('view');
  if (['scanner', 'calculator', 'compounding', 'library'].includes(initialView)) {
    ctx.navigate(initialView, initialView === 'scanner' ? { autoStart: true } : {});
  } else {
    ctx.navigate('home');
  }
}

document.addEventListener('DOMContentLoaded', init);
