const SHELL_CACHE = 'ngsl-shell-v1';
const AUDIO_CACHE = 'ngsl-audio-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/engine.js',
  './js/storage.js',
  './js/audio.js',
  './data/words.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== AUDIO_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Audio MP3 files: cache-first, store on first fetch
  if (url.pathname.includes('/audio/') && url.pathname.endsWith('.mp3')) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          return new Response('', { status: 504, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // App shell & data: cache-first with network fallback
  event.respondWith(
    caches.match(request).then(async (cached) => {
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(request, response.clone());
        }
        return response;
      } catch {
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503 });
      }
    })
  );
});

let isCachingAudio = false;

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'CACHE_AUDIO_URLS' && Array.isArray(data.urls)) {
    event.waitUntil(cacheAudioBatch(data.urls, data.label || 'Sesler', event.source));
  }

  if (data.type === 'COUNT_CACHED_AUDIO') {
    event.waitUntil(sendCachedCount(event.source));
  }
});

async function sendCachedCount(client) {
  const cache = await caches.open(AUDIO_CACHE);
  const keys = await cache.keys();
  const count = keys.filter((req) => req.url.endsWith('.mp3')).length;
  const msg = { type: 'AUDIO_CACHE_COUNT', count };
  if (client && client.postMessage) {
    client.postMessage(msg);
  } else {
    const clients = await self.clients.matchAll({ includeUncontrolled: true });
    clients.forEach((c) => c.postMessage(msg));
  }
}

async function broadcast(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  clients.forEach((c) => c.postMessage(msg));
}

async function cacheAudioBatch(urls, label, sourceClient) {
  if (isCachingAudio) {
    await broadcast({ type: 'AUDIO_CACHE_BUSY' });
    return;
  }
  isCachingAudio = true;

  try {
    const cache = await caches.open(AUDIO_CACHE);
    const total = urls.length;
    let done = 0;
    let failed = 0;
    const BATCH_SIZE = 15;

    for (let i = 0; i < total; i += BATCH_SIZE) {
      const slice = urls.slice(i, i + BATCH_SIZE);
      await Promise.all(
        slice.map(async (rawUrl) => {
          const absUrl = new URL(rawUrl, self.location.href).href;
          try {
            const existing = await cache.match(absUrl);
            if (!existing) {
              const resp = await fetch(absUrl);
              if (resp && resp.ok) {
                await cache.put(absUrl, resp);
              } else {
                failed += 1;
              }
            }
          } catch {
            failed += 1;
          } finally {
            done += 1;
          }
        })
      );

      await broadcast({
        type: 'AUDIO_CACHE_PROGRESS',
        label,
        done,
        total,
        failed,
        finished: done === total,
      });
    }

    await sendCachedCount(sourceClient);
  } finally {
    isCachingAudio = false;
  }
}
