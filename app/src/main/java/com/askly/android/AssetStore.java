package com.askly.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Serves the app's files by original URL path from two places:
 *   1. UPDATES: files downloaded from the server (internal storage). These win.
 *   2. BASE VERSION: the copy of the web app shipped inside the APK (assets/web/...).
 * So the very first launch (and any offline launch) opens the bundled version, and
 * updates from the server are layered on top of it, file by file.
 *
 * A file is only replaced when the server's copy really differs. The server's ETag /
 * Last-Modified is remembered per file, so later checks are tiny "304 Not Modified" answers.
 */
final class AssetStore {

    interface Progress { void onProgress(int done, int total); }
    interface Completion { void onDone(List<String> errors, List<String> updated); }

    private static final String BUNDLE_ROOT = "web";

    private static AssetStore instance;

    static synchronized void init(Context ctx) {
        if (instance == null) instance = new AssetStore(ctx.getApplicationContext());
    }

    static AssetStore get() { return instance; }

    private final File dir;
    private final File indexFile;
    private final AssetManager assets;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object indexLock = new Object();
    private JSONObject index;

    private AssetStore(Context ctx) {
        dir = new File(ctx.getFilesDir(), "AsklyAssets");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        indexFile = new File(ctx.getFilesDir(), "AsklyAssets.index.json");
        assets = ctx.getAssets();
        index = loadIndex();
        resetIfNewBuild(ctx);
    }

    /**
     * A freshly installed / updated APK carries a (possibly newer) base version. Drop the files
     * downloaded by an older build once, so the new base version is what opens first; the
     * background check then layers the server's updates back on top.
     */
    private void resetIfNewBuild(Context ctx) {
        try {
            long stamp = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).lastUpdateTime;
            SharedPreferences sp = ctx.getSharedPreferences("askly_assets", Context.MODE_PRIVATE);
            if (sp.getLong("bundleStamp", -1L) != stamp) {
                wipeAll();
                //noinspection ResultOfMethodCallIgnored
                new File(new File(ctx.getFilesDir(), "AsklyManifest"), "native-requirements.cached.json").delete();
                sp.edit().putLong("bundleStamp", stamp).apply();
            }
        } catch (Exception ignored) {
        }
    }

    // Same mapping as the iOS app.
    private static String safeFilename(String path) {
        if (path.equals("/")) return "__root__";
        String name = path;
        if (name.startsWith("/")) name = name.substring(1);
        if (name.endsWith("/")) name = name.substring(0, name.length() - 1) + "__index__";
        name = name.replace("/", "_");
        return name.isEmpty() ? "__root__" : name;
    }

    private File fileFor(String path) { return new File(dir, safeFilename(path)); }

    /** "/" -> web/index.html, "/a/b/" -> web/a/b/index.html, "/x.js" -> web/x.js */
    private static String bundleName(String path) {
        String p = (path == null || path.isEmpty()) ? "/" : path;
        if (!p.startsWith("/")) p = "/" + p;
        if (p.endsWith("/")) p = p + "index.html";
        return BUNDLE_ROOT + p;
    }

    /** The file on disk for a path (downloaded update only), or null. */
    File fileIfExists(String path) {
        File f = fileFor(path);
        return f.isFile() ? f : null;
    }

    /** True if an UPDATE for this path has been downloaded (not the bundled copy). */
    boolean hasFile(String path) { return fileFor(path).isFile(); }

    /** Contents of the file from the bundled base version, or null. */
    private byte[] bundled(String path) {
        if (path == null || path.contains("..")) return null;
        try (InputStream in = assets.open(bundleName(path))) {
            return ManifestStore.readAll(in);
        } catch (IOException e) {
            return null;
        }
    }

    /** Downloaded update if there is one, otherwise the bundled copy, otherwise null. */
    byte[] data(String path) {
        if (path == null || path.contains("..")) return null;
        File f = fileFor(path);
        if (f.isFile()) {
            try (FileInputStream in = new FileInputStream(f)) {
                return ManifestStore.readAll(in);
            } catch (IOException ignored) {
                // fall through to the bundled copy
            }
        }
        return bundled(path);
    }

    /** True if the path can be served from an update or from the bundle. */
    boolean hasAny(String path) {
        if (hasFile(path)) return true;
        if (path == null || path.contains("..")) return false;
        try (InputStream in = assets.open(bundleName(path))) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    // ------------------------------------------------------------------
    // Checking the server for updates
    // ------------------------------------------------------------------

    /**
     * Checks the given paths against the server, in parallel, and replaces the ones that changed.
     * Individual failures are collected but don't stop the others. Callbacks arrive on the main thread.
     */
    void sync(final List<String> paths, final Progress progress, final Completion completion) {
        if (paths.isEmpty()) {
            main.post(new Runnable() {
                public void run() { completion.onDone(new ArrayList<String>(), new ArrayList<String>()); }
            });
            return;
        }
        final int total = paths.size();
        final AtomicInteger finished = new AtomicInteger(0);
        final AtomicInteger ok = new AtomicInteger(0);
        final List<String> errors = Collections.synchronizedList(new ArrayList<String>());
        final List<String> updated = Collections.synchronizedList(new ArrayList<String>());
        final ExecutorService pool = Executors.newFixedThreadPool(6);

        for (final String path : paths) {
            pool.execute(new Runnable() {
                public void run() {
                    try {
                        if (syncOne(path)) updated.add(path);
                        final int n = ok.incrementAndGet();
                        if (progress != null) {
                            main.post(new Runnable() { public void run() { progress.onProgress(n, total); } });
                        }
                    } catch (Exception e) {
                        errors.add(path + ": " + e.getMessage());
                    }
                    if (finished.incrementAndGet() == total) {
                        pool.shutdown();
                        saveIndex();
                        main.post(new Runnable() {
                            public void run() {
                                completion.onDone(new ArrayList<>(errors), new ArrayList<>(updated));
                            }
                        });
                    }
                }
            });
        }
    }

    /** Returns true if the file was replaced by a newer copy from the server. */
    private boolean syncOne(String path) throws IOException {
        byte[] existing = data(path);                       // update, else bundled copy, else null
        JSONObject meta = existing == null ? null : indexEntry(path);

        URL url = new URL(AppConfig.BASE_URL + path);
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setUseCaches(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestProperty("Cache-Control", "no-cache");
        if (meta != null) {
            String e = meta.optString("e", "");
            String m = meta.optString("m", "");
            if (!e.isEmpty()) c.setRequestProperty("If-None-Match", e);
            if (!m.isEmpty()) c.setRequestProperty("If-Modified-Since", m);
        }

        File dest = fileFor(path);
        File tmp = new File(dir, dest.getName() + ".part");
        try {
            int code = c.getResponseCode();
            if (code == 304) return false;                  // server says: unchanged
            if (code < 200 || code > 299) throw new IOException("HTTP " + code);
            String etag = c.getHeaderField("ETag");
            String lastMod = c.getHeaderField("Last-Modified");

            MessageDigest md = newDigest();
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                }
            }

            // Identical to what we already serve (e.g. the bundled copy): keep it, just remember the validators.
            if (existing != null && Arrays.equals(md.digest(), newDigest().digest(existing))) {
                remember(path, etag, lastMod);
                return false;
            }

            if (dest.exists() && !dest.delete()) throw new IOException("could not replace file");
            if (!tmp.renameTo(dest)) throw new IOException("could not save file");
            remember(path, etag, lastMod);
            return true;
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            c.disconnect();
        }
    }

    private static MessageDigest newDigest() throws IOException {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 unavailable");
        }
    }

    // ------------------------------------------------------------------
    // Remembered server validators (ETag / Last-Modified per path)
    // ------------------------------------------------------------------

    private JSONObject loadIndex() {
        if (!indexFile.isFile()) return new JSONObject();
        try (FileInputStream in = new FileInputStream(indexFile)) {
            return new JSONObject(new String(ManifestStore.readAll(in), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private JSONObject indexEntry(String path) {
        synchronized (indexLock) { return index.optJSONObject(path); }
    }

    private void remember(String path, String etag, String lastModified) {
        synchronized (indexLock) {
            try {
                if ((etag == null || etag.isEmpty()) && (lastModified == null || lastModified.isEmpty())) {
                    index.remove(path);
                    return;
                }
                JSONObject o = new JSONObject();
                o.put("e", etag == null ? "" : etag);
                o.put("m", lastModified == null ? "" : lastModified);
                index.put(path, o);
            } catch (Exception ignored) {
            }
        }
    }

    private void saveIndex() {
        synchronized (indexLock) {
            try (FileOutputStream out = new FileOutputStream(indexFile)) {
                out.write(index.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {
            }
        }
    }

    /** Drops every downloaded update: the app goes back to the bundled base version. */
    void wipeAll() {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        synchronized (indexLock) {
            index = new JSONObject();
            //noinspection ResultOfMethodCallIgnored
            indexFile.delete();
        }
    }
}
