// Only portfolio routes/assets. Does not share the original app's field queue or service worker.
const CACHE = 'srca-portfolio-v1';
const SHELL = ['/field', '/field/', '/demo.js', '/demo.css', '/assets/site.css', '/assets/admin-base.css', '/assets/admin-ui.css', '/assets/images/logo-mark.webp'];
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL))); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).then(response => { if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); } return response; }).catch(() => caches.match(event.request)));
});
