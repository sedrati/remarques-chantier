/* Service worker : l'application s'ouvre même sans réseau (sous-sols) */
const CACHE = 'remarques-v28';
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
// Réponse immédiate depuis le cache, mise à jour en arrière-plan
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  if (u.searchParams.has('verif')) return;   // vérification de version : toujours le réseau
  e.respondWith(caches.open(CACHE).then(async c => {
    const enCache = await c.match(e.request, { ignoreSearch: true });
    const reseau = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return enCache || (await reseau) || c.match('index.html');
  }));
});
