/* Offline cache.
 * - Pictures, signs and audio (assets/): taken from the cache first, kept until the app removes them.
 *   They are saved the first time they are shown, or all at once from the settings ("download").
 * - The app itself (html, css, js, data): from the network first so updates arrive, the cache when offline. */
const SHELL = 'permis-shell-v40';
const MEDIA = 'permis-media-v1';
const CORE = ['./', 'index.html', 'manifest.webmanifest',
  'css/styles.css?v=40',
  'js/app.js?v=40',
  'data/series.js?v=40',
  'data/signs.js?v=40',
  'data/lessons.js?v=40',
  'data/rules.js?v=40',
  'data/infractions.js?v=40',
  'data/lights.js?v=40',
  'data/signs-guide.js?v=40',
  'js/i18n.js?v=40',
  'js/drive.js?v=40',
  'data/i18n/ar.js?v=40',
  'data/i18n/zgh.js?v=40',
  'js/drive/index.js?v=40',
  'js/drive/engine.js?v=40',
  'js/drive/maneuvers.js?v=40',
  'js/drive/city.js?v=40'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== MEDIA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/assets/')) {
    e.respondWith(caches.open(MEDIA).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: false }).then((hit) => hit || caches.match('index.html'))));
});
