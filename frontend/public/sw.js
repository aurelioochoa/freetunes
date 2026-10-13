/* freetunes service worker: offline shell for the local UI.
 * Local-first app — cache the shell (index + docs) so Settings and the
 * built-in user guide open even when the dev server restarts. USB data
 * always goes to the network; only GET navigations fall back to cache.
 */
const CACHE = 'freetunes-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Never cache backend API traffic — only the local shell.
  if (url.pathname.startsWith('/sync') || url.pathname.startsWith('/devices') ||
      url.pathname.startsWith('/apps') || url.pathname.startsWith('/backup') ||
      url.pathname.startsWith('/files') || url.pathname.startsWith('/photos') ||
      url.pathname.startsWith('/diagnostics') || url.pathname.startsWith('/tools') ||
      url.pathname.startsWith('/screen') || url.pathname.startsWith('/firmware') ||
      url.pathname.startsWith('/flash') || url.pathname.startsWith('/storage') ||
      url.pathname.startsWith('/library') || url.pathname.startsWith('/native') ||
      url.pathname.startsWith('/health')) {
    return;
  }
  event.respondWith(
    fetch(request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(request).then((hit) => hit || caches.match('/index.html')))
  );
});
