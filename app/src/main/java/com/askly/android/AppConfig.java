package com.askly.android;

/**
 * EDIT THIS FILE TO CHANGE THE APP'S SOURCE URL.
 * (Mirrors Config.swift on iOS.)
 *
 * No file paths live here. What to download and which page to open comes
 * ONLY from native-requirements.json, fetched from BASE_URL + MANIFEST_PATH.
 */
final class AppConfig {
    private AppConfig() {}

    /** The real server your app's files are downloaded from. */
    static final String BASE_URL = "https://betaaskly.vercel.app";

    static final String MANIFEST_PATH = "/native/app/os/src/native-requirements.json";

    /**
     * Downloaded files are served to the web view from a tiny server that
     * only listens on this device (127.0.0.1). The origin is
     * http://127.0.0.1:PORT, which browsers treat as a secure context, so
     * OPFS / IndexedDB / localStorage work. Keep the port fixed: browser
     * storage is tied to the origin, so changing it would lose saved data.
     */
    static final String LOCAL_HOST = "127.0.0.1";
    static final int LOCAL_PORT = 38771;
}
