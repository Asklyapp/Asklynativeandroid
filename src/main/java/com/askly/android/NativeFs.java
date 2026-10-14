package com.askly.android;

import android.content.Context;
import android.net.Uri;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * Real on-disk file storage (app's private files dir) behind /__fs.
 * Used by fs-shim.js to give workers a working createSyncAccessHandle() on WebKit builds
 * that reject it. Every call goes straight to the file: nothing is cached in memory.
 */
final class NativeFs {
    private NativeFs() {}

    private static volatile File root;
    private static final long MAX_READ = 64L * 1024 * 1024;

    static void init(Context c) {
        File r = new File(c.getFilesDir(), "opfs-native");
        //noinspection ResultOfMethodCallIgnored
        r.mkdirs();
        root = r;
    }

    private static File resolve(String p) throws IOException {
        File r = root;
        if (r == null) throw new IOException("storage not ready");
        File f = r;
        if (p == null) throw new IOException("no path");
        for (String seg : p.split("/")) {
            if (seg.isEmpty()) continue;
            if (seg.equals(".") || seg.equals("..") || seg.indexOf('\0') >= 0) throw new IOException("bad path");
            f = new File(f, seg);
        }
        return f;
    }

    private static long num(Uri q, String key) throws IOException {
        try { return Long.parseLong(q.getQueryParameter(key)); }
        catch (Exception e) { throw new IOException("bad " + key); }
    }

    private static void ensureParent(File f) {
        File d = f.getParentFile();
        //noinspection ResultOfMethodCallIgnored
        if (d != null && !d.exists()) d.mkdirs();
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    static synchronized byte[] run(String op, String p, Uri q, byte[] body) throws IOException {
        if (op == null) throw new IOException("no op");
        File f = resolve(p);
        switch (op) {
            case "size":
                return String.valueOf(f.isFile() ? f.length() : 0L).getBytes();
            case "read": {
                long at = num(q, "at"), len = num(q, "len");
                if (at < 0 || len < 0 || len > MAX_READ) throw new IOException("bad range");
                if (!f.isFile()) return new byte[0];
                try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
                    long size = r.length();
                    if (at >= size) return new byte[0];
                    byte[] b = new byte[(int) Math.min(len, size - at)];
                    r.seek(at);
                    r.readFully(b);
                    return b;
                }
            }
            case "write": {
                long at = num(q, "at");
                if (at < 0) throw new IOException("bad at");
                ensureParent(f);
                try (RandomAccessFile r = new RandomAccessFile(f, "rw")) {
                    r.seek(at);
                    r.write(body);
                }
                return "ok".getBytes();
            }
            case "truncate": {
                long size = num(q, "size");
                if (size < 0) throw new IOException("bad size");
                ensureParent(f);
                try (RandomAccessFile r = new RandomAccessFile(f, "rw")) { r.setLength(size); }
                return "ok".getBytes();
            }
            case "flush":
                if (f.isFile()) {
                    try (RandomAccessFile r = new RandomAccessFile(f, "rw")) { r.getFD().sync(); }
                }
                return "ok".getBytes();
            case "delete":
                if (!f.equals(root) && f.exists()) deleteTree(f);
                return "ok".getBytes();
            default:
                throw new IOException("unknown op");
        }
    }
}
