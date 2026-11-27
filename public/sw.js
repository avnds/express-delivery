self.addEventListener('install', () => {
  console.log('[Rotix SW] Service Worker instalado');
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  console.log('[Rotix SW] Service Worker ativado');

  event.waitUntil(
    self.clients.claim()
  );
});

self.addEventListener('push', (event) => {
  console.log('[Rotix SW] Push recebido');

  let data = {
    type: 'NEW_DELIVERY',
    title: 'Rotix',
    body: 'Você recebeu uma nova notificação.',
    url: '/courier',
  };

  try {
    if (event.data) {
      data = {
        ...data,
        ...event.data.json(),
      };
    }
  } catch (error) {
    console.error(
      '[Rotix SW] Erro ao interpretar payload:',
      error
    );
  }

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        client.postMessage({
          type: data.type,
          deliveryId: data.deliveryId,
        });
      }

      if (data.type === 'NEW_DELIVERY') {
        await self.registration.showNotification(data.title, {
          body: data.body,
          icon: '/ico android.png',
          badge: '/ico android.png',
          data: {
            url: data.url || '/courier',
          },
        });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  console.log('[Rotix SW] Notificação clicada');

  event.notification.close();

  const targetUrl =
    event.notification.data?.url || '/courier';

  event.waitUntil(
    self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    }).then((clientList) => {
      for (const client of clientList) {
        if (
          client.url.includes('/courier') &&
          'focus' in client
        ) {
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// Cache apenas recursos estáticos públicos; nunca respostas autenticadas da API.
const OFFLINE_ASSETS = 'rotix-static-v1';
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/_next/static/') && url.pathname !== '/sounds/nova-entrega.mp3') return;
  event.respondWith((async () => {
    const cache = await caches.open(OFFLINE_ASSETS);
    const saved = await cache.match(event.request);
    if (saved) return saved;
    const response = await fetch(event.request);
    if (response.ok) await cache.put(event.request, response.clone());
    return response;
  })());
});



// Versão do protocolo de navegação offline. Recursos Next têm nomes com hash.
const PAGE_CACHE = 'rotix-courier-page-v2';
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api/auth/logout' || (event.request.mode === 'navigate' && url.pathname === '/login')) {
    event.waitUntil(caches.delete(PAGE_CACHE));
    return;
  }
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET' || url.pathname !== '/courier') return;
  event.respondWith((async () => {
    try {
      const response = await fetch(event.request, {cache: 'no-store'});
      const cache = await caches.open(PAGE_CACHE);
      if (response.ok && !response.redirected && response.headers.get('content-type')?.includes('text/html')) {
        await cache.put('/courier', response.clone());
      } else {
        await cache.delete('/courier');
      }
      return response;
    } catch {
      const cache = await caches.open(PAGE_CACHE);
      return await cache.match('/courier') || new Response('Abra a tela do entregador online antes de usar offline.', {status: 503, headers: {'Content-Type':'text/plain; charset=utf-8'}});
    }
  })());
});
