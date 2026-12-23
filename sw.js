/*
 * Thrash PDF — service worker
 * Caches application assets for offline use. User PDF documents are never
 * cached here: they only exist as in-memory object URLs during a session.
 */

const CACHE = 'thrash-pdf-v8';

const ASSETS = [
  './',
  'index.html',
  'css/style.css',
  'css/shell.css',
  'manifest.json',
  'assets/icons/icon.svg',
  'js/app.js',
  'js/shell.js',
  'js/core.js',
  'js/file-handler.js',
  'js/pdf-operations.js',
  'js/worker.js',
  'js/features/merge.js',
  'js/features/split.js',
  'js/features/compress.js',
  'js/features/rotate.js',
  'js/features/organize.js',
  'js/features/images.js',
  'js/features/pdf-to-images.js',
  'js/features/watermark.js',
  'js/features/page-numbers.js',
  'js/features/metadata.js',
  'vendor/pdf-lib.min.js',
  'vendor/jszip.min.js',
  'vendor/pdfjs/pdf.min.js',
  'vendor/pdfjs/pdf.worker.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('thrash-pdf-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only handle same-origin GET requests (app assets). Blob/data URLs and
  // cross-origin requests (none expected) pass straight through.
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Navigations go to the network first so a new deploy is picked up on the
  // next visit instead of staying pinned in the previous cache.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put('index.html', copy));
          }
          return response;
        })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request).then((response) => {
        // Runtime-cache any same-origin asset that was missed (e.g. hashed URLs)
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    }).catch(() => caches.match('index.html'))
  );
});
