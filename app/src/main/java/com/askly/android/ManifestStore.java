package com.askly.android;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Fetches native-requirements.json and caches the last good copy on disk.
 * A bad/malformed manifest from the server never overwrites a good cache.
 */
final class ManifestStore {

    private static ManifestStore instance;

    static synchronized void init(Context ctx) {
        if (instance == null) instance = new ManifestStore(ctx.getApplicationContext());
    }

    static ManifestStore get() { return instance; }

    // Separate folder from AssetStore, so wiping assets doesn't wipe this.
    private final File cacheFile;
    private final Context appCtx;
    private volatile RemoteManifest cached;
    private volatile RemoteManifest bundledManifest;

    private ManifestStore(Context ctx) {
        appCtx = ctx;
        File dir = new File(ctx.getFilesDir(), "AsklyManifest");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        cacheFile = new File(dir, "native-requirements.cached.json");
        cached = readFromDisk();
    }

    RemoteManifest cached() { return cached; }

    /** The manifest that ships inside the APK (assets/web/.../native-requirements.json), or null. */
    RemoteManifest bundled() {
        RemoteManifest b = bundledManifest;
        if (b != null) return b;
        try (InputStream in = appCtx.getAssets().open("web" + AppConfig.MANIFEST_PATH)) {
            RemoteManifest m = RemoteManifest.parse(new String(readAll(in), StandardCharsets.UTF_8));
            if (m.isValid()) { bundledManifest = m; return m; }
        } catch (Exception ignored) {
        }
        return null;
    }

    /** What to run from right now: the last good server manifest, else the bundled one. */
    RemoteManifest current() {
        RemoteManifest c = cached;
        return c != null ? c : bundled();
    }

    /** Blocking. Call from a background thread. Throws on any failure. */
    RemoteManifest refresh() throws Exception {
        URL url = new URL(AppConfig.BASE_URL + AppConfig.MANIFEST_PATH);
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setUseCaches(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setRequestProperty("Cache-Control", "no-cache");
        try {
            int code = c.getResponseCode();
            if (code < 200 || code > 299) throw new IOException("manifest: HTTP " + code);
            String body = new String(readAll(c.getInputStream()), StandardCharsets.UTF_8);
            RemoteManifest decoded = RemoteManifest.parse(body);
            if (!decoded.isValid()) throw new IOException("manifest: invalid contents");

            RemoteManifest current = cached;
            if (current == null || !current.toJson().equals(decoded.toJson())) {
                writeToDisk(decoded);
                cached = decoded;
            }
            return decoded;
        } finally {
            c.disconnect();
        }
    }

    /** Clears the cached manifest so a forced update starts completely fresh. */
    void wipe() {
        //noinspection ResultOfMethodCallIgnored
        cacheFile.delete();
        cached = null;
    }

    private RemoteManifest readFromDisk() {
        if (!cacheFile.isFile()) return null;
        try (FileInputStream in = new FileInputStream(cacheFile)) {
            RemoteManifest m = RemoteManifest.parse(new String(readAll(in), StandardCharsets.UTF_8));
            return m.isValid() ? m : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void writeToDisk(RemoteManifest m) {
        try (FileOutputStream out = new FileOutputStream(cacheFile)) {
            out.write(m.toJson().getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
        return bos.toByteArray();
    }
}
