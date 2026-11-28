package com.askly.android;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import android.widget.Toast;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONObject;
import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.ContentBlocking;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoRuntimeSettings;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.PanZoomController;
import org.mozilla.geckoview.ScreenLength;
import org.mozilla.geckoview.WebExtension;
import org.mozilla.geckoview.WebNotification;
import org.mozilla.geckoview.WebNotificationDelegate;
import org.mozilla.geckoview.WebResponse;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity implements AppController.Listener {

    private static final String TAG = "Askly";
    private static final String EXTENSION_URI = "resource://android/assets/messaging/";
    private static final String EXTENSION_ID = "bridge@askly.app";
    private static final int REQ_FILE = 4711;
    private static final int REQ_PERMS = 4712;
    private static final int REQ_NOTIF = 4713;
    private static final String NOTIF_CHANNEL = "askly_web";

    private static GeckoRuntime sRuntime;
    private static volatile boolean sVisible = false;

    /** True while the app is on screen (used to skip notifications, like the service worker does). */
    static boolean isVisible() { return sVisible; }

    private SharedPreferences prefs;
    private FrameLayout root;
    private LinearLayout content;
    private View statusSpacer;
    private View navSpacer;
    private GeckoView geckoView;
    private GeckoSession session;
    private volatile WebExtension.Port kbPort;   // app -> page channel (keyboard height)
    private int lastKbDp = -1;
    private volatile int insTop, insBottom, insLeft, insRight;   // dp, reported to the page
    private String lastSig = null;
    private boolean backWaiting = false;
    private Runnable backTimeout;
    private volatile int currentKbDp = 0;        // latest keyboard height, answered to the page on request

    private LinearLayout overlay;
    private TextView titleView;
    private TextView detailView;
    private ProgressBar progressBar;

    private AppController controller;
    private AppUpdater updater;
    private Haptics haptics;

    private int statusColor = Color.BLACK;
    private int navColor = Color.BLACK;

    private boolean extensionReady = false;
    private String entryPath = null;
    private boolean forceReload = false;
    private boolean pageLoaded = false;
    private boolean canGoBack = false;

    private GeckoResult<Integer> pendingNotifResult;
    private GeckoSession.PermissionDelegate.Callback pendingPermCallback;
    private boolean fullscreen = false;

    private GeckoSession.PromptDelegate.FilePrompt pendingFilePrompt;
    private GeckoResult<GeckoSession.PromptDelegate.PromptResponse> pendingFileResult;

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences("askly", MODE_PRIVATE);
        statusColor = prefs.getInt("statusColor", Color.BLACK);
        navColor = prefs.getInt("navColor", Color.BLACK);

        setupWindow();
        buildUi();
        setContentView(root);
        applyBars(statusColor, navColor, null, null, false);

        AssetStore.init(this);
        PushTokenStore.init(this);
        fetchPushToken();
        haptics = new Haptics(this);

        try {
            LocalServer.start();
        } catch (Exception e) {
            Log.e(TAG, "Local server failed to start", e);
            showFatal("Couldn't start the local server: " + e.getMessage());
            return;
        }

        if (sRuntime == null) {
            sRuntime = GeckoRuntime.create(getApplicationContext(), buildRuntimeSettings());
            sRuntime.setWebNotificationDelegate(notificationDelegate);
        }
        openSession();
        installBridgeExtension();

        controller = new AppController(this);
        controller.startUpOrSync();

        updater = new AppUpdater(this);
        updater.check(true);
    }

    @Override
    protected void onStart() {
        super.onStart();
        sVisible = true;
    }

    @Override
    protected void onStop() {
        sVisible = false;
        super.onStop();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (controller != null) controller.onForeground();
        if (updater != null) updater.onResume();
    }

    @Override
    protected void onDestroy() {
        try {
            if (geckoView != null) geckoView.releaseSession();
            if (session != null) session.close();
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (fullscreen && session != null) { session.exitFullScreen(); return; }
        WebExtension.Port port = kbPort;
        if (port == null || backWaiting || root == null) { defaultBack(); return; }
        // Ask the page first: it can handle Back itself (e.g. close an open chat) by calling
        // preventDefault() on the "askly-native-back" event. No answer within 350 ms = default.
        try {
            JSONObject o = new JSONObject();
            o.put("type", "back");
            port.postMessage(o);
        } catch (Exception e) { defaultBack(); return; }
        backWaiting = true;
        backTimeout = new Runnable() { public void run() { if (backWaiting) { backWaiting = false; defaultBack(); } } };
        root.postDelayed(backTimeout, 350);
    }

    private void defaultBack() {
        if (canGoBack && session != null) session.goBack();
        else moveTaskToBack(true);
    }

    // ------------------------------------------------------------------
    // GeckoView session
    // ------------------------------------------------------------------

    private void openSession() {
        session = new GeckoSession();

        // NOTE: no @Override on the delegate methods below on purpose — if a
        // newer GeckoView renames one, the build still succeeds.
        session.setNavigationDelegate(new GeckoSession.NavigationDelegate() {
            public void onCanGoBack(GeckoSession s, boolean value) { canGoBack = value; }

            // window.open() / target="_blank": GeckoView drops these unless the app handles them.
            public GeckoResult<GeckoSession> onNewSession(GeckoSession s, String uri) {
                openNewWindow(uri);
                return GeckoResult.<GeckoSession>fromValue(null);
            }

            // mailto:, tel:, market: etc. are not handled by the engine itself.
            public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest request) {
                String u = request.uri == null ? "" : request.uri.toLowerCase();
                if (u.startsWith("mailto:") || u.startsWith("tel:") || u.startsWith("sms:")
                        || u.startsWith("geo:") || u.startsWith("market:") || u.startsWith("intent:")) {
                    openExternal(request.uri);
                    return GeckoResult.fromValue(AllowOrDeny.DENY);
                }
                return GeckoResult.fromValue(AllowOrDeny.ALLOW);
            }
        });

        session.setContentDelegate(new GeckoSession.ContentDelegate() {
            public void onCrash(GeckoSession s) { recoverSession(); }
            public void onKill(GeckoSession s) { recoverSession(); }

            // <video> / Fullscreen API
            public void onFullScreen(GeckoSession s, boolean on) { setFullscreen(on); }

            // Downloads, including blob: / <a download> exports
            public void onExternalResponse(GeckoSession s, WebResponse response) { saveDownload(response); }
        });

        // The page itself must never scroll (only its inner lists do). If the engine ever moves the
        // top-level page (e.g. to reveal a focused field above the keyboard), put it straight back.
        session.setScrollDelegate(new GeckoSession.ScrollDelegate() {
            public void onScrollChanged(GeckoSession s, int scrollX, int scrollY) {
                if (scrollX != 0 || scrollY != 0) {
                    s.getPanZoomController().scrollTo(ScreenLength.zero(), ScreenLength.zero(),
                            PanZoomController.SCROLL_BEHAVIOR_AUTO);
                }
            }
        });

        session.setPermissionDelegate(new GeckoSession.PermissionDelegate() {
            // Camera / microphone (getUserMedia)
            public void onMediaPermissionRequest(GeckoSession s, String uri, MediaSource[] video,
                                                 MediaSource[] audio, MediaCallback callback) {
                if (!isAppOrigin(uri)) { callback.reject(); return; }
                callback.grant(
                        (video != null && video.length > 0) ? video[0] : null,
                        (audio != null && audio.length > 0) ? audio[0] : null);
            }

            // Geolocation, notifications, persistent storage, autoplay, ...
            public GeckoResult<Integer> onContentPermissionRequest(GeckoSession s, ContentPermission perm) {
                int t = perm.permission;
                boolean sensitive = t == PERMISSION_GEOLOCATION || t == PERMISSION_DESKTOP_NOTIFICATION;
                if (sensitive && !isAppOrigin(perm.uri)) {
                    return GeckoResult.fromValue(Integer.valueOf(ContentPermission.VALUE_DENY));
                }
                if (t == PERMISSION_DESKTOP_NOTIFICATION) return askNotificationPermission();
                return GeckoResult.fromValue(Integer.valueOf(ContentPermission.VALUE_ALLOW));
            }

            // The matching Android runtime permissions (CAMERA, RECORD_AUDIO, location)
            public void onAndroidPermissionsRequest(GeckoSession s, String[] permissions, Callback callback) {
                if (permissions == null || permissions.length == 0) { callback.grant(); return; }
                pendingPermCallback = callback;
                requestPermissions(permissions, REQ_PERMS);
            }
        });

        session.setPromptDelegate(new GeckoSession.PromptDelegate() {
            public GeckoResult<PromptResponse> onFilePrompt(GeckoSession s, FilePrompt prompt) {
                return handleFilePrompt(prompt);
            }
        });

        session.open(sRuntime);
        geckoView.setSession(session);
    }

    // ------------------------------------------------------------------
    // Engine settings (what Firefox for Android turns on by default)
    // ------------------------------------------------------------------

    private GeckoRuntimeSettings buildRuntimeSettings() {
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return new GeckoRuntimeSettings.Builder()
                .javaScriptEnabled(true)
                .webManifest(true)
                .loginAutofillEnabled(true)
                .aboutConfigEnabled(true)
                .remoteDebuggingEnabled(debuggable)
                .consoleOutput(debuggable)
                .preferredColorScheme(GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM)
                // The app runs on http://127.0.0.1 but talks to your backend, so its cookies are
                // "third party". Accept them, otherwise logins/sessions silently fail.
                .contentBlocking(new ContentBlocking.Settings.Builder()
                        .cookieBehavior(ContentBlocking.CookieBehavior.ACCEPT_ALL)
                        .build())
                .build();
    }

    private static boolean isAppOrigin(String uri) {
        return uri != null && uri.startsWith("http://" + AppConfig.LOCAL_HOST);
    }

    private void openNewWindow(String uri) {
        if (uri == null) return;
        if (isAppOrigin(uri)) session.loadUri(uri);
        else openExternal(uri);
    }

    private void openExternal(String uri) {
        try {
            Intent i = uri.toLowerCase().startsWith("intent:")
                    ? Intent.parseUri(uri, Intent.URI_INTENT_SCHEME)
                    : new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.setComponent(null);
            startActivity(i);
        } catch (Exception e) {
            Log.w(TAG, "No app for " + uri);
        }
    }

    // ---- Android runtime permissions -----------------------------------

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF && pendingNotifResult != null) {
            boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            pendingNotifResult.complete(Integer.valueOf(ok
                    ? GeckoSession.PermissionDelegate.ContentPermission.VALUE_ALLOW
                    : GeckoSession.PermissionDelegate.ContentPermission.VALUE_DENY));
            pendingNotifResult = null;
            return;
        }
        if (requestCode != REQ_PERMS || pendingPermCallback == null) return;
        boolean all = grantResults.length > 0;
        for (int r : grantResults) if (r != PackageManager.PERMISSION_GRANTED) all = false;
        GeckoSession.PermissionDelegate.Callback cb = pendingPermCallback;
        pendingPermCallback = null;
        if (all) cb.grant(); else cb.reject();
    }

    /** Resolves ALLOW/DENY once the user answers Android's notification prompt (Android 13+). */
    private GeckoResult<Integer> askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            pendingNotifResult = new GeckoResult<>();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            return pendingNotifResult;
        }
        return GeckoResult.fromValue(Integer.valueOf(GeckoSession.PermissionDelegate.ContentPermission.VALUE_ALLOW));
    }

    /** Asks Firebase for this device's push token and stores it for the web app. */
    private void fetchPushToken() { fetchPushToken(0); }

    private void fetchPushToken(final int attempt) {
        try {
            // Huawei phones sold since 2019 have no Google Play Services, and FCM cannot work without it.
            boolean hasGms;
            try {
                getPackageManager().getPackageInfo("com.google.android.gms", 0);
                hasGms = true;
            } catch (PackageManager.NameNotFoundException nf) {
                hasGms = false;
            }
            if (!hasGms) {
                String msg = "Google Play Services not installed: FCM cannot issue a token on this device";
                PushTokenStore.setError(msg);
                Log.w(TAG, msg);
                return;
            }
            com.google.firebase.messaging.FirebaseMessaging.getInstance().getToken()
                    .addOnCompleteListener(task -> {
                        if (task.isSuccessful() && task.getResult() != null) {
                            PushTokenStore.setError(null);
                            PushTokenStore.save(MainActivity.this, task.getResult());
                        } else {
                            String msg = "getToken failed: " + task.getException();
                            PushTokenStore.setError(msg);
                            Log.w(TAG, msg);
                            if (attempt < 5) {
                                new android.os.Handler(android.os.Looper.getMainLooper())
                                        .postDelayed(() -> fetchPushToken(attempt + 1), 5000L * (attempt + 1));
                            }
                        }
                    });
        } catch (Throwable e) {
            PushTokenStore.setError("Firebase not available: " + e);
            Log.w(TAG, "Firebase not available: " + e);
        }
    }

    // ---- Web notifications ---------------------------------------------

    private final WebNotificationDelegate notificationDelegate = new WebNotificationDelegate() {
        public void onShowNotification(WebNotification n) {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (Build.VERSION.SDK_INT >= 26) {
                    nm.createNotificationChannel(new NotificationChannel(
                            NOTIF_CHANNEL, "Askly", NotificationManager.IMPORTANCE_DEFAULT));
                }
                Intent open = new Intent(MainActivity.this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 0, open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification.Builder b = (Build.VERSION.SDK_INT >= 26)
                        ? new Notification.Builder(MainActivity.this, NOTIF_CHANNEL)
                        : new Notification.Builder(MainActivity.this);
                b.setSmallIcon(R.drawable.ic_stat_askly)
                        .setContentTitle(n.title)
                        .setContentText(n.text)
                        .setContentIntent(pi)
                        .setAutoCancel(true);
                String key = n.tag != null && !n.tag.isEmpty() ? n.tag : String.valueOf(System.nanoTime());
                nm.notify(key, 1, b.build());
            } catch (Exception e) {
                Log.w(TAG, "Notification failed: " + e);
            }
        }

        public void onCloseNotification(WebNotification n) {
            try {
                if (n.tag != null && !n.tag.isEmpty()) {
                    ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(n.tag, 1);
                }
            } catch (Exception ignored) {
            }
        }
    };

    // ---- Fullscreen (video, Fullscreen API) ----------------------------

    @SuppressWarnings("deprecation")
    private void setFullscreen(final boolean on) {
        runOnUiThread(new Runnable() {
            public void run() {
                fullscreen = on;
                statusSpacer.setVisibility(on ? View.GONE : View.VISIBLE);
                navSpacer.setVisibility(on ? View.GONE : View.VISIBLE);
                Window w = getWindow();
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController c = w.getInsetsController();
                    if (c != null) {
                        if (on) {
                            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                            c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                        } else {
                            c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                        }
                    }
                } else if (on) {
                    w.getDecorView().setSystemUiVisibility(
                            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
                } else {
                    setupWindow();
                    applyBars(statusColor, navColor, null, null, false);
                }
                root.requestApplyInsets();
            }
        });
    }

    // ---- Downloads -------------------------------------------------------

    private void saveDownload(final WebResponse response) {
        final InputStream body = response.body;
        if (body == null) {
            toast("Download failed");
            return;
        }
        final String uri = response.uri;
        final Map<String, String> headers = response.headers;
        new Thread(new Runnable() {
            public void run() {
                try {
                    String mime = headerValue(headers, "content-type");
                    if (mime != null && mime.contains(";")) mime = mime.substring(0, mime.indexOf(';')).trim();
                    if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                    String name = downloadName(headers, uri, mime);
                    writeToDownloads(name, mime, body);
                    toast("Saved to Downloads: " + name);
                } catch (Exception e) {
                    Log.w(TAG, "Download failed", e);
                    toast("Download failed");
                } finally {
                    try { body.close(); } catch (Exception ignored) { }
                }
            }
        }, "askly-download").start();
    }

    private static String headerValue(Map<String, String> headers, String key) {
        if (headers == null) return null;
        for (Map.Entry<String, String> e : headers.entrySet()) {
            if (e.getKey() != null && e.getKey().equalsIgnoreCase(key)) return e.getValue();
        }
        return null;
    }

    private static String downloadName(Map<String, String> headers, String uri, String mime) {
        String name = null;
        String cd = headerValue(headers, "content-disposition");
        if (cd != null) {
            Matcher m = Pattern.compile("filename\\*?=(?:UTF-8'')?\"?([^\";]+)\"?", Pattern.CASE_INSENSITIVE).matcher(cd);
            if (m.find()) name = Uri.decode(m.group(1).trim());
        }
        if (name == null || name.isEmpty()) {
            String last = uri == null ? "" : Uri.parse(uri).getLastPathSegment();
            name = (last == null || last.isEmpty()) ? "download" : last;
        }
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (!name.contains(".")) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
            if (ext != null) name = name + "." + ext;
        }
        return name;
    }

    private void writeToDownloads(String name, String mime, InputStream in) throws Exception {
        OutputStream out;
        Uri pending = null;
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, mime);
            v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            v.put(MediaStore.Downloads.IS_PENDING, 1);
            pending = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (pending == null) throw new Exception("could not create download");
            out = getContentResolver().openOutputStream(pending);
        } else {
            // Android 8-9: app-specific Downloads folder (no storage permission needed).
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) dir = getFilesDir();
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            out = new FileOutputStream(new File(dir, name));
        }
        try {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            out.flush();
        } finally {
            out.close();
        }
        if (pending != null) {
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(pending, done, null, null);
        }
    }

    private void toast(final String msg) {
        runOnUiThread(new Runnable() {
            public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show(); }
        });
    }

    private void recoverSession() {
        runOnUiThread(new Runnable() {
            public void run() {
                try {
                    geckoView.releaseSession();
                    session.close();
                } catch (Exception ignored) {
                }
                pageLoaded = false;
                openSession();
                tryLoad();
            }
        });
    }

    private final WebExtension.MessageDelegate messageDelegate = new WebExtension.MessageDelegate() {
        public GeckoResult<Object> onMessage(String nativeApp, Object message, WebExtension.MessageSender sender) {
            return answerBridge(message);
        }

        // Older GeckoView signature, harmless if unused.
        public GeckoResult<Object> onMessage(Object message, WebExtension.MessageSender sender) {
            return answerBridge(message);
        }

        // The extension's background script opens one port; keyboard height goes out through it.
        public void onConnect(WebExtension.Port port) {
            kbPort = port;
            port.setDelegate(new WebExtension.PortDelegate() {
                public void onPortMessage(Object message, WebExtension.Port p) { }
                public void onDisconnect(WebExtension.Port p) { if (kbPort == p) kbPort = null; }
            });
            lastKbDp = -1;   // resend the current state on the next inset pass
            lastSig = null;
            if (root != null) root.post(new Runnable() { public void run() { root.requestApplyInsets(); } });
        }
    };

    /** Page asks "how tall is the keyboard?" (request/response, independent of the port). */
    private GeckoResult<Object> answerBridge(Object message) {
        try {
            JSONObject m = (message instanceof JSONObject)
                    ? (JSONObject) message
                    : new JSONObject(String.valueOf(message));
            if ("getKeyboard".equals(m.optString("type", ""))) {
                return GeckoResult.fromValue((Object) stateJson());
            }
        } catch (Exception ignored) {
        }
        handleBridgeMessage(message);
        return null;
    }

    private JSONObject stateJson() throws Exception {
        JSONObject o = new JSONObject();
        o.put("type", "keyboard");
        o.put("height", currentKbDp);
        JSONObject i = new JSONObject();
        i.put("top", insTop);
        i.put("bottom", insBottom);
        i.put("left", insLeft);
        i.put("right", insRight);
        o.put("insets", i);
        return o;
    }

    /** Tells the web app the keyboard height and the system bar sizes (CSS px == dp). */
    private void sendKeyboardHeight(int dp) {
        WebExtension.Port port = kbPort;
        if (port == null) return;
        try {
            JSONObject o = stateJson();
            String sig = o.toString();
            if (sig.equals(lastSig)) return;
            port.postMessage(o);
            lastSig = sig;
            lastKbDp = dp;
        } catch (Exception e) {
            Log.w(TAG, "Couldn't send keyboard height: " + e);
        }
    }

    private void installBridgeExtension() {
        sRuntime.getWebExtensionController()
                .ensureBuiltIn(EXTENSION_URI, EXTENSION_ID)
                .accept(
                        ext -> {
                            ext.setMessageDelegate(messageDelegate, "browser");
                            extensionReady = true;
                            tryLoad();
                        },
                        err -> {
                            Log.e(TAG, "Bridge extension failed to install: " + err);
                            extensionReady = true; // still open the app, just without the JS bridge
                            tryLoad();
                        });
    }

    private void tryLoad() {
        if (!extensionReady || entryPath == null || session == null) return;
        if (!pageLoaded || forceReload) {
            String url = "http://" + AppConfig.LOCAL_HOST + ":" + localPort() + entryPath;
            session.loadUri(url);
            pageLoaded = true;
        }
        forceReload = false;
    }

    private int localPort() {
        try {
            return LocalServer.start().port();
        } catch (Exception e) {
            return AppConfig.LOCAL_PORT;
        }
    }

    // ------------------------------------------------------------------
    // AppController.Listener
    // ------------------------------------------------------------------

    @Override
    public void onLoadingChanged(boolean loading, int progress, int total, String error) {
        overlay.setVisibility(loading ? View.VISIBLE : View.GONE);
        if (!loading) return;
        if (error != null) {
            titleView.setText("Couldn't connect.");
            detailView.setText(error + "\n\nRetrying automatically…");
            detailView.setVisibility(View.VISIBLE);
            progressBar.setVisibility(View.GONE);
        } else {
            titleView.setText("Getting your experience ready…");
            detailView.setVisibility(View.GONE);
            progressBar.setVisibility(View.VISIBLE);
            progressBar.setMax(Math.max(1, total));
            progressBar.setProgress(progress);
        }
    }

    @Override
    public void onEntryReady(String path, boolean force) {
        entryPath = path;
        if (force) forceReload = true;
        tryLoad();
    }

    // ------------------------------------------------------------------
    // JS bridge messages
    // ------------------------------------------------------------------

    private void handleBridgeMessage(final Object message) {
        runOnUiThread(new Runnable() {
            public void run() {
                try {
                    JSONObject m = (message instanceof JSONObject)
                            ? (JSONObject) message
                            : new JSONObject(String.valueOf(message));
                    String type = m.optString("type", "");
                    if (type.equals("backResult")) {
                        if (backWaiting) {
                            backWaiting = false;
                            if (root != null && backTimeout != null) root.removeCallbacks(backTimeout);
                            if (!m.optBoolean("handled", false)) defaultBack();
                        }
                    } else if (type.equals("updateNativeApp")) {
                        controller.performAppUpdate();
                    } else if (type.equals("triggerHapticPattern")) {
                        haptics.play(m.optJSONArray("pattern"));
                    } else if (type.equals("setSystemBars")) {
                        handleSetSystemBars(m);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Bad bridge message: " + e);
                }
            }
        });
    }

    private void handleSetSystemBars(JSONObject m) {
        Integer s = parseColor(m.optString("statusBar", ""));
        Integer n = parseColor(m.optString("navigationBar", ""));
        if (s != null) statusColor = s;
        if (n != null) navColor = n;
        Boolean statusDark = iconsOverride(m.optString("statusIcons", ""));
        Boolean navDark = iconsOverride(m.optString("navigationIcons", ""));
        prefs.edit().putInt("statusColor", statusColor).putInt("navColor", navColor).apply();
        applyBars(statusColor, navColor, statusDark, navDark, true);
    }

    /** "dark" icons => true, "light" icons => false, anything else => null (auto). */
    private static Boolean iconsOverride(String v) {
        if ("dark".equalsIgnoreCase(v)) return Boolean.TRUE;
        if ("light".equalsIgnoreCase(v)) return Boolean.FALSE;
        return null;
    }

    private static final Pattern RGB = Pattern.compile(
            "rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*(?:,\\s*([0-9.]+)\\s*)?\\)",
            Pattern.CASE_INSENSITIVE);

    /** Accepts #RGB, #RGBA, #RRGGBB, #RRGGBBAA, rgb(), rgba(), black, white. */
    static Integer parseColor(String raw) {
        if (raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        try {
            if (s.equalsIgnoreCase("black")) return Color.BLACK;
            if (s.equalsIgnoreCase("white")) return Color.WHITE;
            if (s.startsWith("#")) {
                String h = s.substring(1);
                if (h.length() == 3 || h.length() == 4) {
                    StringBuilder b = new StringBuilder();
                    for (char c : h.toCharArray()) b.append(c).append(c);
                    h = b.toString();
                }
                if (h.length() == 6) return 0xFF000000 | (int) Long.parseLong(h, 16);
                if (h.length() == 8) {
                    long v = Long.parseLong(h, 16); // RRGGBBAA (CSS order)
                    int a = (int) (v & 0xFF);
                    int rgb = (int) (v >> 8);
                    return (a << 24) | rgb;
                }
                return null;
            }
            Matcher m = RGB.matcher(s);
            if (m.matches()) {
                int r = Math.min(255, Integer.parseInt(m.group(1)));
                int g = Math.min(255, Integer.parseInt(m.group(2)));
                int b = Math.min(255, Integer.parseInt(m.group(3)));
                int a = 255;
                if (m.group(4) != null) a = Math.round(255f * Math.max(0f, Math.min(1f, Float.parseFloat(m.group(4)))));
                return Color.argb(a, r, g, b);
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    // ------------------------------------------------------------------
    // System bars (status bar + navigation bar)
    // ------------------------------------------------------------------

    /** Edge-to-edge, so the colored bars are drawn by us behind transparent system bars. */
    @SuppressWarnings("deprecation")
    private void setupWindow() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) {
            w.setStatusBarContrastEnforced(false);
            w.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
    }

    @SuppressWarnings("deprecation")
    private void applyBars(int status, int nav, Boolean statusDarkIcons, Boolean navDarkIcons, boolean fromJs) {
        statusSpacer.setBackgroundColor(status);
        navSpacer.setBackgroundColor(nav);

        boolean darkStatusIcons = statusDarkIcons != null ? statusDarkIcons : isLight(status);
        boolean darkNavIcons = navDarkIcons != null ? navDarkIcons : isLight(nav);

        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = w.getInsetsController();
            if (c != null) {
                c.setSystemBarsAppearance(darkStatusIcons ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS : 0,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
                c.setSystemBarsAppearance(darkNavIcons ? WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS : 0,
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
        } else {
            View d = w.getDecorView();
            int flags = d.getSystemUiVisibility();
            flags = darkStatusIcons ? (flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)
                    : (flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
            flags = darkNavIcons ? (flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
                    : (flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            d.setSystemUiVisibility(flags);
        }
    }

    private static boolean isLight(int color) {
        double lum = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)) / 255.0;
        return lum > 0.6;
    }

    @SuppressWarnings("deprecation")
    private void applyInsets(WindowInsets insets) {
        int left, top, right, navBottom, imeBottom;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            left = bars.left;
            top = bars.top;
            right = bars.right;
            navBottom = bars.bottom;
            imeBottom = ime.bottom;
        } else {
            left = insets.getSystemWindowInsetLeft();
            top = insets.getSystemWindowInsetTop();
            right = insets.getSystemWindowInsetRight();
            navBottom = insets.getStableInsetBottom();                    // navigation bar only
            imeBottom = insets.getSystemWindowInsetBottom();              // navigation bar + keyboard
        }
        // 3-button navigation: never let the web view draw under the buttons. Some devices report
        // a too-small / zero bottom inset, so use the system's own nav bar height as a floor.
        // Gesture navigation (swipe, no buttons): nothing to protect, the page may use the full height.
        if (isGestureNav(insets)) navBottom = 0;
        else if (!fullscreen) navBottom = Math.max(navBottom, extraNavBottom(insets, imeBottom <= navBottom));
        // The web view now runs under the navigation bar (full screen). The app does NOT draw a
        // bottom bar; it reports the sizes and the page reserves the space itself (see
        // --native-nav-bottom). The keyboard opens OVER the view: covered = its height from the
        // bottom of the screen.
        // WEB mode (default): the web view runs full screen under the nav bar and the page gets the
        // size to reserve. NATIVE mode: the app itself keeps the web view above the nav bar.
        boolean nativeSpacer = AppConfig.NATIVE_NAV_SPACER && !fullscreen;
        int spacer = nativeSpacer ? navBottom : 0;
        int covered = imeBottom > navBottom ? imeBottom - spacer : 0;
        statusSpacer.getLayoutParams().height = top;
        // The keyboard no longer floats over the view: the web view is shrunk by the keyboard height and
        // Firefox itself keeps the focused field in view (interactive-widget=resizes-content).
        navSpacer.getLayoutParams().height = spacer + covered;
        statusSpacer.requestLayout();
        navSpacer.requestLayout();
        content.setPadding(0, 0, 0, 0);
        float density = getResources().getDisplayMetrics().density;
        insTop = Math.round(top / density);
        insLeft = Math.round(left / density);
        insRight = Math.round(right / density);
        // While the keyboard is open it covers the nav bar, so there is nothing to reserve at the bottom.
        insBottom = (fullscreen || nativeSpacer || covered > 0) ? 0 : Math.round(navBottom / density);
        // Page gets 0: the engine already resizes for the keyboard, so the page must not lift anything.
        currentKbDp = 0;
        sendKeyboardHeight(currentKbDp);
    }

    /**
     * The bottom bar can be under-reported (some phones / Android versions). Ask every source we
     * have and take the largest: insets ignoring visibility, tappable area, the system's nav bar
     * height for 3-button mode, a measured gap to the visible display frame, and a manual floor.
     */
    @SuppressWarnings("deprecation")
    private int extraNavBottom(WindowInsets insets, boolean keyboardClosed) {
        float density = getResources().getDisplayMetrics().density;
        int best = Math.round(AppConfig.NAV_BAR_MIN_DP * density);
        if (Build.VERSION.SDK_INT >= 30) {
            best = Math.max(best, insets.getInsetsIgnoringVisibility(WindowInsets.Type.navigationBars()).bottom);
            best = Math.max(best, insets.getInsets(WindowInsets.Type.tappableElement()).bottom);
        }
        best = Math.max(best, threeButtonNavHeight());
        if (keyboardClosed && root != null && root.getHeight() > 0) {
            try {
                android.graphics.Rect r = new android.graphics.Rect();
                getWindow().getDecorView().getWindowVisibleDisplayFrame(r);
                int[] loc = new int[2];
                root.getLocationOnScreen(loc);
                best = Math.max(best, loc[1] + root.getHeight() - r.bottom);
            } catch (Exception ignored) {
            }
        }
        Log.d(TAG, "nav bar bottom = " + best + "px");
        return best;
    }

    /** 0 = 3-button, 1 = 2-button, 2 = gesture, -1 = unknown. */
    private int navMode() {
        try {
            int mode = android.provider.Settings.Secure.getInt(getContentResolver(), "navigation_mode", -1);
            if (mode < 0) {
                int mid = getResources().getIdentifier("config_navBarInteractionMode", "integer", "android");
                if (mid > 0) mode = getResources().getInteger(mid);
            }
            return mode;
        } catch (Exception e) {
            return -1;
        }
    }

    /** True when the phone uses swipe gestures instead of the on-screen buttons. */
    private boolean isGestureNav(WindowInsets insets) {
        int mode = navMode();
        if (mode == 2) return true;
        if (mode == 0 || mode == 1) return false;
        // Unknown: the tappable area at the bottom is empty with gestures, the bar height with buttons.
        return Build.VERSION.SDK_INT >= 30
                && insets.getInsets(WindowInsets.Type.tappableElement()).bottom == 0;
    }

    /** Height of the on-screen back/home/recents bar when 3-button (or 2-button) navigation is on, else 0. */
    private int threeButtonNavHeight() {
        try {
            int mode = navMode();
            if (mode == 2) return 0;
            int id = getResources().getIdentifier("navigation_bar_height", "dimen", "android");
            return (id > 0 && mode >= 0) ? getResources().getDimensionPixelSize(id) : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    // ------------------------------------------------------------------
    // UI (built in code so there are no layout files to maintain)
    // ------------------------------------------------------------------

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);

        statusSpacer = new View(this);
        content.addView(statusSpacer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0));

        geckoView = new GeckoView(this);
        content.addView(geckoView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        navSpacer = new View(this);
        content.addView(navSpacer, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0));

        root.addView(content, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(Color.BLACK);
        overlay.setClickable(true);
        int pad = dp(24);
        overlay.setPadding(pad, pad, pad, pad);

        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(15);
        titleView.setGravity(Gravity.CENTER);
        titleView.setText("Getting your experience ready…");
        overlay.addView(titleView);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        LinearLayout.LayoutParams pl = new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT);
        pl.topMargin = dp(20);
        overlay.addView(progressBar, pl);

        detailView = new TextView(this);
        detailView.setTextColor(0xB3FFFFFF);
        detailView.setTextSize(13);
        detailView.setGravity(Gravity.CENTER);
        detailView.setVisibility(View.GONE);
        LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        dl.topMargin = dp(12);
        overlay.addView(detailView, dl);

        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            public WindowInsets onApplyWindowInsets(View v, WindowInsets insets) {
                applyInsets(insets);
                return insets;
            }
        });
        root.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                if (b - t != ob - ot) v.post(new Runnable() { public void run() { root.requestApplyInsets(); } });
            }
        });
        root.requestApplyInsets();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && root != null) root.post(new Runnable() { public void run() { root.requestApplyInsets(); } });
    }

    private void showFatal(String msg) {
        titleView.setText("Something went wrong");
        detailView.setText(msg);
        detailView.setVisibility(View.VISIBLE);
        progressBar.setVisibility(View.GONE);
        overlay.setVisibility(View.VISIBLE);
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    // ------------------------------------------------------------------
    // File picker (<input type="file">)
    // ------------------------------------------------------------------

    private GeckoResult<GeckoSession.PromptDelegate.PromptResponse> handleFilePrompt(
            GeckoSession.PromptDelegate.FilePrompt prompt) {
        pendingFilePrompt = prompt;
        pendingFileResult = new GeckoResult<>();

        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        if (prompt.mimeTypes != null) {
            List<String> mimes = new ArrayList<>();
            for (String t : prompt.mimeTypes) if (t != null && t.contains("/")) mimes.add(t);
            if (!mimes.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        }
        if (prompt.type == GeckoSession.PromptDelegate.FilePrompt.Type.MULTIPLE) {
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        try {
            startActivityForResult(i, REQ_FILE);
        } catch (Exception e) {
            GeckoResult<GeckoSession.PromptDelegate.PromptResponse> r = pendingFileResult;
            r.complete(prompt.dismiss());
            pendingFilePrompt = null;
            pendingFileResult = null;
            return r;
        }
        return pendingFileResult;
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE || pendingFilePrompt == null || pendingFileResult == null) return;

        GeckoSession.PromptDelegate.PromptResponse response;
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null && clip.getItemCount() > 0) {
                Uri[] uris = new Uri[clip.getItemCount()];
                for (int k = 0; k < uris.length; k++) uris[k] = clip.getItemAt(k).getUri();
                response = pendingFilePrompt.confirm(this, uris);
            } else if (data.getData() != null) {
                response = pendingFilePrompt.confirm(this, data.getData());
            } else {
                response = pendingFilePrompt.dismiss();
            }
        } else {
            response = pendingFilePrompt.dismiss();
        }
        pendingFileResult.complete(response);
        pendingFilePrompt = null;
        pendingFileResult = null;
    }
}
