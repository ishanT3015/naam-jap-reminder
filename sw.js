const CACHE_NAME = 'naam-jaap-v224'; // Bump version when you make changes!
const ASSETS = ['/', '/index.html', '/styles.css', '/app.js', '/splash.js', '/manifest.json', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/sounds/ram.mp3', '/sounds/krishna.mp3', '/sounds/radha.mp3', '/sounds/shiv.mp3', '/sounds/saamba_sadashiv.mp3', '/sounds/radha_vallabh.mp3', '/sounds/waheguru.mp3', '/fonts/mukta-400-devanagari.woff2', '/fonts/mukta-400-latin.woff2', '/fonts/mukta-500-devanagari.woff2', '/fonts/mukta-500-latin.woff2', '/fonts/mukta-600-devanagari.woff2', '/fonts/mukta-600-latin.woff2', '/fonts/mukta-700-devanagari.woff2', '/fonts/mukta-700-latin.woff2', '/fonts/rozha-one-400-devanagari.woff2', '/fonts/rozha-one-400-latin.woff2', '/fonts/montserrat-500-title.woff2', '/fonts/montserrat-800-title.woff2'];

self.addEventListener('install', e => {
    // Cache each asset independently. addAll() is atomic — one 404 (e.g. a sound
    // file not shipped yet) would reject the whole install and leave the app with
    // no offline cache at all.
    e.waitUntil(caches.open(CACHE_NAME).then(cache =>
        Promise.all([...ASSETS, '/mala.js', '/mala.css', '/looks.js', '/devotional.js', '/mala.js?v=465', '/mala.css?v=466', '/looks.js?v=5', '/devotional.js?v=1', '/app.js?v=503', '/styles.css?v=569', '/assets/holo-mala/holo-mala.json', '/assets/holo-mala/foil-light.webp', '/assets/holo-mala/foil-dark.webp', '/assets/holo-mala/border-light.png', '/assets/holo-mala/border-dark.png', '/assets/holo-mala/open-light.webp', '/assets/holo-mala/open-dark.webp', '/assets/holo-mala/open-border-light.png', '/assets/holo-mala/open-border-dark.png', '/icons/app-icon-holo.png?v=1', '/assets/icons/whatsapp.png?v=1', '/assets/icons/reminders-light.png?v=1', '/assets/icons/reminders-dark.png?v=1', '/assets/icons/rate-star.png?v=1', '/splash.js?v=12', ...Array.from({ length: 11 }, (_, i) => i + 1).flatMap(n => [`/assets/wallpapers/${n}.webp`, `/assets/wallpapers/thumb-${n}.webp`])].map(url =>
            cache.add(url).catch(err => console.warn('[sw] skipped', url, err))
        ))
    ));
    self.skipWaiting(); // Immediately activate new service worker
});

self.addEventListener('activate', e => {
    // Delete ALL old caches
    e.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
        )
    );
    self.clients.claim(); // Take control of all pages immediately
});

// NETWORK-FIRST strategy: Always try to get fresh content first!
self.addEventListener('fetch', e => {
    e.respondWith(
        fetch(e.request)
            .then(response => {
                // Clone and cache the fresh response
                const responseClone = response.clone();
                caches.open(CACHE_NAME).then(cache => cache.put(e.request, responseClone));
                return response;
            })
            .catch(() => {
                // Only use cache if network fails (offline mode)
                return caches.match(e.request).then(r => r || caches.match('/index.html'));
            })
    );
});
