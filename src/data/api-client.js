/**
 * @module data/api-client
 * Multi-Source Official Drug Resolution Engine:
 *   1. Verified Offline Home-Infusion Library (instant, works offline)
 *   2. openFDA Drug Label API (by package_ndc, then product_ndc fallback!)
 *   3. NIH/NLM RxNav NDC Properties + RxCUI Name API (resolves 10d/11d NDC -> SPL set_id -> openFDA by set_id/spl_set_id!)
 *   4. openFDA National Drug Code Directory API (then upgrades via openFDA Label by product_ndc!)
 *   5. Android Native DailyMed REST API v2 Bridge (when running inside native APK)
 *   6. Local Offline Cache fallback (when offline or APIs unavailable, with staleness alerts)
 *
 * SAFETY:
 * - Never sends patient identifiers, lot numbers, or serial numbers to external APIs.
 * - Only queries drug NDCs, SPL set IDs, or generic/brand drug names.
 * - Detects ambiguous NDC matches and asks user confirmation rather than guessing.
 */

import { parseBarcode } from '../core/gs1-parser.js';
import { gtinToNdcCandidates, normalizeNdc } from '../core/ndc-normalizer.js';
import { searchLocalLibrary } from './drug-library.js';
import { buildMonographFromOpenFdaLabel, buildMonographFromDirectory } from './label-extractor.js';
import { cacheOfflineMonograph, searchOfflineCache } from './storage.js';

const DEFAULT_TIMEOUT_MS = 12000;

async function fetchJson(url, { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (resp.status === 404) return { status: 404, data: null };
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    return { status: resp.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function queryOpenFda(endpoint, expression, opts) {
  const url = `https://api.fda.gov/drug/${endpoint}.json?search=${encodeURIComponent(expression)}&limit=15`;
  const res = await fetchJson(url, opts);
  return res.data?.results || [];
}

async function queryRxNavConceptName(rxcui, opts) {
  if (!rxcui) return null;
  try {
    const res = await fetchJson(`https://rxnav.nlm.nih.gov/REST/rxcui/${encodeURIComponent(rxcui)}/properties.json`, opts);
    return res.data?.properties?.name || null;
  } catch {
    return null;
  }
}

async function queryRxNavNdc(ndcString, opts) {
  const url = `https://rxnav.nlm.nih.gov/REST/ndcproperties.json?id=${encodeURIComponent(ndcString)}`;
  const res = await fetchJson(url, opts);
  const props = res.data?.ndcPropertyList?.ndcProperty;
  if (!Array.isArray(props) || !props.length) return [];

  const results = [];
  for (const p of props) {
    const kv = {};
    for (const c of p.propertyConceptList?.propertyConcept || []) {
      kv[c.propName] = c.propValue;
    }
    results.push({
      ndc11: p.ndcItem || null,
      ndc9: p.ndc9 || null,
      ndc10: p.ndc10 || null,
      rxcui: p.rxcui || null,
      splSetIdItem: p.splSetIdItem || null,
      packaging: p.packagingList?.packaging || [],
      labeler: kv.LABELER || null,
      marketingStatus: kv.MARKETING_STATUS || null,
      marketingCategory: kv.MARKETING_CATEGORY || null,
      conceptName: null,
    });
  }
  return results;
}

async function queryNativeDailyMed(ndc, opts) {
  const bridge = opts?.androidBridge || globalThis.AndroidBridge;
  if (!bridge || typeof bridge.fetchDailyMedByNdc !== 'function') return null;
  try {
    const raw = bridge.fetchDailyMedByNdc(ndc);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Extracts unique 2-segment product NDCs (labeler-product) from 3-segment package NDC candidates.
 */
function deriveProductNdcs(candidates10) {
  const out = new Set();
  for (const c of candidates10 || []) {
    const parts = String(c).split('-');
    if (parts.length >= 2) out.add(`${parts[0]}-${parts[1]}`);
  }
  return [...out];
}

/**
 * Main unified drug resolution function.
 */
export async function resolveDrugQuery(rawInput, options = {}) {
  const input = String(rawInput || '').trim();
  const trace = [];
  const apiErrors = [];

  if (!input) {
    return {
      ok: false,
      mode: 'empty',
      error: 'Ingresa un NDC, nombre del medicamento o escanea un código de barras.',
      monographs: [],
      ambiguousCandidates: [],
      trace,
    };
  }

  // Step 1: Parse barcode / GS1 structure locally (NO lot/serial leaves the device!)
  const barcode = parseBarcode(input, options.symbologyHint || '');
  let gtinInfo = null;
  let ndcInfo = null;
  let searchMode = 'text';
  let ndcCandidates10 = [];
  let ndc11Candidates = [];

  if (barcode.gtin) {
    searchMode = 'gtin';
    gtinInfo = gtinToNdcCandidates(barcode.gtin);
    if (!gtinInfo.ok) {
      return {
        ok: false,
        mode: 'gtin_invalid',
        barcode,
        gtinInfo,
        error: gtinInfo.error,
        monographs: [],
        ambiguousCandidates: [],
        trace: ['GS1/GTIN local: rechazado por prefijo o dígito verificador'],
      };
    }
    ndcCandidates10 = gtinInfo.candidates10 || [];
    ndc11Candidates = gtinInfo.ndc11Candidates || [];
    trace.push(`GTIN ${barcode.gtin} → candidatos NDC: ${ndcCandidates10.join(', ')}`);
  } else if (barcode.rawNdcCandidate || /^\d{4,6}-\d{3,4}(?:-\d{1,2})?$/.test(input) || /^\d{10,12}$/.test(input)) {
    searchMode = 'ndc';
    ndcInfo = normalizeNdc(barcode.rawNdcCandidate || input);
    if (!ndcInfo.valid) {
      return {
        ok: false,
        mode: 'ndc_invalid',
        barcode,
        ndcInfo,
        error: ndcInfo.error || 'Formato NDC inválido.',
        monographs: [],
        ambiguousCandidates: [],
        trace: ['Normalizador NDC local: formato inválido'],
      };
    }
    if (ndcInfo.ndc12) {
      return {
        ok: false,
        mode: 'ndc_12_future',
        barcode,
        ndcInfo,
        error:
          'Formato regulatorio futuro NDC de 12 dígitos (6-4-2) detectado. Los directorios públicos vigentes aún indexan 10/11 dígitos; confirma la etiqueta oficial en DailyMed.',
        dailyMedSearchUrl: `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(ndcInfo.ndc12)}`,
        monographs: [],
        ambiguousCandidates: [],
        trace: [`Detectado formato futuro NDC 12 dígitos: ${ndcInfo.ndc12}`],
      };
    }
    ndcCandidates10 = ndcInfo.candidates10 || [];
    if (ndcInfo.productNdc && !ndcCandidates10.length) {
      ndcCandidates10 = [ndcInfo.productNdc];
    }
    if (ndcInfo.ndc11) ndc11Candidates = [ndcInfo.ndc11];
    trace.push(`NDC normalizado (${ndcInfo.format}): ${ndcCandidates10.join(', ')}`);
  } else {
    searchMode = 'text';
    trace.push(`Búsqueda textual inteligente: "${input}"`);
  }

  // Step 2: Check Curated Verified Home-Infusion Library first (matches exact package NDC, product NDC, or GTIN!)
  const productCandidates = deriveProductNdcs(ndcCandidates10);
  const localMatches = searchLocalLibrary({
    ndcCandidates: [...new Set([...ndcCandidates10, ...productCandidates])],
    gtin: barcode.gtin || null,
    text: searchMode === 'text' ? input : '',
  });

  if (localMatches.length) {
    trace.push(`Biblioteca verificada local: ${localMatches.length} coincidencia(s)`);
    if (searchMode !== 'text' && localMatches.length === 1) {
      const m = {
        ...localMatches[0],
        matchedNdc:
          localMatches[0].packageNdcs.find((n) => ndcCandidates10.includes(n)) ||
          ndcCandidates10[0] ||
          localMatches[0].packageNdcs[0],
      };
      cacheOfflineMonograph(m);
      return {
        ok: true,
        mode: searchMode,
        sourceUsed: 'LOCAL_VERIFIED_LIBRARY',
        barcode,
        gtinInfo,
        ndcInfo,
        monographs: [m],
        ambiguousCandidates: [],
        offlineFallback: false,
        trace,
      };
    }
  }

  // Step 3: Live Official APIs
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const liveMonographs = [];
  const resolvedNdcSet = new Set();

  if (!isOffline) {
    if (searchMode === 'gtin' || searchMode === 'ndc') {
      const isProductOnly = Boolean(ndcInfo?.isProductNdcOnly);
      const fieldName = isProductOnly ? 'openfda.product_ndc' : 'openfda.package_ndc';
      const expr = ndcCandidates10.map((c) => `${fieldName}:"${c}"`).join(' OR ');

      // 3A-1: openFDA Label by exact package_ndc
      try {
        const labels = await queryOpenFda('label', expr, options);
        trace.push(`openFDA Label API (package): ${labels.length} resultado(s)`);
        for (const rec of labels) {
          const pkgNdcs = rec.openfda?.package_ndc || [];
          const prodNdcs = rec.openfda?.product_ndc || [];
          const hit = isProductOnly
            ? prodNdcs.find((n) => ndcCandidates10.includes(n))
            : pkgNdcs.find((n) => ndcCandidates10.includes(n));
          if (hit) {
            resolvedNdcSet.add(hit);
            liveMonographs.push(buildMonographFromOpenFdaLabel(rec, { matchedNdc: hit }));
          }
        }
      } catch (err) {
        apiErrors.push(`openFDA Label: ${err.message}`);
        trace.push(`openFDA Label error: ${err.message}`);
      }

      // 3A-2: openFDA Label by product_ndc (crucial for carton vs individual vial NDCs of the SAME manufacturer!)
      if (!liveMonographs.length && !isProductOnly && productCandidates.length) {
        try {
          const prodExpr = productCandidates.map((p) => `openfda.product_ndc:"${p}"`).join(' OR ');
          const labels = await queryOpenFda('label', prodExpr, options);
          trace.push(`openFDA Label API (product_ndc): ${labels.length} resultado(s)`);
          for (const rec of labels) {
            const prodHit = (rec.openfda?.product_ndc || []).find((p) => productCandidates.includes(p));
            if (prodHit) {
              const matchedPkg = ndcCandidates10.find((c) => c.startsWith(`${prodHit}-`)) || prodHit;
              resolvedNdcSet.add(matchedPkg);
              liveMonographs.push(buildMonographFromOpenFdaLabel(rec, { matchedNdc: matchedPkg }));
            }
          }
        } catch (err) {
          apiErrors.push(`openFDA Label product_ndc: ${err.message}`);
        }
      }

      // 3B: NIH/NLM RxNav NDC Properties -> resolves 10d/11d NDC to canonical SPL set_id & ndc9!
      if (!liveMonographs.length) {
        const rxQueries = [...new Set([...ndc11Candidates, ...ndcCandidates10])].slice(0, 4);
        for (const rxId of rxQueries) {
          try {
            const rxList = await queryRxNavNdc(rxId, options);
            if (rxList.length) {
              trace.push(`NIH RxNav (${rxId}): ${rxList.length} propiedad(es)`);
              for (const rx of rxList) {
                if (rx.ndc10) resolvedNdcSet.add(rx.ndc10);
                // Try fetching full SPL from openFDA via set_id OR openfda.spl_set_id OR openfda.product_ndc!
                let foundFullLabel = false;
                const splQueries = [];
                if (rx.splSetIdItem) {
                  splQueries.push(`set_id:"${rx.splSetIdItem}" OR openfda.spl_set_id:"${rx.splSetIdItem}"`);
                }
                if (rx.ndc9) {
                  splQueries.push(`openfda.product_ndc:"${rx.ndc9}"`);
                }
                for (const sq of splQueries) {
                  try {
                    const bySet = await queryOpenFda('label', sq, options);
                    if (bySet.length) {
                      trace.push(`openFDA Label resuelto vía RxNav (${sq}): encontrado`);
                      liveMonographs.push(
                        buildMonographFromOpenFdaLabel(bySet[0], { matchedNdc: rx.ndc10 || rxId, rxnavMeta: rx })
                      );
                      foundFullLabel = true;
                      break;
                    }
                  } catch (e) {
                    apiErrors.push(`openFDA RxNav-bridge: ${e.message}`);
                  }
                }
                if (!foundFullLabel) {
                  rx.conceptName = await queryRxNavConceptName(rx.rxcui, options);
                  liveMonographs.push(
                    buildMonographFromDirectory(
                      {
                        generic_name: rx.conceptName || rx.ndc10,
                        labeler_name: rx.labeler,
                        product_ndc: rx.ndc9,
                        packaging: [{ package_ndc: rx.ndc10, description: rx.packaging.join(' · ') }],
                      },
                      rx.ndc10 || rxId,
                      rx
                    )
                  );
                }
              }
              break;
            }
          } catch (err) {
            apiErrors.push(`NIH RxNav: ${err.message}`);
          }
        }
      }

      // 3C: openFDA NDC Directory -> upgrade to full SPL via product_ndc if available!
      if (!liveMonographs.length && ndcCandidates10.length) {
        try {
          const dirField = isProductOnly ? 'product_ndc' : 'packaging.package_ndc';
          const dirExpr = ndcCandidates10.map((c) => `${dirField}:"${c}"`).join(' OR ');
          const dirRecs = await queryOpenFda('ndc', dirExpr, options);
          trace.push(`openFDA NDC Directory: ${dirRecs.length} resultado(s)`);
          for (const rec of dirRecs) {
            const matched = isProductOnly
              ? rec.product_ndc
              : (rec.packaging || []).find((p) => ndcCandidates10.includes(p.package_ndc))?.package_ndc;
            if (matched) {
              resolvedNdcSet.add(matched);
              // Upgrade directory record to full SPL using exact product_ndc!
              let upgraded = false;
              if (rec.product_ndc) {
                try {
                  const spls = await queryOpenFda('label', `openfda.product_ndc:"${rec.product_ndc}"`, options);
                  if (spls.length) {
                    liveMonographs.push(buildMonographFromOpenFdaLabel(spls[0], { matchedNdc: matched }));
                    upgraded = true;
                  }
                } catch {
                  // fall back to directory
                }
              }
              if (!upgraded) {
                liveMonographs.push(buildMonographFromDirectory(rec, matched));
              }
            }
          }
        } catch (err) {
          apiErrors.push(`openFDA NDC Directory: ${err.message}`);
        }
      }

      // 3D: Native Android DailyMed Bridge fallback
      if (!liveMonographs.length && ndcCandidates10.length) {
        const nativeRes = await queryNativeDailyMed(ndcCandidates10[0], options);
        if (nativeRes?.setid) {
          trace.push(`Android Native DailyMed Bridge: setid ${nativeRes.setid}`);
          liveMonographs.push(
            buildMonographFromDirectory(
              { generic_name: nativeRes.title || ndcCandidates10[0], labeler_name: nativeRes.labeler || 'DailyMed' },
              ndcCandidates10[0],
              { splSetIdItem: nativeRes.setid }
            )
          );
        }
      }

      // SAFETY CHECK: Ambiguous NDC disambiguation!
      if (resolvedNdcSet.size > 1 && (ndcInfo?.ambiguous || gtinInfo?.ambiguous)) {
        return {
          ok: true,
          mode: searchMode,
          requiresDisambiguation: true,
          sourceUsed: 'MULTI_MATCH_CONFIRMATION_REQUIRED',
          barcode,
          gtinInfo,
          ndcInfo,
          monographs: [],
          ambiguousCandidates: liveMonographs,
          message:
            'Se encontraron múltiples presentaciones/NDC posibles para este código. Confirma el NDC exacto impreso en el vial antes de continuar.',
          trace,
        };
      }
    } else {
      const cleanQ = input.replace(/["\\]/g, '');
      const textExpr = `(openfda.generic_name:"${cleanQ}" OR openfda.brand_name:"${cleanQ}" OR openfda.manufacturer_name:"${cleanQ}")`;
      try {
        const labels = await queryOpenFda('label', textExpr, options);
        trace.push(`openFDA Label (texto): ${labels.length} resultado(s)`);
        const sorted = [...labels].sort((a, b) => {
          const aIv = (a.openfda?.route || []).some((r) => /intravenous/i.test(r)) ? 0 : 1;
          const bIv = (b.openfda?.route || []).some((r) => /intravenous/i.test(r)) ? 0 : 1;
          return aIv - bIv;
        });
        for (const rec of sorted.slice(0, 8)) {
          liveMonographs.push(buildMonographFromOpenFdaLabel(rec));
        }
      } catch (err) {
        apiErrors.push(`openFDA Label: ${err.message}`);
        trace.push(`openFDA texto error: ${err.message}`);
      }
    }
  } else {
    trace.push('Sin conexión a internet — operando en modo offline');
  }

  const seenSetIds = new Set(localMatches.map((m) => m.source?.setId).filter(Boolean));
  const merged = [...localMatches];
  for (const lm of liveMonographs) {
    if (lm.source?.setId && seenSetIds.has(lm.source.setId)) continue;
    merged.push(lm);
    if (lm.source?.setId) seenSetIds.add(lm.source.setId);
    cacheOfflineMonograph(lm);
  }

  if (merged.length) {
    return {
      ok: true,
      mode: searchMode,
      sourceUsed: localMatches.length ? 'LOCAL_AND_LIVE_OFFICIAL' : 'LIVE_OFFICIAL_API',
      barcode,
      gtinInfo,
      ndcInfo,
      monographs: merged,
      ambiguousCandidates: [],
      apiErrors,
      offlineFallback: isOffline,
      trace,
    };
  }

  const offlineHits = searchOfflineCache(ndcCandidates10[0] || input);
  if (offlineHits.length) {
    trace.push(`Caché offline local: ${offlineHits.length} ficha(s) recuperada(s)`);
    return {
      ok: true,
      mode: searchMode,
      sourceUsed: 'OFFLINE_CACHE',
      barcode,
      gtinInfo,
      ndcInfo,
      monographs: offlineHits,
      ambiguousCandidates: [],
      apiErrors,
      offlineFallback: true,
      trace,
    };
  }

  const dailyMedCandidates = ndcCandidates10.length ? ndcCandidates10 : [input];
  return {
    ok: false,
    mode: searchMode,
    barcode,
    gtinInfo,
    ndcInfo,
    monographs: [],
    ambiguousCandidates: [],
    apiErrors,
    offlineFallback: isOffline,
    error: isOffline
      ? 'Sin conexión a internet y el medicamento no está en las fichas descargadas offline.'
      : apiErrors.length
        ? `No se pudo completar la consulta oficial (${apiErrors.join('; ')}). Verifica tu conexión o consulta directamente en DailyMed.`
        : 'No se encontró coincidencia en la biblioteca local ni en openFDA / NIH RxNav. Confirma el NDC impreso con guiones o busca directamente en DailyMed.',
    dailyMedLinks: dailyMedCandidates.map((c) => ({
      label: `Buscar "${c}" en DailyMed ↗`,
      url: `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(c)}`,
    })),
    trace,
  };
}
