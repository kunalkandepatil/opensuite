const CACHE_NAME = 'opensuite-shell-v10';
const SHARE_DB_NAME = 'opensuite-share-target';
const SHARE_STORE_NAME = 'pending-files';

const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/assets/favicon.png',
  '/assets/icon-maskable-192.png',
  '/assets/icon-maskable-512.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/apple-touch-icon.png',
  '/fonts/BricolageGrotesque-Light.ttf',
  '/fonts/BricolageGrotesque-Regular.ttf',
  '/fonts/Evantic-Italic.ttf',
  '/fonts/Evantic-Regular.ttf',
];

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedFiles(files) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
    tx.objectStore(SHARE_STORE_NAME).put({
      id: 'latest',
      files,
      createdAt: Date.now(),
    });
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Handle PWA Share Target POST submissions locally without hitting any server.
  if (
    request.method === 'POST' &&
    url.pathname === '/' &&
    url.searchParams.get('share-target') === '1'
  ) {
    event.respondWith(
      (async () => {
        try {
          const formData = await request.formData();
          const candidates = [];
          for (const entry of formData.values()) {
            if (entry instanceof File && entry.size > 0) {
              candidates.push(entry);
            }
          }
          if (candidates.length > 0) {
            await saveSharedFiles(candidates);
          }
        } catch (err) {
          console.error('Failed to process shared files:', err);
        }
        return Response.redirect('/?shared=1', 303);
      })()
    );
    return;
  }

  if (request.method !== 'GET') return;
  // Never put sign-in redirects, account data or API responses in the offline cache.
  if (url.searchParams.has('code') || url.searchParams.has('error') ||
      /^\/(api|auth)(\/|$)/.test(url.pathname) || request.headers.has('Authorization')) return;

  // Network-first for SPA navigations with offline shell fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match('/'));
          return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Stale-while-revalidate for static bundles, fonts, icons, and WASM/PDF workers.
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/backgrounds/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname === '/qpdf.wasm'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        // Vite changes the filename whenever the asset content changes.
        if (cached && /^\/assets\/.+-[\w-]{8}\.(js|css|mjs)$/.test(url.pathname)) return cached;
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached || new Response('', { status: 504, statusText: 'Offline' }));
        return cached || networkFetch;
      })
    );
  }
});
