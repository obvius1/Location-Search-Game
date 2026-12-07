importScripts('./version.js');

// De app zelf: nieuwe cache bij elke versie
const CACHE_NAME = 'jet-lag-game-v' + APP_VERSION;
// Kaarttegels en lettertypes veranderen niet per versie: eigen cache die een update overleeft
const TILE_CACHE = 'jet-lag-tiles-v1';
const TILE_LIMIT = 1500;
// Zo lang wachten op het netwerk voor er een bewaarde kopie getoond wordt
const NETWORK_WAIT_MS = 3000;

const urlsToCache = [
  './',
  './index.html',
  './version.js',
  './styles.css',
  './map.js',
  './game.js',
  './ui.js',
  './ui-online.js',
  './cards.js',
  './answers.js',
  './online.js',
  './geoUtils.js',
  './storage.js',
  './manifest.json',
  './data/cards.json',
  './data/rules.json',
  './data/geo-data.json',
  './data/streets.json',
  './data/stadswijken-gent.geojson',
  './data/Oostende-Antwerpen-Spoorlijn.geojson',
  './data/Oostende-Antwerpen-Spoorlijn-Buffer.geojson',
  './icons/android-chrome-192x192.png',
  './icons/android-chrome-512x512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32x32.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/polygon-clipping@0.15.7/dist/polygon-clipping.umd.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // 'reload': voorbij de browsercache, zodat een nieuwe versie nooit met oude bestanden start
      .then(cache => cache.addAll(urlsToCache.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// Oude versies van de app weg; de tegels blijven
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names
        .filter(name => name !== CACHE_NAME && name !== TILE_CACHE)
        .map(name => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // De spelserver nooit uit de cache: de stand moet altijd vers zijn
  if (url.origin === self.location.origin && url.pathname.includes('/api/')) return;

  if (url.hostname.endsWith('tile.openstreetmap.org') || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(event));
    return;
  }
  if (url.origin === self.location.origin || url.hostname === 'unpkg.com' || url.hostname === 'fonts.googleapis.com') {
    event.respondWith(networkFirst(event));
  }
});

/**
 * Tegels en lettertypes: eerst de cache, zo laadt de kaart meteen en kost ze geen data.
 */
async function cacheFirst(event) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(event.request);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (response.ok) {
    const copy = response.clone();
    event.waitUntil(cache.put(event.request, copy).then(() => trimTiles(cache)).catch(() => {}));
  }
  return response;
}

let tilePuts = 0;
async function trimTiles(cache) {
  if (++tilePuts % 50) return;
  const keys = await cache.keys();
  if (keys.length > TILE_LIMIT) {
    await Promise.all(keys.slice(0, keys.length - TILE_LIMIT).map(key => cache.delete(key)));
  }
}

/**
 * De app: eerst het netwerk, zodat een nieuwe versie meteen binnenkomt. Antwoordt het netwerk
 * niet (offline) of te traag (slecht bereik), dan de bewaarde kopie; de cache wordt op de
 * achtergrond toch nog bijgewerkt.
 */
async function networkFirst(event) {
  const request = event.request;
  // Eigen bestanden altijd bij de server nakijken ('no-cache'): anders geeft de browsercache na een
  // update nog minutenlang een mix van oude en nieuwe bestanden
  const own = request.mode !== 'navigate' && new URL(request.url).origin === self.location.origin;
  const network = fetch(own ? new Request(request, { cache: 'no-cache' }) : request).then(response => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {}));
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));

  const cached = await caches.match(request, { ignoreSearch: true })
    || (request.mode === 'navigate' ? (await caches.match('./') || await caches.match('./index.html')) : undefined);
  if (!cached) {
    return network.catch(() => new Response('Offline - geen cache beschikbaar', { status: 503, statusText: 'Service Unavailable' }));
  }
  return Promise.race([
    network.then(response => response.ok ? response : cached, () => cached),
    new Promise(resolve => setTimeout(() => resolve(cached), NETWORK_WAIT_MS))
  ]);
}
