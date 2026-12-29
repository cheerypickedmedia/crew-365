// Notifications arrive empty, so ask the app what to say. No page is ever cached.
self.addEventListener('push', e => e.waitUntil((async () => {
  let m = { title: 'Crew 365', body: "Open the app to see who's done today." };
  try { const r = await fetch('/api/alert'); if (r.ok) m = await r.json(); } catch {}
  await self.registration.showNotification(m.title, { body: m.body, icon: '/icon-180.png', tag: 'today' });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(w => (w[0] ? w[0].focus() : clients.openWindow('/group'))));
});
