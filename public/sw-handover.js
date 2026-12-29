// Versions before the Update button cannot ask the player, so they are replaced straight away.
// They are recognised by a file that only they saved.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.match('registerSW.js', { ignoreSearch: true }).then((old) => { if (old) return self.skipWaiting(); }));
});
