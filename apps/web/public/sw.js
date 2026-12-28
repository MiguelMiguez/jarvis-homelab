// Minimal pass-through service worker for Chrome/Edge desktop PWA installability.
// Intentionally does NOT cache API responses, auth cookies, or SSE streams.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Pass every request straight through to the network.
});
