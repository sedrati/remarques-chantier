/* Service worker : l'application s'ouvre même sans réseau (sous-sols) */
const CACHE = 'remarques-v61';
const FICHIERS = ['./', 'index.html', 'style.css', 'config.js', 'version.js', 'app.js', 'report.js',
  'lib/jspdf.umd.min.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Réseau d'abord (dernière version, sans cache HTTP du navigateur) ; si le réseau ne répond pas en 3 s
// ou est absent (sous-sol), copie locale. Évite de mélanger d'anciens et de nouveaux fichiers.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (u.searchParams.has('verif')) return;   // vérification de version : toujours le réseau
  e.respondWith(caches.open(CACHE).then(async c => {
    const reseau = fetch(new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    const delai = new Promise(res => setTimeout(res, 3000, null));
    try {
      const r = await Promise.race([reseau, delai]);
      if (r) return r;
    } catch (err) { }
    const enCache = await c.match(e.request, { ignoreSearch: true });
    if (enCache) return enCache;
    try { return await reseau; } catch (err) { return c.match('index.html'); }
  }));
});
