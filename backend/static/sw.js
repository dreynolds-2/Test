// Minimal service worker — enables PWA "Add to Home Screen" on iOS/Android.
// We intentionally don't cache API responses so data is always fresh.

const CACHE = 'monitor-v1';
const STATIC = ['/static/style.css', '/static/app.js', '/static/manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(STATIC)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // Let API and SSE requests go straight to network
  if (url.pathname.startsWith('/api/')) return;
  // Serve index.html for root
  if (url.pathname === '/') {
    e.respondWith(fetch(e.request));
    return;
  }
  // Cache-first for static assets
  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request))
  );
});
