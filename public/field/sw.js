/* Bump this version when changing any cached field asset. Never cache staff/API responses. */
importScripts('/assets/field/queue.js?v=17');
const CACHE = 'srca-field-shell-v17';
const SHELL = ['/field/offline.html', '/assets/site.css', '/assets/icon.svg', '/assets/field/queue.js?v=17', '/assets/field/app.js?v=17', '/assets/field/ui.css?v=17'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('srca-field-shell-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate' && url.pathname.startsWith('/field/')) {
    event.respondWith(fetch(event.request).catch(() => caches.match('/field/offline.html')));
  } else if (SHELL.includes(url.pathname + url.search)) {
    event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request)));
  }
});
self.addEventListener('sync', event => {
  if (event.tag === 'srca-field-outbox') event.waitUntil(self.SrcaQueue.sync().then(async result => {
    const clients = await self.clients.matchAll();
    clients.forEach(client => client.postMessage({ type: 'queue-updated', result }));
    if (result.failed) throw new Error('Some entries remain in the durable queue.');
  }));
});
