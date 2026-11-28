package com.askly.android;

/**
 * Offline launch flow: open the entry page straight from the files bundled in the APK.
 * No manifest, no downloads, no update checks. window.updateNativeApp() just reloads the page.
 */
final class AppController {

    interface Listener {
        void onLoadingChanged(boolean loading, int progress, int total, String error);
        /** The entry page can be opened. forceReload = reload even if already open. */
        void onEntryReady(String entryPath, boolean forceReload);
    }

    private final Listener listener;

    AppController(Listener listener) { this.listener = listener; }

    private String entry() {
        AssetStore a = AssetStore.get();
        if (a.hasAny(AppConfig.ENTRY_PATH)) return AppConfig.ENTRY_PATH;
        return AppConfig.FALLBACK_ENTRY_PATH;
    }

    void startUpOrSync() {
        listener.onLoadingChanged(false, 0, 1, null);
        listener.onEntryReady(entry(), false);
    }

    /** window.updateNativeApp(): nothing to download any more, just reload the bundled app. */
    void performAppUpdate() {
        listener.onEntryReady(entry(), true);
    }

    void onForeground() { }
}
