// =============================================================================
// PROMOCITY — Service Worker
// 'message' registrado sincronicamente PRIMEIRO: Chrome exige que o handler
// seja adicionado na avaliação inicial do script (não dentro de callbacks).
// =============================================================================

// ─── [1] MESSAGE ─────────────────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// =============================================================================
// Cache
// =============================================================================

const CACHE_NAME     = 'promocity-cache-v47';
const MAP_CACHE_NAME = 'promocity-map-tiles-v1';

// Máximo de tiles do mapa em cache (cada tile ~10–30 KB)
const MAP_TILE_MAX = 200;

const CORE_ASSETS = [
  './css/style.css',
  './css/ds.css',
  './js/utils.js',
  './js/supabase.js',
  './js/database.js',
  './js/auth.js',
  './js/address.js',
  './js/map.js',
  './js/ui.js',
  // pagamento.js e app.js mudam com frequência e vêm com ?v= no index —
  // NÃO precachear aqui: senão o SW servia versão velha (ex.: criar-preferencia 404)
  // por causa de caches.match(..., { ignoreSearch: true }).
  './offline.html',
  './imagem/icon-192.png',
  './imagem/icon-512.png',
  './imagem/promologo.png',
  './imagem/auth-hero.webp',
];

// ─── [2] INSTALL ─────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => {})
  );
});

// ─── [3] ACTIVATE ────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(
          keys.map((key) => {
            // Remove caches antigos, mas preserva o cache de tiles do mapa
            if (key !== CACHE_NAME && key !== MAP_CACHE_NAME) {
              return caches.delete(key);
            }
          })
        )
      ),
    ])
  );
});

// ─── [3b] PUSH: notificação na barra do celular ─────────────────────────────
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = { body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'PromoAppIvaí').slice(0, 120);
  const options = {
    body: String(d.body || '').slice(0, 300),
    icon: './imagem/icon-192.png',
    badge: './imagem/icon-192.png',
    data: { url: typeof d.url === 'string' && d.url.startsWith('promocity://') ? d.url : null },
    vibrate: [80, 40, 80],
  };
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    // avisa o app aberto para atualizar o sininho
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'pc-push' }));
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url;
  const target = url ? './?open=' + encodeURIComponent(url) : './';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin) {
        if (url) c.postMessage({ type: 'pc-open', url });
        return c.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

// ─── [4] FETCH ────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // ── Tiles do OpenStreetMap: cache-first com limite de entradas ──
  const isMapTile =
    url.hostname.endsWith('tile.openstreetmap.org') ||
    url.hostname.endsWith('tile.opentopomap.org');

  if (isMapTile) {
    event.respondWith(
      caches.open(MAP_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
          const response = await fetch(request);
          if (response && response.status === 200) {
            // Limita o tamanho do cache de tiles para não encher o disco
            const keys = await cache.keys();
            if (keys.length >= MAP_TILE_MAX) {
              await cache.delete(keys[0]);
            }
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          // Tile offline: retorna imagem cinza 256×256 como placeholder
          return new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">' +
            '<rect width="256" height="256" fill="#e5e7eb"/>' +
            '<text x="128" y="128" text-anchor="middle" dy=".3em" fill="#9ca3af" font-size="13" font-family="Arial">Sem conexão</text>' +
            '</svg>',
            { headers: { 'Content-Type': 'image/svg+xml' } }
          );
        }
      })
    );
    return;
  }

  // ── HTML: busca da rede; se offline, serve offline.html como fallback ──
  const isHtml =
    request.headers.get('Accept')?.includes('text/html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html');
  if (isHtml) {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('./offline.html').then(r => r || new Response('Sem conexão', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        }))
      )
    );
    return;
  }

  // ── env.js é gerado no build com credenciais — nunca cachear ──
  if (url.pathname.endsWith('/js/env.js') || url.pathname === '/js/env.js') return;

  // ── Requests externos (Supabase, CDNs, fontes): passa sem cache ──
  const isExternal = url.origin !== self.location.origin;
  if (isExternal) return;

  // Assets locais: cache-first (URL exata — respeita ?v= do index.html)
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() =>
          new Response('Serviço temporariamente indisponível.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          })
        );
    })
  );
});
