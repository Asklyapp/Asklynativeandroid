package com.askly.android;

import android.net.Uri;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Serves the downloaded files over http://127.0.0.1:PORT so the web view
 * sees a real (secure) origin. Only reachable from this device.
 * Sends the same COOP/COEP headers as the iOS scheme handler.
 */
final class LocalServer {

    private static LocalServer instance;

    static synchronized LocalServer start() throws IOException {
        if (instance == null) instance = new LocalServer();
        return instance;
    }

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html; charset=utf-8");
        MIME.put("htm", "text/html; charset=utf-8");
        MIME.put("css", "text/css; charset=utf-8");
        MIME.put("js", "application/javascript; charset=utf-8");
        MIME.put("mjs", "application/javascript; charset=utf-8");
        MIME.put("json", "application/json; charset=utf-8");
        MIME.put("webmanifest", "application/manifest+json; charset=utf-8");
        MIME.put("txt", "text/plain; charset=utf-8");
        MIME.put("xml", "application/xml; charset=utf-8");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("svg", "image/svg+xml");
        MIME.put("webp", "image/webp");
        MIME.put("ico", "image/x-icon");
        MIME.put("wasm", "application/wasm");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("mp3", "audio/mpeg");
        MIME.put("mp4", "video/mp4");
    }

    private final ServerSocket server;
    private final ExecutorService pool = Executors.newCachedThreadPool();

    private LocalServer() throws IOException {
        ServerSocket s = null;
        IOException last = null;
        // Normally binds the first port. Falls back only if it's somehow taken.
        for (int p = AppConfig.LOCAL_PORT; p < AppConfig.LOCAL_PORT + 10 && s == null; p++) {
            try {
                ServerSocket candidate = new ServerSocket();
                candidate.setReuseAddress(true);
                candidate.bind(new InetSocketAddress(InetAddress.getByName(AppConfig.LOCAL_HOST), p), 64);
                s = candidate;
            } catch (IOException e) {
                last = e;
            }
        }
        if (s == null) throw last != null ? last : new IOException("no port available");
        server = s;

        Thread t = new Thread(new Runnable() {
            public void run() {
                while (!server.isClosed()) {
                    try {
                        final Socket client = server.accept();
                        pool.execute(new Runnable() { public void run() { handle(client); } });
                    } catch (IOException e) {
                        if (server.isClosed()) return;
                    }
                }
            }
        }, "askly-local-server");
        t.setDaemon(true);
        t.start();
    }

    int port() { return server.getLocalPort(); }

    private void handle(Socket client) {
        try {
            client.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(client.getInputStream());
            String head = readHead(in);
            OutputStream out = client.getOutputStream();
            if (head == null) return;

            String requestLine = head.split("\r\n", 2)[0];
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) { respond(out, 400, "Bad Request", "text/plain", "Bad request".getBytes(), false); return; }

            String method = parts[0];
            boolean headOnly = method.equals("HEAD");
            if (!method.equals("GET") && !headOnly) {
                respond(out, 405, "Method Not Allowed", "text/plain", "Method not allowed".getBytes(), false);
                return;
            }

            String target = parts[1];
            int cut = target.indexOf('?');
            if (cut >= 0) target = target.substring(0, cut);
            cut = target.indexOf('#');
            if (cut >= 0) target = target.substring(0, cut);
            String path = Uri.decode(target);
            if (path == null || path.isEmpty()) path = "/";

            // Device push token for the web app (same-origin, loopback only).
            if (path.equals("/__native/push-token")) {
                String t = PushTokenStore.get();
                String e = PushTokenStore.error();
                String json = "{\"token\":" + (t == null ? "null" : "\"" + t + "\"")
                        + ",\"supported\":" + PushTokenStore.supported()
                        + ",\"error\":" + (e == null ? "null" : "\"" + e.replace("\\", "\\\\").replace("\"", "'") + "\"") + "}";
                respond(out, 200, "OK", "application/json; charset=utf-8",
                        json.getBytes(StandardCharsets.UTF_8), headOnly);
                return;
            }

            // Service workers are not allowed in the app: never serve one, whatever the page does.
            boolean swRequest = false;
            for (String line : head.split("\r\n")) {
                if (line.regionMatches(true, 0, "service-worker:", 0, 15)) { swRequest = true; break; }
            }
            String lowerPath = path.toLowerCase();
            if (swRequest || lowerPath.endsWith("/service-worker.js") || lowerPath.endsWith("/sw.js")
                    || lowerPath.endsWith("/serviceworker.js")) {
                respond(out, 404, "Not Found", "text/plain", "Service workers are disabled".getBytes(), headOnly);
                return;
            }

            byte[] data = AssetStore.get().data(path);
            if (data == null) {
                respond(out, 404, "Not Found", "text/plain", "Not found".getBytes(), headOnly);
                return;
            }

            // Range requests: needed so <video>/<audio> can seek and so the web view
            // doesn't refuse to play larger media files.
            String range = null;
            for (String line : head.split("\r\n")) {
                if (line.regionMatches(true, 0, "range:", 0, 6)) { range = line.substring(6).trim(); break; }
            }
            if (range != null && range.startsWith("bytes=")) {
                try {
                    String spec = range.substring(6).split(",")[0].trim();
                    int dash = spec.indexOf('-');
                    String a = spec.substring(0, dash).trim();
                    String b = spec.substring(dash + 1).trim();
                    long len = data.length;
                    long start, end;
                    if (a.isEmpty()) {            // suffix range: last N bytes
                        long n = Long.parseLong(b);
                        start = Math.max(0, len - n);
                        end = len - 1;
                    } else {
                        start = Long.parseLong(a);
                        end = b.isEmpty() ? len - 1 : Math.min(Long.parseLong(b), len - 1);
                    }
                    if (start >= len || start > end) {
                        respondRange(out, 416, "Range Not Satisfiable", mimeFor(path), new byte[0], "bytes */" + len, headOnly);
                        return;
                    }
                    byte[] slice = java.util.Arrays.copyOfRange(data, (int) start, (int) end + 1);
                    respondRange(out, 206, "Partial Content", mimeFor(path), slice,
                            "bytes " + start + "-" + end + "/" + len, headOnly);
                    return;
                } catch (Exception ignored) {
                    // malformed Range header: fall through and send the whole file
                }
            }
            respond(out, 200, "OK", mimeFor(path), data, headOnly);
        } catch (Exception ignored) {
        } finally {
            try { client.close(); } catch (IOException ignored) { }
        }
    }

    private static String mimeFor(String path) {
        int dot = path.lastIndexOf('.');
        int slash = path.lastIndexOf('/');
        if (dot > slash && dot < path.length() - 1) {
            String m = MIME.get(path.substring(dot + 1).toLowerCase());
            if (m != null) return m;
        }
        return "application/octet-stream";
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int state = 0, b;
        while (bos.size() < 32768 && (b = in.read()) != -1) {
            bos.write(b);
            if ((state == 0 || state == 2) && b == '\r') state++;
            else if ((state == 1 || state == 3) && b == '\n') state++;
            else state = (b == '\r') ? 1 : 0;
            if (state == 4) return new String(bos.toByteArray(), StandardCharsets.ISO_8859_1);
        }
        return null;
    }

    private static void respondRange(OutputStream out, int code, String reason, String mime, byte[] body,
                                     String contentRange, boolean headOnly) throws IOException {
        String head = "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Content-Range: " + contentRange + "\r\n"
                + "Accept-Ranges: bytes\r\n"
                + "Cross-Origin-Opener-Policy: same-origin\r\n"
                + "Cross-Origin-Embedder-Policy: credentialless\r\n"
                + "Cache-Control: no-cache\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) out.write(body);
        out.flush();
    }

    private static void respond(OutputStream out, int code, String reason, String mime, byte[] body, boolean headOnly)
            throws IOException {
        String head = "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cross-Origin-Opener-Policy: same-origin\r\n"
                + "Cross-Origin-Embedder-Policy: credentialless\r\n"
                + "Accept-Ranges: bytes\r\n"
                + "Cache-Control: no-cache\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) out.write(body);
        out.flush();
    }
}
