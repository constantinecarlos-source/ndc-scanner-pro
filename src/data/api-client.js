/**
 * @module data/api-client
 * Multi-Source Official Drug Resolution Engine with Exact Per-NDC Strength Identification:
 *   1. Verified Offline Home-Infusion Library (specialized per exact package NDC!)
 *   2. Parallel Exact NDC Strength lookup (openFDA NDC Directory + NIH RxNav RxCUI)
 *   3. openFDA Drug Label API (by package_ndc, then product_ndc, then RxNav spl_set_id!)
 *   4. Android Native DailyMed REST API v2 Bridge (when running inside native APK)
 *   5. Local Offline Cache fallback (when offline or APIs unavailable, with staleness alerts)
 *
 * SAFETY:
 * - Never sends patient identifiers, lot numbers, or serial numbers to external APIs.
 * - Detects ambiguous NDC matches and asks user confirmation rather than guessing.
 */

import { parseBarcode } from '../core/gs1-parser.js';
import { gtinToNdcCandidates, normalizeNdc } from '../core/ndc-normalizer.js';
import { searchLocalLibrary, specializeMonographForNdc } from './drug-library.js';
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

/**
 * Queries FDA NDC Directory (and RxNav concept name if needed) to obtain the EXACT strength
 * and packaging description for a specific scanned package NDC (distinguishing 500 mg vs 1 g vs 2 g!).
 */
async function fetchExactNdcDetail(ndcCandidates10, ndc11Candidates, isProductOnly, opts) {
  if (!ndcCandidates10?.length) return {};
  const byNdc = {};

  // 1. FDA NDC Directory (has exact active_ingredients[].strength & per-package description!)
  try {
    const dirField = isProductOnly ? 'product_ndc' : 'packaging.package_ndc';
    const dirExpr = ndcCandidates10.map((c) => `${dirField}:"${c}"`).join(' OR ');
    const recs = await queryOpenFda('ndc', dirExpr, opts);
    for (const rec of recs) {
      const activeStr = (rec.active_ingredients || [])
        .map((a) => a.strength)
        .filter(Boolean)
        .join(' / ');
      const pkgItems = isProductOnly
        ? [{ package_ndc: rec.product_ndc, description: rec.packaging?.[0]?.description || '' }]
        : (rec.packaging || []).filter((p) => ndcCandidates10.includes(p.package_ndc));

      for (const pkg of pkgItems) {
        byNdc[pkg.package_ndc] = {
          genericName: rec.generic_name || null,
          brandName: rec.brand_name || null,
          labelerName: rec.labeler_name || null,
          productNdc: rec.product_ndc || null,
          dosageForm: rec.dosage_form || null,
          route: rec.route || null,
          strengthText: activeStr || null,
          packagingDescription: pkg.description || null,
          rawDirRecord: rec,
        };
      }
    }
  } catch {
    // Non-fatal; fallback to RxNav below
  }

  // 2. If FDA NDC Directory missed (some active NDCs only appear in RxNav), enrich via RxNav + RxCUI!
  if (!Object.keys(byNdc).length) {
    const rxQueries = [...new Set([...(ndc11Candidates || []), ...ndcCandidates10])].slice(0, 3);
    for (const rxId of rxQueries) {
      try {
        const rxList = await queryRxNavNdc(rxId, opts);
        if (rxList.length) {
          for (const rx of rxList) {
            rx.conceptName = await queryRxNavConceptName(rx.rxcui, opts);
            const key = rx.ndc10 || rxId;
            byNdc[key] = {
              genericName: rx.conceptName || null,
              brandName: null,
              labelerName: rx.labeler || null,
              productNdc: rx.ndc9 || null,
              dosageForm: null,
              route: null,
              strengthText: rx.conceptName || null,
              packagingDescription: rx.packaging?.join(' · ') || null,
              rxnavMeta: rx,
            };
          }
          break;
        }
      } catch {
        // ignore
      }
    }
  }

  return byNdc;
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

  // Step 2: Check Curated Verified Home-Infusion Library first
  // IMPORTANT: Match ONLY exact packageNdcs or verifiedGtins (NOT broad productNdc across different strengths!)
  const localMatches = searchLocalLibrary({
    ndcCandidates: ndcCandidates10,
    gtin: barcode.gtin || null,
    text: searchMode === 'text' ? input : '',
  });

  if (localMatches.length) {
    trace.push(`Biblioteca verificada local: ${localMatches.length} coincidencia(s)`);
    if (searchMode !== 'text' && localMatches.length === 1) {
      const matchedNdc =
        localMatches[0].packageNdcs.find((n) => ndcCandidates10.includes(n)) ||
        ndcCandidates10[0] ||
        localMatches[0].packageNdcs[0];
      const specialized = specializeMonographForNdc(localMatches[0], matchedNdc);
      cacheOfflineMonograph(specialized);
      return {
        ok: true,
        mode: searchMode,
        sourceUsed: 'LOCAL_VERIFIED_LIBRARY',
        barcode,
        gtinInfo,
        ndcInfo,
        monographs: [specialized],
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
  const productCandidates = deriveProductNdcs(ndcCandidates10);

  if (!isOffline) {
    if (searchMode === 'gtin' || searchMode === 'ndc') {
      const isProductOnly = Boolean(ndcInfo?.isProductNdcOnly);
      const fieldName = isProductOnly ? 'openfda.product_ndc' : 'openfda.package_ndc';
      const expr = ndcCandidates10.map((c) => `${fieldName}:"${c}"`).join(' OR ');

      // Fetch exact per-NDC strength metadata (FDA NDC Directory / RxNav) IN PARALLEL with openFDA Label!
      const [ndcDetailMap, initialLabels] = await Promise.all([
        fetchExactNdcDetail(ndcCandidates10, ndc11Candidates, isProductOnly, options),
        queryOpenFda('label', expr, options).catch((err) => {
          apiErrors.push(`openFDA Label: ${err.message}`);
          return [];
        }),
      ]);

      trace.push(`FDA NDC/RxNav potencia exacta: ${Object.keys(ndcDetailMap).join(', ') || 'ninguna'}`);
      trace.push(`openFDA Label API (package): ${initialLabels.length} resultado(s)`);

      for (const rec of initialLabels) {
        const pkgNdcs = rec.openfda?.package_ndc || [];
        const prodNdcs = rec.openfda?.product_ndc || [];
        const hit = isProductOnly
          ? prodNdcs.find((n) => ndcCandidates10.includes(n))
          : pkgNdcs.find((n) => ndcCandidates10.includes(n));
        if (hit) {
          resolvedNdcSet.add(hit);
          const detail = ndcDetailMap[hit] || Object.values(ndcDetailMap)[0] || null;
          liveMonographs.push(
            buildMonographFromOpenFdaLabel(rec, {
              matchedNdc: hit,
              ndcDetail: detail,
              rxnavMeta: detail?.rxnavMeta || null,
            })
          );
        }
      }

      // 3A-2: openFDA Label by product_ndc (uses exact ndcDetailMap strength!)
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
              const detail = ndcDetailMap[matchedPkg] || Object.values(ndcDetailMap)[0] || null;
              liveMonographs.push(
                buildMonographFromOpenFdaLabel(rec, {
                  matchedNdc: matchedPkg,
                  ndcDetail: detail,
                  rxnavMeta: detail?.rxnavMeta || null,
                })
              );
            }
          }
        } catch (err) {
          apiErrors.push(`openFDA Label product_ndc: ${err.message}`);
        }
      }

      // 3B: Upgrade from RxNav splSetIdItem / FDA NDC Directory if Label API still missed
      if (!liveMonographs.length && Object.keys(ndcDetailMap).length) {
        for (const [matchedNdc, detail] of Object.entries(ndcDetailMap)) {
          resolvedNdcSet.add(matchedNdc);
          let foundFullLabel = false;
          const splQueries = [];
          if (detail.rxnavMeta?.splSetIdItem) {
            splQueries.push(`set_id:"${detail.rxnavMeta.splSetIdItem}" OR openfda.spl_set_id:"${detail.rxnavMeta.splSetIdItem}"`);
          }
          if (detail.productNdc) {
            splQueries.push(`openfda.product_ndc:"${detail.productNdc}"`);
          }
          for (const sq of splQueries) {
            try {
              const bySet = await queryOpenFda('label', sq, options);
              if (bySet.length) {
                liveMonographs.push(
                  buildMonographFromOpenFdaLabel(bySet[0], {
                    matchedNdc,
                    ndcDetail: detail,
                    rxnavMeta: detail.rxnavMeta || null,
                  })
                );
                foundFullLabel = true;
                break;
              }
            } catch (e) {
              apiErrors.push(`openFDA bridge: ${e.message}`);
            }
          }
          if (!foundFullLabel) {
            const dirRecord = detail.rawDirRecord || {
              generic_name: detail.genericName || matchedNdc,
              brand_name: detail.brandName,
              labeler_name: detail.labelerName,
              product_ndc: detail.productNdc,
              dosage_form: detail.dosageForm,
              route: detail.route,
              packaging: [{ package_ndc: matchedNdc, description: detail.packagingDescription || '' }],
            };
            liveMonographs.push(buildMonographFromDirectory(dirRecord, matchedNdc, detail.rxnavMeta || null));
          }
        }
      }

      // 3C: Native Android DailyMed Bridge fallback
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

  const seenIds = new Set(localMatches.map((m) => m.id));
  const merged = [...localMatches];
  for (const lm of liveMonographs) {
    if (seenIds.has(lm.id)) continue;
    merged.push(lm);
    seenIds.add(lm.id);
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
