package com.askly.android;

import android.content.Context;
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
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Serves the downloaded files over http://127.0.0.1:PORT so the web view
 * sees a real (secure) origin. Only reachable from this device.
 * Sends the same COOP/COEP headers as the iOS scheme handler.
 */
final class LocalServer {

    private static LocalServer instance;

    /** JS injected at the top of every served HTML page (the app <-> page bridge). */
    private static volatile String bridgeScript;
    private static volatile Context appContext;

    private static final class Picked {
        final Uri uri;
        final String mime;
        Picked(Uri uri, String mime) { this.uri = uri; this.mime = mime; }
    }
    private static final Map<String, Picked> PICKED = new ConcurrentHashMap<>();

    /**
     * Receives messages from the page. WPE WebKit 2.42 has no JS-interface / prompt hook, so
     * bridge.js sends them as GET /__bridge?t=TOKEN&m=JSON to this server instead.
     */
    interface Bridge { void onMessage(String json); }

    private static volatile Bridge bridge;
    /** Random per launch; only pages we served (they get it injected) know it. */
    private static final String TOKEN = UUID.randomUUID().toString().replace("-", "");
    /** Result of the Android file picker, waiting for bridge.js to fetch it from /__pick_result. */
    private static volatile String pickResult;

    static void setBridge(Bridge b) { bridge = b; }
    static void setPickResult(String json) { pickResult = json; }
    static void setBridgeScript(String js) { bridgeScript = js; }
    static void setContext(Context c) { appContext = c.getApplicationContext(); NativeFs.init(appContext); }
    private static volatile String fsShim;
    static void setFsShim(String js) { fsShim = js; }

    /** Makes a file the user picked available at /__picked/<id>. Returns the id. */
    static String registerPicked(Uri uri, String mime) {
        String id = UUID.randomUUID().toString();
        PICKED.put(id, new Picked(uri, mime == null ? "application/octet-stream" : mime));
        return id;
    }

    static void clearPicked() { PICKED.clear(); }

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
            boolean isPost = method.equals("POST");
            if (!method.equals("GET") && !headOnly && !isPost) {
                respond(out, 405, "Method Not Allowed", "text/plain", "Method not allowed".getBytes(), false);
                return;
            }

            String rawTarget = parts[1];
            String target = rawTarget;
            int cut = target.indexOf('?');
            if (cut >= 0) target = target.substring(0, cut);
            cut = target.indexOf('#');
            if (cut >= 0) target = target.substring(0, cut);
            String path = Uri.decode(target);
            if (path == null || path.isEmpty()) path = "/";

            if (path.equals("/__fs")) {
                serveFs(in, out, head, rawTarget);
                return;
            }
            if (isPost) {
                respond(out, 405, "Method Not Allowed", "text/plain", "Method not allowed".getBytes(), false);
                return;
            }

            if (path.equals("/__bridge") || path.equals("/__pick_result")) {
                serveBridge(out, path, rawTarget);
                return;
            }

            if (path.startsWith("/__picked/")) {
                servePicked(out, path.substring("/__picked/".length()), headOnly);
                return;
            }

            byte[] data = AssetStore.get().data(path);
            if (data != null && mimeFor(path).startsWith("text/html")) {
                data = injectBridge(data);
            } else if (data != null && mimeFor(path).startsWith("application/javascript")
                    && TOKEN.equals(Uri.parse("http://localhost" + rawTarget).getQueryParameter("__fsw"))) {
                data = prependFsShim(data);
            }
            if (data == null) {
                respond(out, 404, "Not Found", "text/plain", "Not found".getBytes(), headOnly);
                return;
            }
            respond(out, 200, "OK", mimeFor(path), data, headOnly);
        } catch (Exception ignored) {
        } finally {
            try { client.close(); } catch (IOException ignored) { }
        }
    }

    private static void serveBridge(OutputStream out, String path, String rawTarget) throws IOException {
        Uri q = Uri.parse("http://localhost" + rawTarget);
        if (!TOKEN.equals(q.getQueryParameter("t"))) {
            respond(out, 403, "Forbidden", "text/plain", "Forbidden".getBytes(), false);
            return;
        }
        if (path.equals("/__bridge")) {
            String m = q.getQueryParameter("m");
            Bridge b = bridge;
            if (m != null && b != null) b.onMessage(m);
            respond(out, 200, "OK", "text/plain", "ok".getBytes(), false);
        } else {
            String result = pickResult;
            if (result == null) {
                respond(out, 204, "No Content", "text/plain", new byte[0], false);
            } else {
                pickResult = null;
                respond(out, 200, "OK", "application/json", result.getBytes(StandardCharsets.UTF_8), false);
            }
        }
    }

    private static final Pattern CONTENT_LENGTH = Pattern.compile("(?im)^content-length:\\s*(\\d+)");

    /** Worker scripts get the device-storage sync-handle shim in front (only when asked with the token). */
    private static byte[] prependFsShim(byte[] js) {
        String shim = fsShim;
        if (shim == null || shim.isEmpty()) return js;
        String text = new String(js, StandardCharsets.UTF_8);
        return (shim.replace("__ASKLY_TOKEN__", TOKEN) + "\n" + text).getBytes(StandardCharsets.UTF_8);
    }

    /** /__fs: reads/writes real files in the app's storage for fs-shim.js. */
    private static void serveFs(InputStream in, OutputStream out, String head, String rawTarget) throws IOException {
        Uri q = Uri.parse("http://localhost" + rawTarget);
        if (!TOKEN.equals(q.getQueryParameter("t"))) {
            respond(out, 403, "Forbidden", "text/plain", "Forbidden".getBytes(), false);
            return;
        }
        int len = 0;
        Matcher cl = CONTENT_LENGTH.matcher(head);
        if (cl.find()) {
            try { len = Integer.parseInt(cl.group(1)); } catch (NumberFormatException ignored) { }
        }
        if (len > 64 * 1024 * 1024) {
            respond(out, 413, "Payload Too Large", "text/plain", "Too large".getBytes(), false);
            return;
        }
        byte[] body = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(body, off, len - off);
            if (n < 0) break;
            off += n;
        }
        try {
            byte[] res = NativeFs.run(q.getQueryParameter("op"), q.getQueryParameter("p"), q, body);
            respond(out, 200, "OK", "application/octet-stream", res, false);
        } catch (Exception e) {
            respond(out, 500, "Error", "text/plain", String.valueOf(e.getMessage()).getBytes(), false);
        }
    }

    private static final Pattern HEAD_TAG = Pattern.compile("<head(\\s[^>]*)?>", Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_TAG = Pattern.compile("<html[^>]*>", Pattern.CASE_INSENSITIVE);

    /** Puts the bridge <script> at the very top of the page so it runs before the app's own scripts. */
    private static byte[] injectBridge(byte[] html) {
        String js = bridgeScript;
        if (js == null || js.isEmpty()) return html;
        String text = new String(html, StandardCharsets.UTF_8);
        String tag = "<script>" + js.replace("__ASKLY_TOKEN__", TOKEN).replace("</script", "<\\/script")
                + "</script>";
        Matcher m = HEAD_TAG.matcher(text);
        if (!m.find()) {
            m = HTML_TAG.matcher(text);
            if (!m.find()) return (tag + text).getBytes(StandardCharsets.UTF_8);
        }
        int at = m.end();
        return (text.substring(0, at) + tag + text.substring(at)).getBytes(StandardCharsets.UTF_8);
    }

    private static void servePicked(OutputStream out, String id, boolean headOnly) throws IOException {
        Picked p = PICKED.get(id);
        Context c = appContext;
        InputStream in = null;
        if (p != null && c != null) {
            try { in = c.getContentResolver().openInputStream(p.uri); } catch (Exception ignored) { }
        }
        if (in == null) {
            respond(out, 404, "Not Found", "text/plain", "Not found".getBytes(), headOnly);
            return;
        }
        try {
            // Length unknown: close-delimited body (HTTP/1.1 + Connection: close).
            String head = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: " + p.mime + "\r\n"
                    + "Cross-Origin-Resource-Policy: same-origin\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Connection: close\r\n\r\n";
            out.write(head.getBytes(StandardCharsets.ISO_8859_1));
            if (!headOnly) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
            out.flush();
        } finally {
            try { in.close(); } catch (IOException ignored) { }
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

    private static void respond(OutputStream out, int code, String reason, String mime, byte[] body, boolean headOnly)
            throws IOException {
        String head = "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Cross-Origin-Opener-Policy: same-origin\r\n"
                + "Cross-Origin-Embedder-Policy: require-corp\r\n"
                + "Cache-Control: no-cache\r\n"
                + "Connection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) out.write(body);
        out.flush();
    }
}
