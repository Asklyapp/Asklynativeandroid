package com.askly.android;

import android.os.Handler;
import android.os.Looper;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Launch flow:
 *  1. Open the app IMMEDIATELY from what is on the device: the base version shipped inside the
 *     APK, plus any updates downloaded earlier. No loading screen, works offline.
 *  2. In the background, fetch native-requirements.json from the server.
 *  3. Check every file in it against the server and replace only the ones that changed.
 *     Updated files are used the next time the app opens (the page that is open isn't reloaded).
 *  4. performAppUpdate() (window.updateNativeApp()): drop all downloaded updates, re-check
 *     everything, and reload the app.
 * All callbacks to the Listener happen on the main thread.
 */
final class AppController {

    interface Listener {
        void onLoadingChanged(boolean loading, int progress, int total, String error);
        /** The entry page can be opened. forceReload = reload even if already open. */
        void onEntryReady(String entryPath, boolean forceReload);
    }

    private static final long RECHECK_AFTER_MS = 30L * 60L * 1000L;

    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();

    private boolean isLoading = false;
    private int progress = 0;
    private int total = 1;
    private String error = null;
    private boolean busy = false;
    private boolean entryOpen = false;
    private boolean forceReloadOnOpen = false;
    private long lastCheckMs = 0;

    private final Runnable retryRunnable = new Runnable() { public void run() { retryNow(); } };

    AppController(Listener listener) { this.listener = listener; }

    private void publish() { listener.onLoadingChanged(isLoading, progress, total, error); }

    // MARK: - Launch

    void startUpOrSync() {
        RemoteManifest m = ManifestStore.get().current();   // last server manifest, else the bundled one
        if (m != null) {
            isLoading = false;
            error = null;
            publish();
            entryOpen = true;
            listener.onEntryReady(m.entryPath, false);
        } else {
            // No bundled copy at all (shouldn't happen): old behaviour, wait for the server.
            isLoading = true;
            publish();
        }
        checkForUpdates(false);
    }

    /** Called by window.updateNativeApp(). */
    void performAppUpdate() {
        main.removeCallbacks(retryRunnable);
        AssetStore.get().wipeAll();     // back to the bundled base version
        ManifestStore.get().wipe();
        isLoading = true;
        progress = 0;
        total = 1;
        error = null;
        forceReloadOnOpen = true;
        publish();
        checkForUpdates(true);
    }

    /** Call when the app returns to the foreground. */
    void onForeground() {
        if (busy) return;
        boolean due = System.currentTimeMillis() - lastCheckMs > RECHECK_AFTER_MS;
        if (isLoading || forceReloadOnOpen || due) checkForUpdates(forceReloadOnOpen);
    }

    // MARK: - Manifest -> check files

    private void checkForUpdates(final boolean forced) {
        if (busy) return;
        busy = true;

        bg.execute(new Runnable() {
            public void run() {
                RemoteManifest fetched = null;
                String failure = null;
                try {
                    fetched = ManifestStore.get().refresh();
                } catch (Exception e) {
                    failure = String.valueOf(e.getMessage());
                }
                final RemoteManifest manifest = fetched;
                final String fail = failure;
                main.post(new Runnable() {
                    public void run() {
                        RemoteManifest m = manifest != null ? manifest : ManifestStore.get().current();
                        if (m == null) {
                            // Nothing bundled, nothing cached, no network: can't start yet.
                            busy = false;
                            error = fail;
                            publish();
                            scheduleRetry();
                            return;
                        }
                        if (manifest == null) {
                            // Couldn't reach the server. Keep running on what is on the device.
                            // No retry timer: the next launch / return to the app checks again.
                            busy = false;
                            if (forced || !entryOpen) openEntry(m);
                            return;
                        }
                        runSync(m, forced);
                    }
                });
            }
        });
    }

    private void runSync(final RemoteManifest m, final boolean forced) {
        // The loading screen only shows when the app can't open yet, or during a forced update.
        final boolean overlay = forced || !entryOpen;
        final List<String> first = overlay ? new ArrayList<String>(m.priorityAssets) : new ArrayList<String>();

        if (overlay) {
            isLoading = true;
            total = Math.max(1, first.size());
            progress = 0;
            publish();
        }

        AssetStore.get().sync(first, overlay ? new AssetStore.Progress() {
            public void onProgress(int done, int tot) {
                progress = done;
                total = tot;
                publish();
            }
        } : null, new AssetStore.Completion() {
            public void onDone(List<String> errors, List<String> updated) {
                if (overlay) {
                    // Failing to reach a file is fine as long as the entry page can still be served.
                    boolean usable = errors.isEmpty() || AssetStore.get().hasAny(m.entryPath);
                    if (!usable) {
                        busy = false;
                        error = errors.get(0);
                        publish();
                        scheduleRetry();
                        return;
                    }
                    openEntry(m);
                }
                syncRest(m, first);
            }
        });
    }

    private void openEntry(RemoteManifest m) {
        isLoading = false;
        error = null;
        publish();
        boolean force = forceReloadOnOpen;
        forceReloadOnOpen = false;
        entryOpen = true;
        listener.onEntryReady(m.entryPath, force);
    }

    /** Everything else is checked silently while the app is already usable. */
    private void syncRest(RemoteManifest m, List<String> alreadyDone) {
        List<String> rest = new ArrayList<>();
        for (String p : m.assetList) if (!alreadyDone.contains(p)) rest.add(p);
        AssetStore.get().sync(rest, null, new AssetStore.Completion() {
            public void onDone(List<String> errors, List<String> updated) {
                busy = false;
                lastCheckMs = System.currentTimeMillis();
                // Best effort: anything that failed is checked again on a later launch / foreground.
            }
        });
    }

    // MARK: - Retry

    private void scheduleRetry() {
        main.removeCallbacks(retryRunnable);
        main.postDelayed(retryRunnable, 5000);
    }

    private void retryNow() {
        main.removeCallbacks(retryRunnable);
        if (busy) return;
        checkForUpdates(forceReloadOnOpen);
    }
}
