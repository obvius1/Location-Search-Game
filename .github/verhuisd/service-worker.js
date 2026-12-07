// De app is verhuisd. Deze service worker vervangt die van de oude versie op dit adres:
// hij gooit de bewaarde bestanden weg, schrijft zichzelf uit en herlaadt open vensters,
// zodat die de doorverwijzing krijgen in plaats van de oude app uit het geheugen van de gsm.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) await caches.delete(key);
        await self.registration.unregister();
        // Lukt herladen niet, dan komt de doorverwijzing bij het volgende openen: er is dan niets meer bewaard
        for (const client of await self.clients.matchAll({ type: 'window' })) await client.navigate(client.url).catch(() => {});
    })());
});
