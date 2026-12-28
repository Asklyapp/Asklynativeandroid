package com.askly.android;

/**
 * App settings. The app is FULLY OFFLINE: it only ever serves the files inside
 * app/src/main/assets/web/ (your website folder). Nothing is downloaded into the web view.
 * To ship a new version: replace the contents of assets/web/, bump "version" in
 * assets/web/native/app/os/srcc/version.json, push. The workflow builds the APK and publishes it as
 * release "v<version>"; older installs then see the blocking "Askly is out of date" screen.
 */
final class AppConfig {
    private AppConfig() {}

    /** Page that opens on launch, relative to assets/web/. Falls back to /index.html if missing. */
    static final String ENTRY_PATH = "/native/app/os/srcc/home.html";
    static final String FALLBACK_ENTRY_PATH = "/index.html";

    /**
     * false = the web view runs full screen under the navigation bar; the app only REPORTS the bar
     * height (--native-nav-bottom) and your page reserves the space.
     * true  = the app keeps the web view above the navigation bar itself (page never sees it).
     */
    static final boolean NATIVE_NAV_SPACER = true;

    /**
     * Minimum space (dp) kept free at the bottom for the system navigation bar. 0 = automatic.
     * If the 3 buttons are ever still covered on some phone, set this to 48.
     */
    static final int NAV_BAR_MIN_DP = 0;

    /**
     * GitHub repos that publish the APK releases, as "owner/repo" (must be PUBLIC to be readable).
     * Which one is checked depends on "releaseType" in the version.json bundled in the installed app:
     *   "public"            -> GITHUB_REPO_PUBLIC (only public releases)
     *   anything else/beta  -> GITHUB_REPO_BETA   (every build)
     * On every launch the app asks GitHub for the latest release of that repo; if its version is higher
     * than the bundled version.json, the app stops and shows the full-screen update page.
     * Leave a repo as "OWNER/REPO" to switch its update check off.
     */
    static final String GITHUB_REPO_PUBLIC = "Asklyapp/Asklyapk";
    static final String GITHUB_REPO_BETA = "Asklyapp/Asklynativeandroid";

    /** Help links for phones whose WebView is too old (shown as buttons, never as raw links). */
    static final String WEBVIEW_PLAY_MARKET = "market://details?id=com.google.android.webview";
    static final String WEBVIEW_PLAY_WEB = "https://play.google.com/store/apps/details?id=com.google.android.webview";
    static final String WEBVIEW_UPTODOWN = "https://android-system-webview.en.uptodown.com/android";
    static final String HUAWEI_WEBVIEW_UPTODOWN = "https://huawei-webview.en.uptodown.com/android";

    /** Oldest Chromium that can run the app (OPFS with synchronous access handles). */
    static final int MIN_CHROMIUM = 102;

    /**
     * Files are served to the web view from a tiny server that only listens on this device
     * (127.0.0.1). The origin is http://127.0.0.1:PORT, which browsers treat as a secure context,
     * so OPFS / IndexedDB / localStorage work. Keep the port fixed: browser storage is tied to
     * the origin, so changing it would lose saved data.
     */
    static final String LOCAL_HOST = "127.0.0.1";
    static final int LOCAL_PORT = 38771;

    /** The address the web view sees: https://APP_HOST. It never goes to the internet. */
    static final String APP_HOST = "com.askly.android";
}
