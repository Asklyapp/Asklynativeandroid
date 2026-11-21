package com.askly.android;

import android.os.Handler;
import android.os.Looper;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Same flow as AppViewModel on iOS:
 *  - first launch (or incomplete download): fetch manifest, download the
 *    priority files, open the app, keep downloading the rest silently.
 *  - later launches with everything on disk: open immediately, no network.
 *  - performAppUpdate(): wipe everything and start again from scratch.
 * All callbacks to the Listener happen on the main thread.
 */
final class AppController {

    interface Listener {
        void onLoadingChanged(boolean loading, int progress, int total, String error);
        /** The entry page can be opened. forceReload = reload even if already open. */
        void onEntryReady(String entryPath, boolean forceReload);
    }

    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();

    private boolean isLoading = true;
    private int progress = 0;
    private int total = 1;
    private String error = null;
    private boolean busy = false;
    private boolean forceReloadOnOpen = false;

    private final Runnable retryRunnable = new Runnable() { public void run() { retryNow(); } };

    AppController(Listener listener) { this.listener = listener; }

    private void publish() { listener.onLoadingChanged(isLoading, progress, total, error); }

    // MARK: - Launch

    void startUpOrSync() {
        RemoteManifest cached = ManifestStore.get().cached();
        if (cached != null && AssetStore.get().hasAllAssets(cached)) {
            // Fully downloaded already: open now, don't touch the network.
            isLoading = false;
            error = null;
            publish();
            listener.onEntryReady(cached.entryPath, false);
            return;
        }
        fetchManifestThenDownload();
    }

    /** Called by window.updateNativeApp(). */
    void performAppUpdate() {
        main.removeCallbacks(retryRunnable);
        AssetStore.get().wipeAll();
        ManifestStore.get().wipe();
        isLoading = true;
        progress = 0;
        total = 1;
        error = null;
        forceReloadOnOpen = true;
        publish();
        fetchManifestThenDownload();
    }

    /** Call when the app returns to the foreground. */
    void onForeground() {
        if (isLoading && !busy) retryNow();
    }

    // MARK: - Manifest -> download

    private void fetchManifestThenDownload() {
        isLoading = true;
        error = null;
        busy = true;
        publish();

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
                        if (manifest != null) {
                            downloadEverything(manifest);
                            return;
                        }
                        RemoteManifest cached = ManifestStore.get().cached();
                        if (cached != null) {
                            // Couldn't check for updates; carry on with what we have.
                            downloadEverything(cached);
                        } else {
                            // Nothing cached, nothing hardcoded: can't start yet.
                            busy = false;
                            error = fail;
                            publish();
                            scheduleRetry();
                        }
                    }
                });
            }
        });
    }

    private void downloadEverything(final RemoteManifest manifest) {
        final List<String> needed = AssetStore.get().missingPriorityAssets(manifest);

        if (needed.isEmpty()) {
            openEntry(manifest);
            return;
        }

        busy = true;
        total = needed.size();
        progress = 0;
        publish();

        AssetStore.get().download(needed, new AssetStore.Progress() {
            public void onProgress(int done, int tot) {
                progress = done;
                total = tot;
                publish();
            }
        }, new AssetStore.Completion() {
            public void onDone(List<String> errors) {
                if (errors.isEmpty()) {
                    openEntry(manifest);
                } else {
                    busy = false;
                    error = errors.get(0);
                    publish();
                    scheduleRetry();
                }
            }
        });
    }

    private void openEntry(RemoteManifest manifest) {
        busy = false;
        isLoading = false;
        error = null;
        publish();
        boolean force = forceReloadOnOpen;
        forceReloadOnOpen = false;
        listener.onEntryReady(manifest.entryPath, force);
        syncRemainingInBackground(manifest);
    }

    /** Everything else keeps downloading silently while the app is already usable. */
    private void syncRemainingInBackground(RemoteManifest manifest) {
        List<String> rest = AssetStore.get().missingAssets(manifest);
        if (rest.isEmpty()) return;
        AssetStore.get().download(rest, null, new AssetStore.Completion() {
            public void onDone(List<String> errors) { /* best effort; retried next launch */ }
        });
    }

    // MARK: - Retry

    private void scheduleRetry() {
        main.removeCallbacks(retryRunnable);
        main.postDelayed(retryRunnable, 5000);
    }

    private void retryNow() {
        main.removeCallbacks(retryRunnable);
        RemoteManifest cached = ManifestStore.get().cached();
        if (cached != null) downloadEverything(cached);
        else fetchManifestThenDownload();
    }
}
