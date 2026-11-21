package com.askly.android;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Downloads every file the manifest calls for and serves them back by
 * original URL path. Files are written as soon as they land, so a dropped
 * connection only loses the files still in flight.
 */
final class AssetStore {

    interface Progress { void onProgress(int done, int total); }
    interface Completion { void onDone(List<String> errors); }

    private static AssetStore instance;

    static synchronized void init(Context ctx) {
        if (instance == null) instance = new AssetStore(ctx.getApplicationContext());
    }

    static AssetStore get() { return instance; }

    private final File dir;
    private final Handler main = new Handler(Looper.getMainLooper());

    private AssetStore(Context ctx) {
        dir = new File(ctx.getFilesDir(), "AsklyAssets");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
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

    /** The file on disk for a path, or null if it isn't downloaded. */
    File fileIfExists(String path) {
        File f = fileFor(path);
        return f.isFile() ? f : null;
    }

    boolean hasFile(String path) { return fileFor(path).isFile(); }

    /** Contents of a downloaded file, or null if missing. */
    byte[] data(String path) {
        File f = fileFor(path);
        if (!f.isFile()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            return ManifestStore.readAll(in);
        } catch (IOException e) {
            return null;
        }
    }

    List<String> missingAssets(RemoteManifest m) {
        List<String> out = new ArrayList<>();
        for (String p : m.assetList) if (!hasFile(p)) out.add(p);
        return out;
    }

    List<String> missingPriorityAssets(RemoteManifest m) {
        List<String> out = new ArrayList<>();
        for (String p : m.priorityAssets) if (!hasFile(p)) out.add(p);
        return out;
    }

    boolean hasAllAssets(RemoteManifest m) {
        for (String p : m.assetList) if (!hasFile(p)) return false;
        return true;
    }

    /**
     * Downloads the given paths in parallel. Individual failures are
     * collected but don't stop the others. Callbacks arrive on the main thread.
     */
    void download(final List<String> paths, final Progress progress, final Completion completion) {
        if (paths.isEmpty()) {
            main.post(new Runnable() { public void run() { completion.onDone(new ArrayList<String>()); } });
            return;
        }
        final int total = paths.size();
        final AtomicInteger finished = new AtomicInteger(0);
        final AtomicInteger succeeded = new AtomicInteger(0);
        final List<String> errors = Collections.synchronizedList(new ArrayList<String>());
        final ExecutorService pool = Executors.newFixedThreadPool(6);

        for (final String path : paths) {
            pool.execute(new Runnable() {
                public void run() {
                    try {
                        downloadOne(path);
                        final int ok = succeeded.incrementAndGet();
                        if (progress != null) {
                            main.post(new Runnable() { public void run() { progress.onProgress(ok, total); } });
                        }
                    } catch (Exception e) {
                        errors.add(path + ": " + e.getMessage());
                    }
                    if (finished.incrementAndGet() == total) {
                        pool.shutdown();
                        main.post(new Runnable() {
                            public void run() { completion.onDone(new ArrayList<>(errors)); }
                        });
                    }
                }
            });
        }
    }

    private void downloadOne(String path) throws IOException {
        URL url = new URL(AppConfig.BASE_URL + path);
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setUseCaches(false);
        c.setConnectTimeout(20000);
        c.setReadTimeout(60000);
        c.setRequestProperty("Cache-Control", "no-cache");
        File dest = fileFor(path);
        File tmp = new File(dir, dest.getName() + ".part");
        try {
            int code = c.getResponseCode();
            if (code < 200 || code > 299) throw new IOException("HTTP " + code);
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
            if (dest.exists() && !dest.delete()) throw new IOException("could not replace file");
            if (!tmp.renameTo(dest)) throw new IOException("could not save file");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            c.disconnect();
        }
    }

    /** Wipes every downloaded file (used by updateNativeApp). */
    void wipeAll() {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) //noinspection ResultOfMethodCallIgnored
            f.delete();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
    }
}
