/**
 * NDC Scanner Pro — IV Pharmacy Service Worker (v2.0.0)
 * - Precaches the entire modular app shell for instant offline launch
 * - Cleans up legacy caches (ndc-v1, ndc-v1.2, ndc-v1.3) cleanly
 * - Network-first for navigation & API requests; cache-first for static app assets
 * - Supports controlled version updates via SKIP_WAITING message
 */

const CACHE_VERSION = 'ndc-scanner-pro-v2.6.0';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon192.png',
  './icon512.png',
  './icons/icon-maskable-512.png',
  './css/tokens.css',
  './css/components.css',
  './css/layouts.css',
  './src/app.js',
  './src/core/gs1-parser.js',
  './src/core/ndc-normalizer.js',
  './src/core/piggyback.js',
  './src/core/iv-calculator.js',
  './src/core/mtx-bicarb.js',
  './src/core/rx-vision-parser.js',
  './src/core/iv-timeline.js',
  './src/core/compounding.js',
  './src/core/usp-bud.js',
  './src/core/cpr-generator.js',
  './src/core/compatibility.js',
  './src/data/drug-library.js',
  './src/data/label-extractor.js',
  './src/data/storage.js',
  './src/data/api-client.js',
  './src/scanner/camera-scanner.js',
  './src/ui/components.js',
  './src/ui/views-home.js',
  './src/ui/views-scanner.js',
  './src/ui/views-rx-vision.js',
  './src/ui/views-monograph.js',
  './src/ui/views-calculator.js',
  './src/ui/views-mtx-bicarb.js',
  './src/ui/views-compounding.js',
  './src/ui/views-timeline.js',
  './src/ui/views-library.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) =>
        cache.addAll(APP_SHELL_ASSETS.map((url) => new Request(url, { cache: 'reload' })))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Let external API calls (openFDA, RxNav) pass through network directly without polluting app shell cache
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      if (request.mode === 'navigate') {
        try {
          const fresh = await fetch(request);
          if (fresh.ok) cache.put('./index.html', fresh.clone());
          return fresh;
        } catch {
          return (await cache.match('./index.html')) || Response.error();
        }
      }
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      } catch {
        return Response.error();
      }
    })()
  );
});
