package com.askly.android;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;

/**
 * Serves the app's files by URL path, ONLY from the web folder shipped inside the APK
 * (app/src/main/assets/web/). Never touches the network.
 * Anything an older build downloaded into internal storage is deleted at startup so it can
 * never override the bundled files.
 */
final class AssetStore {

    private static final String BUNDLE_ROOT = "web";

    private static AssetStore instance;

    static synchronized void init(Context ctx) {
        if (instance == null) instance = new AssetStore(ctx.getApplicationContext());
    }

    static AssetStore get() { return instance; }

    private final AssetManager assets;

    private AssetStore(Context ctx) {
        assets = ctx.getAssets();
        purgeOldDownloads(ctx);
    }

    private static void purgeOldDownloads(Context ctx) {
        try {
            deleteRecursive(new File(ctx.getFilesDir(), "AsklyAssets"));
            deleteRecursive(new File(ctx.getFilesDir(), "AsklyManifest"));
            //noinspection ResultOfMethodCallIgnored
            new File(ctx.getFilesDir(), "AsklyAssets.index.json").delete();
        } catch (Exception ignored) {
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteRecursive(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /** "/" -> web/index.html, "/a/b/" -> web/a/b/index.html, "/x.js" -> web/x.js */
    private static String bundleName(String path) {
        String p = (path == null || path.isEmpty()) ? "/" : path;
        if (!p.startsWith("/")) p = "/" + p;
        if (p.endsWith("/")) p = p + "index.html";
        return BUNDLE_ROOT + p;
    }

    /** Contents of the bundled file, or null. */
    byte[] data(String path) {
        if (path == null || path.contains("..")) return null;
        try (InputStream in = assets.open(bundleName(path))) {
            return readAll(in);
        } catch (IOException e) {
            return null;
        }
    }

    /** True if the bundle has this path. */
    boolean hasAny(String path) {
        if (path == null || path.contains("..")) return false;
        try (InputStream in = assets.open(bundleName(path))) {
            return true;
        } catch (IOException e) {
            return false;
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
