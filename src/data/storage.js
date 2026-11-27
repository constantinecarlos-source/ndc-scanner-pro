/**
 * @module data/storage
 * Local-only persistence layer (localStorage) for favorites, scan/search history,
 * offline cached verified monographs with update timestamps, internal approved protocols,
 * UI preferences, and error reports.
 *
 * PRIVACY GUARANTEE (Section 16):
 * - NEVER stores Protected Health Information (PHI) or patient identifiers.
 * - All barcode processing, favorites, history, and protocols stay strictly on-device.
 */

const KEYS = {
  FAVORITES: 'ndcpro_favorites_v2',
  HISTORY: 'ndcpro_history_v2',
  OFFLINE_CACHE: 'ndcpro_offline_monographs_v2',
  PROTOCOLS: 'ndcpro_internal_protocols_v2',
  SETTINGS: 'ndcpro_settings_v2',
  ERROR_REPORTS: 'ndcpro_error_reports_v2',
};

const STALE_DAYS_THRESHOLD = 90;

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// --- Settings ---
export function getSettings() {
  return {
    theme: 'dark',
    cprLang: 'es',
    cprAbbrev: {
      gram: 'gm',
      normalSaline: 'NSS 0.9%',
      d5w: 'D5W',
      ivRoute: 'IV',
      hours: 'hr',
      minutes: 'min',
    },
    overfillProfile: 'none',
    hapticsEnabled: true,
    ...readJson(KEYS.SETTINGS, {}),
  };
}

export function saveSettings(patch) {
  const merged = { ...getSettings(), ...patch };
  writeJson(KEYS.SETTINGS, merged);
  return merged;
}

// --- History ---
export function getHistory() {
  return readJson(KEYS.HISTORY, []);
}

export function addHistoryItem(entry) {
  const list = getHistory();
  const item = {
    id: entry.id || entry.query,
    query: entry.query,
    title: entry.title || entry.query,
    manufacturer: entry.manufacturer || '',
    ndc: entry.ndc || '',
    monographId: entry.monographId || null,
    timestamp: new Date().toISOString(),
  };
  const filtered = list.filter((x) => x.id !== item.id);
  const next = [item, ...filtered].slice(0, 60);
  writeJson(KEYS.HISTORY, next);
  return next;
}

export function clearHistory() {
  writeJson(KEYS.HISTORY, []);
}

// --- Favorites ---
export function getFavorites() {
  return readJson(KEYS.FAVORITES, []);
}

export function isFavorite(id) {
  return getFavorites().some((f) => f.id === id);
}

export function toggleFavorite(monograph) {
  const list = getFavorites();
  const exists = list.some((f) => f.id === monograph.id);
  let next;
  if (exists) {
    next = list.filter((f) => f.id !== monograph.id);
  } else {
    next = [
      {
        id: monograph.id,
        genericName: monograph.genericName,
        brandName: monograph.brandName,
        manufacturer: monograph.manufacturer,
        ndc: monograph.matchedNdc || monograph.packageNdcs?.[0] || monograph.productNdc || '',
        savedAt: new Date().toISOString(),
      },
      ...list,
    ];
    // Also cache monograph offline automatically when favorited!
    cacheOfflineMonograph(monograph);
  }
  writeJson(KEYS.FAVORITES, next);
  return { favorited: !exists, list: next };
}

// --- Offline Monograph Cache ---
export function getOfflineCacheMap() {
  return readJson(KEYS.OFFLINE_CACHE, {});
}

export function cacheOfflineMonograph(monograph) {
  if (!monograph?.id) return;
  const map = getOfflineCacheMap();
  map[monograph.id] = {
    monograph,
    cachedAt: new Date().toISOString(),
    sourceRevisionDate: monograph.source?.revisionDate || null,
  };
  // Limit to 80 cached monographs to stay well within localStorage quota
  const entries = Object.entries(map)
    .sort((a, b) => (b[1].cachedAt || '').localeCompare(a[1].cachedAt || ''))
    .slice(0, 80);
  writeJson(KEYS.OFFLINE_CACHE, Object.fromEntries(entries));
}

export function getOfflineMonograph(id) {
  const entry = getOfflineCacheMap()[id];
  if (!entry) return null;
  const ageDays = Math.floor((Date.now() - new Date(entry.cachedAt).getTime()) / 86400000);
  return {
    ...entry,
    ageDays,
    isStale: ageDays > STALE_DAYS_THRESHOLD,
  };
}

export function searchOfflineCache(query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const map = getOfflineCacheMap();
  const out = [];
  for (const entry of Object.values(map)) {
    const m = entry.monograph;
    const hay = [m.genericName, m.brandName, m.manufacturer, m.productNdc, ...(m.packageNdcs || [])]
      .join(' ')
      .toLowerCase();
    if (hay.includes(q)) {
      const ageDays = Math.floor((Date.now() - new Date(entry.cachedAt).getTime()) / 86400000);
      out.push({ ...m, _offlineMeta: { cachedAt: entry.cachedAt, ageDays, isStale: ageDays > STALE_DAYS_THRESHOLD } });
    }
  }
  return out;
}

// --- Internal Validated Pharmacy Protocols ---
export function getInternalProtocols() {
  return readJson(KEYS.PROTOCOLS, []);
}

export function saveInternalProtocol(protocol) {
  const list = getInternalProtocols();
  const next = [protocol, ...list.filter((p) => p.id !== protocol.id)];
  writeJson(KEYS.PROTOCOLS, next);
  return next;
}

export function deleteInternalProtocol(id) {
  const next = getInternalProtocols().filter((p) => p.id !== id);
  writeJson(KEYS.PROTOCOLS, next);
  return next;
}

// --- Error / Discrepancy Reports (Local Log + Exportable JSON, ZERO PHI) ---
export function getErrorReports() {
  return readJson(KEYS.ERROR_REPORTS, []);
}

export function saveErrorReport(report) {
  const list = getErrorReports();
  const item = {
    id: `rep_${Date.now()}`,
    createdAt: new Date().toISOString(),
    appVersion: '2.0.0',
    ...report,
  };
  const next = [item, ...list].slice(0, 50);
  writeJson(KEYS.ERROR_REPORTS, next);
  return item;
}
