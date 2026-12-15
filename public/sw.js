/* VintageFolio service worker: PWA lifecycle only (no caching, no push). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
