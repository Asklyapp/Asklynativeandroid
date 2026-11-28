package com.askly.android;

/**
 * App settings. The app is FULLY OFFLINE: it only ever serves the files inside
 * app/src/main/assets/web/ (your website folder). Nothing is downloaded or updated from a server.
 * To ship a new version: replace the contents of assets/web/, bump versionCode, build.
 */
final class AppConfig {
    private AppConfig() {}

    /** Page that opens on launch, relative to assets/web/. Falls back to /index.html if missing. */
    static final String ENTRY_PATH = "/native/app/os/srcc/home.html";
    static final String FALLBACK_ENTRY_PATH = "/index.html";

    /**
     * GitHub repo that publishes the APK releases, as "owner/repo" (must be PUBLIC).
     * On every launch the app asks GitHub for the latest release and offers to download it.
     * Leave as "OWNER/REPO" to switch the update check off.
     */
    static final String GITHUB_REPO = "OWNER/REPO";

    /**
     * Files are served to the web view from a tiny server that only listens on this device
     * (127.0.0.1). The origin is http://127.0.0.1:PORT, which browsers treat as a secure context,
     * so OPFS / IndexedDB / localStorage work. Keep the port fixed: browser storage is tied to
     * the origin, so changing it would lose saved data.
     */
    static final String LOCAL_HOST = "127.0.0.1";
    static final int LOCAL_PORT = 38771;
}
