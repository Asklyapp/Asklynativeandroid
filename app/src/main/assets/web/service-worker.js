const CACHE_NAME = 'askly-v119';

const STATIC_ASSETS = [
    '/',
    '/S/s1.PNG',
    '/S/s2.PNG',
    '/S/s3.PNG',
    '/S/s4.PNG',
    '/icns/star.svg',
    '/native/app/os/src/ringing.txt',
    '/native/app/os/src/notification.mp3',
    '/connect/Supabase.js',
    '/fonts/Anton/Anton.css',
    '/fonts/Anton/Anton-400.woff2',
    '/fonts/ArchivoBlack/ArchivoBlack.css',
    '/fonts/ArchivoBlack/ArchivoBlack-400.woff2',
    '/fonts/Audiowide/Audiowide.css',
    '/fonts/Audiowide/Audiowide-400.woff2',
    '/fonts/BebasNeue/BebasNeue.css',
    '/fonts/BebasNeue/BebasNeue-400.woff2',
    '/fonts/BowlbyOne/BowlbyOne.css',
    '/fonts/BowlbyOne/BowlbyOne-400.woff2',
    '/fonts/Bungee/Bungee.css',
    '/fonts/Bungee/Bungee-400.woff2',
    '/fonts/BungeeInline/BungeeInline.css',
    '/fonts/BungeeInline/BungeeInline-400.woff2',
    '/fonts/BungeeShade/BungeeShade.css',
    '/fonts/BungeeShade/BungeeShade-400.woff2',
    '/fonts/Butcherman/Butcherman.css',
    '/fonts/Butcherman/Butcherman-400.woff2',
    '/fonts/ButterflyKids/ButterflyKids.css',
    '/fonts/ButterflyKids/ButterflyKids-400.woff2',
    '/fonts/Caveat/Caveat.css',
    '/fonts/Caveat/Caveat-400.woff2',
    '/fonts/Caveat/Caveat-500.woff2',
    '/fonts/Caveat/Caveat-600.woff2',
    '/fonts/Caveat/Caveat-700.woff2',
    '/fonts/ClimateCrisis/ClimateCrisis.css',
    '/fonts/ClimateCrisis/ClimateCrisis-400.woff2',
    '/fonts/DancingScript/DancingScript.css',
    '/fonts/DancingScript/DancingScript-400.woff2',
    '/fonts/DancingScript/DancingScript-500.woff2',
    '/fonts/DancingScript/DancingScript-600.woff2',
    '/fonts/DancingScript/DancingScript-700.woff2',
    '/fonts/DMSans/DMSans.css',
    '/fonts/DMSans/DMSans-400.woff2',
    '/fonts/DMSans/DMSans-500.woff2',
    '/fonts/DMSans/DMSans-600.woff2',
    '/fonts/DMSans/DMSans-700.woff2',
    '/fonts/DMSans/DMSans-800.woff2',
    '/fonts/EmilysCandy/EmilysCandy.css',
    '/fonts/EmilysCandy/EmilysCandy-400.woff2',
    '/fonts/FascinateInline/FascinateInline.css',
    '/fonts/FascinateInline/FascinateInline-400.woff2',
    '/fonts/FasterOne/FasterOne.css',
    '/fonts/FasterOne/FasterOne-400.woff2',
    '/fonts/Foldit/Foldit.css',
    '/fonts/Foldit/Foldit-400.woff2',
    '/fonts/Foldit/Foldit-500.woff2',
    '/fonts/Foldit/Foldit-600.woff2',
    '/fonts/Foldit/Foldit-700.woff2',
    '/fonts/Foldit/Foldit-800.woff2',
    '/fonts/GreatVibes/GreatVibes.css',
    '/fonts/GreatVibes/GreatVibes-400.woff2',
    '/fonts/HennyPenny/HennyPenny.css',
    '/fonts/HennyPenny/HennyPenny-400.woff2',
    '/fonts/JollyLodger/JollyLodger.css',
    '/fonts/JollyLodger/JollyLodger-400.woff2',
    '/fonts/Kablammo/Kablammo.css',
    '/fonts/Kablammo/Kablammo-400.woff2',
    '/fonts/LilitaOne/LilitaOne.css',
    '/fonts/LilitaOne/LilitaOne-400.woff2',
    '/fonts/Lobster/Lobster.css',
    '/fonts/Lobster/Lobster-400.woff2',
    '/fonts/LondrinaShadow/LondrinaShadow.css',
    '/fonts/LondrinaShadow/LondrinaShadow-400.woff2',
    '/fonts/LuckiestGuy/LuckiestGuy.css',
    '/fonts/LuckiestGuy/LuckiestGuy-400.woff2',
    '/fonts/Monofett/Monofett.css',
    '/fonts/Monofett/Monofett-400.woff2',
    '/fonts/Monoton/Monoton.css',
    '/fonts/Monoton/Monoton-400.woff2',
    '/fonts/Montserrat/Montserrat.css',
    '/fonts/Montserrat/Montserrat-400.woff2',
    '/fonts/Montserrat/Montserrat-500.woff2',
    '/fonts/Montserrat/Montserrat-600.woff2',
    '/fonts/Montserrat/Montserrat-700.woff2',
    '/fonts/Montserrat/Montserrat-800.woff2',
    '/fonts/NewRocker/NewRocker.css',
    '/fonts/NewRocker/NewRocker-400.woff2',
    '/fonts/Nosifer/Nosifer.css',
    '/fonts/Nosifer/Nosifer-400.woff2',
    '/fonts/Pacifico/Pacifico.css',
    '/fonts/Pacifico/Pacifico-400.woff2',
    '/fonts/PermanentMarker/PermanentMarker.css',
    '/fonts/PermanentMarker/PermanentMarker-400.woff2',
    '/fonts/Poppins/Poppins.css',
    '/fonts/Poppins/Poppins-400.woff2',
    '/fonts/Poppins/Poppins-500.woff2',
    '/fonts/Poppins/Poppins-600.woff2',
    '/fonts/Poppins/Poppins-700.woff2',
    '/fonts/Poppins/Poppins-800.woff2',
    '/fonts/RibeyeMarrow/RibeyeMarrow.css',
    '/fonts/RibeyeMarrow/RibeyeMarrow-400.woff2',
    '/fonts/Righteous/Righteous.css',
    '/fonts/Righteous/Righteous-400.woff2',
    '/fonts/RockSalt/RockSalt.css',
    '/fonts/RockSalt/RockSalt-400.woff2',
    '/fonts/RubikBurned/RubikBurned.css',
    '/fonts/RubikBurned/RubikBurned-400.woff2',
    '/fonts/RubikDirt/RubikDirt.css',
    '/fonts/RubikDirt/RubikDirt-400.woff2',
    '/fonts/RubikGemstones/RubikGemstones.css',
    '/fonts/RubikGemstones/RubikGemstones-400.woff2',
    '/fonts/RubikGlitch/RubikGlitch.css',
    '/fonts/RubikGlitch/RubikGlitch-400.woff2',
    '/fonts/RubikMarkerHatch/RubikMarkerHatch.css',
    '/fonts/RubikMarkerHatch/RubikMarkerHatch-400.woff2',
    '/fonts/RubikMicrobe/RubikMicrobe.css',
    '/fonts/RubikMicrobe/RubikMicrobe-400.woff2',
    '/fonts/RubikWetPaint/RubikWetPaint.css',
    '/fonts/RubikWetPaint/RubikWetPaint-400.woff2',
    '/fonts/Satisfy/Satisfy.css',
    '/fonts/Satisfy/Satisfy-400.woff2',
    '/fonts/Shojumaru/Shojumaru.css',
    '/fonts/Shojumaru/Shojumaru-400.woff2',
    '/fonts/Sixtyfour/Sixtyfour.css',
    '/fonts/Sixtyfour/Sixtyfour-400.woff2',
    '/fonts/SpaceGrotesk/SpaceGrotesk.css',
    '/fonts/SpaceGrotesk/SpaceGrotesk-400.woff2',
    '/fonts/SpaceGrotesk/SpaceGrotesk-500.woff2',
    '/fonts/SpaceGrotesk/SpaceGrotesk-600.woff2',
    '/fonts/SpaceGrotesk/SpaceGrotesk-700.woff2',
    '/fonts/Staatliches/Staatliches.css',
    '/fonts/Staatliches/Staatliches-400.woff2',
    '/fonts/SyneTactile/SyneTactile.css',
    '/fonts/SyneTactile/SyneTactile-400.woff2',
    '/fonts/Tourney/Tourney.css',
    '/fonts/Tourney/Tourney-400.woff2',
    '/fonts/Tourney/Tourney-500.woff2',
    '/fonts/Tourney/Tourney-600.woff2',
    '/fonts/Tourney/Tourney-700.woff2',
    '/fonts/Tourney/Tourney-800.woff2',
    '/fonts/Unbounded/Unbounded.css',
    '/fonts/Unbounded/Unbounded-400.woff2',
    '/fonts/Unbounded/Unbounded-500.woff2',
    '/fonts/Unbounded/Unbounded-600.woff2',
    '/fonts/Unbounded/Unbounded-700.woff2',
    '/fonts/Unbounded/Unbounded-800.woff2',
    '/fonts/fonts.css',
    '/icns/add-friend.svg',
    '/icns/addfr.PNG',
    '/icns/bot.PNG',
    '/icns/loading-light.svg',
    '/icns/loading.svg',
    '/icns/mbot.JPG',
    '/icns/noti.PNG',
    '/icns/profilep.PNG',
    '/icns/sflame.svg',
    '/icns/sys/aviation.png',
    '/icns/sys/black-history-light.png',
    '/icns/sys/black-history.png',
    '/icns/sys/icn-dark.png',
    '/icns/sys/icn-dark2.PNG',
    '/icns/sys/icn.png',
    '/icns/sys/mm-dark.PNG',
    '/icns/sys/mm.png',
    '/icns/sys/pride-dark.png',
    '/icns/sys/pride.png',
    '/icns/sys/women-history-dark.png',
    '/icns/sys/women-history.png',
    '/index.html',
    '/native/app/legal/privacy.htm',
    '/native/app/legal/terms.js',
    '/native/app/os/src/emoji.txt',
    '/native/app/os/src/manifest.json',
    '/native/app/os/src/tourguide.js',
    '/native/app/os/srcc/home.html',
    '/native/app/os/srcc/script.js',
    '/native/app/os/srcc/style.css',
    '/native/app/os/srcc/updt.js',
    '/native/app/os/srcc/version.json',
    '/native/hapticengine.js',
    '/native/kbengine.js',
    '/native/livemoderation.js',
    '/service-worker.js',
    '/storage/sql-worker.js',
    '/storage/sqlite3.js',
    '/storage/sqlite3.wasm',
    '/icns/coin.svg',
    '/themes/theme-manager.js',
    '/themes/index.json',
    '/themes/Christmas.json',
    '/themes/Halloween/icn-christmas.png',
        '/themes/Halloween.json',
    '/themes/Halloween/',
    '/icns/asklyusr.svg',
'/icns/gender.svg',
'/icns/sign.svg',
'/icns/askly-lock-animated.svg',
'/icns/age.svg',
'/icns/askly-earth.svg',
'/icns/askly-license-scratch.svg',
'/icns/askly-logo.svg'
];

const STATIC_SET = new Set(STATIC_ASSETS);
const CRITICAL = ['/', '/index.html','/native/app/os/srcc/style.css', '/native/app/os/srcc/script.js'];
const OPTIONAL = STATIC_ASSETS.filter(a => !CRITICAL.includes(a));


// ── Install: cache everything ──
self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME).then(async cache => {
            await cache.addAll(CRITICAL);
            await Promise.allSettled(
                OPTIONAL.map(a => cache.add(a).catch(() => {}))
            );
        })
    );
});


// ── MIGHT WORK IDK HELP FUCK MY LIFE  ──
self.addEventListener('activate', event => {
    event.waitUntil(
        Promise.all([
            self.clients.claim(),
            caches.keys().then(keys =>
                Promise.all(
                    keys
                    .filter(k => k !== CACHE_NAME)
                    .map(k => caches.delete(k))
                )
            )
        ])
    );
});


// ── Fetch: cache only, no network for static assets ──
self.addEventListener('fetch', event => {
    const url = new URL(event.request.url);
    
    if (url.origin !== location.origin) return;
    
    if (STATIC_SET.has(url.pathname)) {
        // Fully offline — return from cache, nothing else
        event.respondWith(caches.match(event.request));
        return;
    }
    
    // Themes folder: cache-first, refreshed in the background. Any new theme file
    // dropped into /themes works offline after its first load, no list edit needed.
    if (url.pathname.startsWith('/themes/')) {
        event.respondWith(
            caches.open(CACHE_NAME).then(async cache => {
                const hit = await cache.match(event.request);
                const refresh = fetch(event.request).then(res => {
                    if (res && res.ok) cache.put(event.request, res.clone());
                    return res;
                }).catch(() => null);
                if (hit) { event.waitUntil(refresh); return hit; }
                return (await refresh) || Response.error();
            })
        );
        return;
    }

    // Non-static (API calls etc) — normal network
    event.respondWith(fetch(event.request));
});


// ── Badge counter — service worker is the single source of truth ──
// Stored in its own cache bucket as a Response so it survives SW
// restarts (a plain JS variable would reset every time the SW spins
// down, which is most of the time on iOS).
const BADGE_CACHE = 'askly-badge-state';
const BADGE_KEY = '/__badge-count';

async function getBadgeCount() {
    const cache = await caches.open(BADGE_CACHE);
    const res = await cache.match(BADGE_KEY);
    if (!res) return 0;
    const n = parseInt(await res.text(), 10);
    return Number.isFinite(n) ? n : 0;
}

async function setBadgeCount(n) {
    const cache = await caches.open(BADGE_CACHE);
    await cache.put(BADGE_KEY, new Response(String(n)));
    if ('setAppBadge' in self.navigator) {
        if (n > 0) {
            await self.navigator.setAppBadge(n).catch(() => {});
        } else {
            await self.navigator.clearAppBadge().catch(() => {});
        }
    }
    return n;
}

async function bumpBadge() {
    const next = (await getBadgeCount()) + 1;
    return setBadgeCount(next);
}


// ── Push notifications ──
self.addEventListener('push', event => {
    let data = { title: 'New message', body: 'You have a new message' };
    if (event.data) {
        try { data = event.data.json(); } catch (e) {}
    }
    
    const options = {
        body: data.body,
        icon: data.icon || '/icon-192.png',
        badge: data.badge || '/icon-192.png',
        data: data.data,
        vibrate: [200, 100, 200],
        tag: 'message-notification',
        requireInteraction: false
    };
    
    event.waitUntil(
        (async () => {
            // Every push bumps the badge by exactly one — no server-supplied
            // count, no client-side arithmetic, one writer only.
            await bumpBadge();

            const clientList = await clients.matchAll({ type: 'window', includeUncontrolled: true });
            const appIsOpen = clientList.some(c => c.visibilityState === 'visible');
            if (appIsOpen) return;

            return self.registration.showNotification(data.title, options);
        })()
    );
});


// ── Notification click ──
self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(
        (async () => {
            await setBadgeCount(0);
            const clientList = await clients.matchAll({ type: 'window', includeUncontrolled: true });
            for (const client of clientList) {
                if ('focus' in client) return client.focus();
            }
            if (clients.openWindow) return clients.openWindow('/native/app/os/srcc/home.html');
        })()
    );
});


// ── Messages from the page — the ONLY other way the badge resets ──
// The client posts 'app-opened' the moment it becomes visible; this is
// the sole reset path, so there's no race between a client-side
// clearAppBadge() call and a push arriving mid-open.
self.addEventListener('message', event => {
    if (event.data && event.data.type === 'app-opened') {
        event.waitUntil ? event.waitUntil(setBadgeCount(0)) : setBadgeCount(0);
    }
});
