// Service worker: o app abre e mostra a adega sem rede.
// Estratégia:
//   - ficheiros do app: stale-while-revalidate (abre logo da cache e atualiza
//     em fundo); mudar CACHE_VERSION força todos os clientes a renovar
//   - fontes Google: cache-first
//   - chamadas ao Worker (API): nunca em cache
const CACHE_VERSION = 'enologo-v2.1.5';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './privacidade.html',
  './js/config.js',
  './js/i18n.js',
  './js/parse.js',
  './js/store.js',
  './js/api.js',
  './js/telemetry.js',
  './js/install.js',
  './js/ficha.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './img/qr.svg',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' ignora a cache HTTP do browser (o GitHub Pages serve com
  // max-age de 10 min); sem isto a versão nova podia guardar ficheiros antigos.
  event.waitUntil(
    caches.open(CACHE_VERSION).then((c) => c.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
        return res;
      })),
    );
    return;
  }

  if (url.origin !== self.location.origin) return; // API e outros: rede direta

  // A query string (?c=...) é ignorada: a mesma página serve todos os links.
  const key = url.origin + url.pathname;
  event.respondWith(
    caches.open(CACHE_VERSION).then((cache) =>
      cache.match(key, { ignoreSearch: true }).then((hit) => {
        const network = fetch(req)
          .then((res) => {
            if (res && res.ok && res.type === 'basic') cache.put(key, res.clone());
            return res;
          })
          .catch(() => hit);
        return hit || network;
      }),
    ),
  );
});
