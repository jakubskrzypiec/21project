/* Panel 21project jako aplikacja na telefonie: odbiera powiadomienia push
   i po kliknięciu otwiera właściwe miejsce w panelu. Niczego nie zapisuje offline —
   panel zawsze pokazuje świeże dane z serwera. */
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: '21project', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '21project', {
    body: d.body || '',
    icon: '/admin/assets/icon-192.png',
    badge: '/admin/assets/icon-192.png',
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    data: { url: d.url || '/admin/#/plan' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/admin/#/plan', self.location.origin).href;
  e.waitUntil((async () => {
    const okna = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const panel = okna.find((c) => c.url.startsWith(`${self.location.origin}/admin`));
    if (panel) {
      await panel.focus();
      panel.postMessage({ typ: 'otworz', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
