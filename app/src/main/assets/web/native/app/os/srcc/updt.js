const APP_VERSION = '5.0.8';

// Android app wrapper (set by the app's bridge before any page script runs): the app is fully
// offline and updated through APK releases, so the server-side update / force-update / OS checks
// below are disabled there. (Other platforms behave exactly as before.)
const IS_ANDROID_WRAPPER = !!window.AsklyNativeKB;

// ===== STARTUP GATE =====
// Popups (update modal, OS-unsupported screen, what's-new) should never appear
// while the app is still busy loading — it looks broken. So we timestamp when
// this script started, and any function that shows a popup awaits this gate
// first. The underlying check (RPC call, fetch, etc.) still runs immediately;
// only the *visual* popup is delayed until at least 3s after startup.
const SCRIPT_START_TIME = Date.now();
const MIN_DELAY_BEFORE_POPUP_MS = 10;

function waitForStartupGate() {
    const elapsed = Date.now() - SCRIPT_START_TIME;
    const remaining = MIN_DELAY_BEFORE_POPUP_MS - elapsed;
    if (remaining <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, remaining));
}

// ===== SUPABASE CLIENT =====
// script.js creates the real client asynchronously (loads /connect/Supabase.js,
// then calls createClient) and exposes it as window.asklySupabase once ready.
// There's no guaranteed ordering between that and this file's own init, so we
// poll briefly rather than assuming it already exists.
function waitForSupabaseClient(timeoutMs = 8000, intervalMs = 30) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
            if (window.asklySupabase) return resolve(window.asklySupabase);
            if (Date.now() - start >= timeoutMs) return reject(new Error('Supabase client not ready in time'));
            setTimeout(check, intervalMs);
        };
        check();
    });
}

// ===== INDEXEDDB CACHE SYSTEM =====
let cachedDBInstance = null;
let dbInitPromise = null;

async function initCacheDB() {
    if (cachedDBInstance && cachedDBInstance.name) return cachedDBInstance;
    if (dbInitPromise) return dbInitPromise;
    dbInitPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('MusicAppCache', 1);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
        };
        request.onsuccess = () => {
            cachedDBInstance = request.result;
            cachedDBInstance.onclose = () => { cachedDBInstance = null; dbInitPromise = null; };
            resolve(cachedDBInstance);
        };
        request.onerror = () => { dbInitPromise = null; reject(request.error); };
    });
    return dbInitPromise;
}

async function cacheToDevice(type, id, data) {
    if (!id || !data) return;
    try {
        const db = await initCacheDB();
        return new Promise((resolve) => {
            const tx = db.transaction(type, 'readwrite');
            const store = tx.objectStore(type);
            store.put({ id, data, cached_at: Date.now() });
            tx.oncomplete = () => resolve();
        });
    } catch (error) { console.warn('Cache error:', error); }
}

async function getCachedData(type, id) {
    if (!id) return null;
    try {
        const db = await initCacheDB();
        const tx = db.transaction(type, 'readonly');
        const store = tx.objectStore(type);
        return new Promise((resolve) => {
            const req = store.get(id);
            req.onsuccess = () => resolve(req.result?.data || null);
        });
    } catch (error) { return null; }
}

async function getAllCached(type) {
    try {
        const db = await initCacheDB();
        const tx = db.transaction(type, 'readonly');
        const store = tx.objectStore(type);
        return new Promise((resolve) => {
            const req = store.getAll();
            req.onsuccess = () => resolve((req.result || []).map(item => item.data));
        });
    } catch (error) { return []; }
}

// ===== PLATFORM / OS DETECTION =====
// Mirrors the `deviceVersion` parsing already used in script.js, but split into
// separate platform + OS-major-version fields for the RPC call.
function detectPlatformAndOSVersion() {
    const ua = window.navigator.userAgent;

    const ios = ua.match(/OS (\d+)_(\d+)_?(\d+)?/i);
    if (ios) {
        return { platform: 'ios', osVersion: `${ios[1]}.${ios[2]}.${ios[3] || '0'}` };
    }

    const android = ua.match(/Android (\d+(?:\.\d+)?)/i);
    if (android) {
        return { platform: 'android', osVersion: android[1] };
    }

    return { platform: null, osVersion: null };
}

// ===== UPDATE CHECK SYSTEM =====
let updateCheckInterval = null;

async function checkForUpdates() {
    if (IS_ANDROID_WRAPPER) return;
    if (!navigator.onLine) return;
    try {
        const { platform, osVersion } = detectPlatformAndOSVersion();
        const client = await waitForSupabaseClient();

        const { data, error } = await client.rpc('check_app_version', {
            client_app_version: APP_VERSION,
            client_platform: platform,
            client_os_version: osVersion
        });

        if (error) throw error;

        // The check itself has already happened above with no delay. Only the
        // resulting popup (if any) waits for the startup gate before showing.
        switch (data?.status) {
            case 'os_unsupported':
                await waitForStartupGate();
                showOSUnsupportedScreen();
                break;
            case 'force_update':
                await waitForStartupGate();
                showUpdateModal({ version: data.latest_version, forced: true });
                break;
            case 'update_available':
                await waitForStartupGate();
                showUpdateModal({ version: data.latest_version, forced: false });
                break;
            case 'ok':
            default:
                break;
        }
    } catch (error) { console.error('❌ Update check failed:', error); }
}

function startUpdateCheckInterval() {
    if (updateCheckInterval) clearInterval(updateCheckInterval);
    checkForUpdates();
    updateCheckInterval = setInterval(checkForUpdates, 30 * 60 * 1000);
}

// ===== THE NEW IOS-STYLE UI FUNCTIONS =====

function createIOSPopup(contentHTML, { dismissible = true } = {}) {
    const popup = document.createElement('div');
    popup.className = 'ios-popup-container';
    popup.innerHTML = `
        <div class="ios-overlay"></div>
        <div class="ios-sheet">
            <div class="ios-content">
                ${contentHTML}
            </div>
        </div>
    `;
    document.body.appendChild(popup);

    if (!dismissible) {
        // Block all dismissal paths: no overlay-tap-to-close, no escape key.
        popup.querySelector('.ios-overlay').onclick = (e) => e.stopPropagation();
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && document.body.contains(popup)) e.stopPropagation();
        }, true);
    }

    return popup;
}

// versionInfo: { version, forced }
function showUpdateModal(versionInfo) {
    const forced = !!versionInfo.forced;

    const popup = createIOSPopup(`
        <div class="ios-header">
            <h1 class="ios-title">${forced ? 'Update Required' : 'Update Available'}</h1>
            <p class="ios-subtitle">Version ${versionInfo.version}</p>
        </div>
        <div class="ios-scroll-area">
            <p style="text-align:center; color:#8e8e93;">
                ${forced
                    ? 'This version of the app is no longer supported. Please update to continue.'
                    : 'A new version is available.'}
            </p>
        </div>
        <div class="ios-footer">
            <button class="ios-btn-primary" id="confirm-update">Update Now</button>
            ${forced ? '' : '<button class="ios-btn-secondary" id="cancel-update">Later</button>'}
        </div>
    `, { dismissible: !forced });

    const close = () => popup.remove();
    if (!forced) {
        popup.querySelector('#cancel-update').onclick = close;
        popup.querySelector('.ios-overlay').onclick = close;
    }

    popup.querySelector('#confirm-update').onclick = async () => {
        popup.remove();
        if (window.updateNativeApp) {
            window.updateNativeApp();
        }

        const loading = createIOSPopup(`
            <h1 class="ios-title" style="text-align:center">Updating...</h1>
            <div style="margin:24px 0 4px;background:#e5e5ea;border-radius:99px;height:4px;overflow:hidden;">
                <div id="updt-bar" style="height:100%;width:0%;background:#007aff;border-radius:99px;transition:width 0.4s ease;"></div>
            </div>
        `, { dismissible: false });

        const bar = loading.querySelector('#updt-bar');
        const setProgress = (pct) => { bar.style.width = pct + '%'; };

        try {
            setProgress(10);
            const registrations = await navigator.serviceWorker.getRegistrations();
            for (let r of registrations) await r.unregister();
            setProgress(50);

            const keys = await caches.keys();
            for (let k of keys) await caches.delete(k);
            setProgress(90);

            setTimeout(() => {
                setProgress(100);
                setTimeout(() => {
                    loading.remove();
                    createIOSPopup(`
                        <div style="text-align:center">
                            <div style="font-size:40px; margin-bottom:10px;">🎵</div>
                            <h1 class="ios-title">Update Ready</h1>
                            <p style="color:#636366; margin-bottom:20px;">Please restart the app to apply changes.</p>
                            <button class="ios-btn-primary" onclick="location.reload()">Restart Now</button>
                        </div>
                    `, { dismissible: false });
                }, 400);
            }, 400);
        } catch (e) {
            alert('Update failed.');
            loading.remove();
        }
    };
}

// Full-screen, non-dismissible dead-end for devices whose OS is below the
// minimum supported version. Updating the app won't fix this, so no buttons.
function showOSUnsupportedScreen() {
    createIOSPopup(`
        <div style="text-align:center">
            <h1 class="ios-title">Your OS Is Not Supported</h1>
            <p style="color:#636366; margin-top:12px;">
                Your device's operating system version is no longer supported by this app.
                Please update your OS to continue.
            </p>
        </div>
    `, { dismissible: false });
}

async function showWhatsNewModal() {
    let changes = '';
    try {
        const res = await fetch('/native/app/os/srcc/version.json?t=' + Date.now(), { cache: 'no-store' });
        const data = await res.json();
        changes = data?.releaseNotes?.changes?.map(c => `
            <div class="ios-feature-item">
                <div class="ios-feature-icon"></div>
                <div class="ios-feature-text">${c}</div>
            </div>
        `).join('');
    } catch (e) {}

    // Fetch above runs immediately; only the popup itself waits for the gate.
    await waitForStartupGate();

    const popup = createIOSPopup(`
        <div class="ios-header">
            <h1 class="ios-title">What's New</h1>
            <p class="ios-subtitle">Version ${APP_VERSION}</p>
        </div>
        <div class="ios-scroll-area">${changes || '<p>Performance updates and bug fixes.</p>'}</div>
        <div class="ios-footer">
            <button class="ios-btn-primary" style="width:100%" id="close-wn">Continue</button>
        </div>
    `);

    popup.querySelector('#close-wn').onclick = () => popup.remove();
    popup.querySelector('.ios-overlay').onclick = () => popup.remove();
}

// ===== LIFECYCLE =====
window.addEventListener('online', () => setTimeout(checkForUpdates, 2000));

document.addEventListener('DOMContentLoaded', () => {
    initCacheDB().catch(() => {});
    checkForUpdates();
    const lastSeen = localStorage.getItem('lastSeenVersion');
    if (lastSeen && lastSeen !== APP_VERSION) {
        showWhatsNewModal();
        localStorage.setItem('lastSeenVersion', APP_VERSION);
    } else if (!lastSeen) {
        localStorage.setItem('lastSeenVersion', APP_VERSION);
    }
});

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/service-worker.js').catch(() => {});
    });
}
