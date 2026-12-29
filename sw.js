// Garde le lecteur et les sous-titres disponibles si le réseau tombe dans la salle.
const CACHE = 'ecoutille-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /\.mp4$|\/api\/(etat|admin)|\/stats$/.test(u.pathname) || e.request.headers.has('range')) return;
  e.respondWith((async () => {
    const garde = await caches.match(e.request, { ignoreSearch: true });
    const reseau = fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); } return r; });
    if (!garde) return reseau.catch(() => Response.error());
    // Wifi à bout de souffle : après quatre secondes, on sert ce que le téléphone a déjà.
    return Promise.race([reseau, new Promise((ok) => setTimeout(ok, 4000, garde))]).catch(() => garde);
  })());
});
