package com.askly.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app runs inside Android System WebView (Chromium), pointed at the tiny local server that
 * serves assets/web/ on http://127.0.0.1:PORT (a secure context, so OPFS / IndexedDB work).
 */
public class MainActivity extends Activity implements AppController.Listener {

    private static final String TAG = "Askly";
    private static final int REQ_FILE = 4711;
    private static final int REQ_MEDIA = 4712;
    private static final int REQ_NOTIF = 4713;
    private static final int REQ_GEO = 4714;
    private static final int REQ_PHOTOS = 4715;

    private static volatile boolean sVisible = false;
    private boolean awaitingNotifSettings = false;

    /** True while the app is on screen (used to skip notifications, like the service worker does). */
    static boolean isVisible() { return sVisible; }

    private SharedPreferences prefs;
    private FrameLayout root;
    private LinearLayout content;
    private View statusSpacer;
    private View navSpacer;
    private WebView webView;
    private volatile String currentUrl = "";
    private boolean docStartInjected = false;
    private String bridgeJs = "";
    private int lastKbDp = -1;
    private volatile int insTop, insBottom, insLeft, insRight;   // dp, reported to the page
    private String lastSig = null;
    private volatile int currentKbDp = 0;        // latest keyboard height

    private LinearLayout overlay;
    private TextView titleView;
    private TextView detailView;
    private ProgressBar progressBar;

    private AppController controller;
    private AppUpdater updater;
    private BlockScreen blockScreen;
    private boolean blocked = false;      // update-required or WebView-help screen is showing: no web view
    private Haptics haptics;

    private int statusColor = Color.BLACK;
    private int navColor = Color.BLACK;

    private String entryPath = null;
    private boolean forceReload = false;
    private boolean pageLoaded = false;

    // pending Android permission / picker callbacks
    private PermissionRequest pendingMediaRequest;
    private String[] pendingMediaResources;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private ValueCallback<Uri[]> filePathCallback;

    // fullscreen (video / Fullscreen API)
    private boolean fullscreen = false;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;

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
        clearOldWebCacheOnNewVersion();
        buildUi();
        setContentView(root);
        applyBars(statusColor, navColor, null, null, false);

        AssetStore.init(this);
        updater = new AppUpdater(this, new AppUpdater.Listener() {
            public void onUpdateRequired(String version, String notes) { showUpdateRequired(version); }
            public void onInstallUi(final String title, final String body, final int pct) {
                runOnUiThread(new Runnable() {
                    public void run() {
                        if (blockScreen == null) return;
                        if (title == null) blockScreen.setIdle(); else blockScreen.setBusy(title, body, pct);
                    }
                });
            }
        });
        // A newer release was already seen on an earlier launch and we are still the old version:
        // block right away (no web view, no JavaScript), and re-check GitHub in the background.
        if (updater.knownUpdateRequired()) {
            showUpdateRequired(updater.requiredVersion());
            updater.check(true);
            return;
        }
        PushTokenStore.init(this);
        fetchPushToken();
        // Notification permission is no longer asked at launch: the web app shows its own
        // "Enable Notifications?" modal after login and calls AsklyNotifications.request().
        haptics = new Haptics(this);

        try {
            LocalServer.start();
        } catch (Exception e) {
            Log.e(TAG, "Local server failed to start", e);
            showFatal("Couldn't start the local server: " + e.getMessage());
            return;
        }

        bridgeJs = readAsset("messaging/bridge.js");
        try {
            configureWebView();
        } catch (Throwable t) {
            Log.e(TAG, "WebView unavailable", t);
            showWebViewHelp(true, 0);
            return;
        }

        // OPFS with synchronous access handles (SQLite WASM) needs Chromium 102+.
        // The WebView's package version is NOT the Chromium version on some phones (Huawei says
        // 14.x / 15.x), so read the real Chromium number from the user-agent ("Chrome/99.0...").
        try {
            int chromium = 0;
            if (webView != null) {
                Matcher mm = Pattern.compile("Chrome/(\\d+)").matcher(webView.getSettings().getUserAgentString());
                if (mm.find()) chromium = Integer.parseInt(mm.group(1));
            }
            Log.i(TAG, "WebView Chromium " + chromium);
            if (chromium > 0 && chromium < AppConfig.MIN_CHROMIUM) {
                showWebViewHelp(false, chromium);
                return;
            }
        } catch (Throwable ignored) {
        }

        controller = new AppController(this);
        controller.startUpOrSync();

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
        if (awaitingNotifSettings) {
            awaitingNotifSettings = false;
            deliverNotifResult(notificationsEnabledNow());
        }
    }

    @Override
    protected void onDestroy() {
        try {
            if (webView != null) {
                ViewGroup p = (ViewGroup) webView.getParent();
                if (p != null) p.removeView(webView);
                webView.destroy();
            }
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    private boolean backWaiting = false;

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (updater != null && updater.isInstalling()) return;   // stay on the install screen
        if (photoPicker != null) { closePhotoPicker(); finishFileChooser(null); return; }
        if (customView != null) { hideCustomView(); return; }
        if (webView == null) { defaultBack(); return; }
        if (backWaiting) return;
        // Ask the page first: it can handle Back itself (e.g. close an open chat) by calling
        // preventDefault() on the "askly-native-back" event. No answer within 350 ms = default.
        backWaiting = true;
        final boolean[] done = {false};
        webView.evaluateJavascript(
                "(function(){try{var e=new CustomEvent('askly-native-back',{cancelable:true});"
                        + "return !window.dispatchEvent(e);}catch(x){return false;}})()",
                new ValueCallback<String>() {
                    public void onReceiveValue(String value) {
                        if (done[0]) return;
                        done[0] = true;
                        backWaiting = false;
                        if (!"true".equals(value)) defaultBack();
                    }
                });
        root.postDelayed(new Runnable() {
            public void run() {
                if (done[0]) return;
                done[0] = true;
                backWaiting = false;
                defaultBack();
            }
        }, 350);
    }

    private void defaultBack() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else moveTaskToBack(true);
    }

    // ------------------------------------------------------------------
    // WebView
    // ------------------------------------------------------------------

    private String appOrigin() {
        return "http://" + AppConfig.LOCAL_HOST + ":" + localPort();
    }

    private boolean isAppOrigin(String uri) {
        if (uri == null) return false;
        String o = appOrigin();
        return uri.equals(o) || uri.startsWith(o + "/");
    }

    private String readAsset(String path) {
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) != -1) out.write(b, 0, n);
            return out.toString("UTF-8");
        } catch (Exception e) {
            Log.e(TAG, "Couldn't read asset " + path, e);
            return "";
        }
    }

    @SuppressWarnings("deprecation")
    private void configureWebView() {
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);            // localStorage / sessionStorage
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setGeolocationEnabled(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);

        // The app runs on http://127.0.0.1 but talks to your backend, so its cookies are
        // "third party". Accept them, otherwise logins/sessions silently fail.
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setBackgroundColor(Color.BLACK);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.addJavascriptInterface(new Bridge(), "AsklyBridge");

        // Best: inject the bridge before any page script runs (WebView 80+).
        docStartInjected = false;
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                Set<String> rules = new HashSet<>();
                rules.add(appOrigin());
                WebViewCompat.addDocumentStartJavaScript(webView, bridgeJs, rules);
                docStartInjected = true;
            }
        } catch (Throwable t) {
            Log.w(TAG, "No document-start script support: " + t);
        }

        blockServiceWorkers();
        webView.setWebViewClient(new AppWebViewClient());
        webView.setWebChromeClient(new AppChromeClient());
        webView.setDownloadListener(new android.webkit.DownloadListener() {
            public void onDownloadStart(String url, String ua, String cd, String mime, long len) {
                startDownload(url, ua, cd, mime);
            }
        });
    }

    /** Service workers can never run in the app: every request they make is refused. */
    private void blockServiceWorkers() {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) return;
            android.webkit.ServiceWorkerController c = android.webkit.ServiceWorkerController.getInstance();
            c.setServiceWorkerClient(new android.webkit.ServiceWorkerClient() {
                @Override
                public android.webkit.WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    return new android.webkit.WebResourceResponse("text/plain", "utf-8", 403, "Blocked",
                            new java.util.HashMap<String, String>(), new ByteArrayInputStream(new byte[0]));
                }
            });
            c.getServiceWorkerWebSettings().setBlockNetworkLoads(true);
            c.getServiceWorkerWebSettings().setAllowContentAccess(false);
            c.getServiceWorkerWebSettings().setAllowFileAccess(false);
        } catch (Throwable t) {
            Log.w(TAG, "Couldn't configure service worker blocking: " + t);
        }
    }

    private void injectBridgeFallback(String url) {
        if (docStartInjected || webView == null || bridgeJs.isEmpty()) return;
        if (isAppOrigin(url)) webView.evaluateJavascript(bridgeJs, null);
    }

    private final class AppWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            String u = r.getUrl() == null ? "" : r.getUrl().toString();
            String l = u.toLowerCase();
            // mailto:, tel:, market: etc. are not handled by the engine itself.
            if (l.startsWith("mailto:") || l.startsWith("tel:") || l.startsWith("sms:")
                    || l.startsWith("geo:") || l.startsWith("market:") || l.startsWith("intent:")) {
                openExternal(u);
                return true;
            }
            // Other sites open in the phone's browser, so only your own pages ever get the app bridge.
            if (r.isForMainFrame() && (l.startsWith("http://") || l.startsWith("https://")) && !isAppOrigin(u)) {
                openExternal(u);
                return true;
            }
            return false;
        }

        @Override
        public void onPageStarted(WebView v, String url, Bitmap favicon) {
            currentUrl = url == null ? "" : url;
            injectBridgeFallback(url);
        }

        @Override
        public void onPageFinished(WebView v, String url) {
            currentUrl = url == null ? "" : url;
            injectBridgeFallback(url);
            if (isAppOrigin(url)) verifyOldCaches();
            lastSig = null;
            if (root != null) root.post(new Runnable() { public void run() { root.requestApplyInsets(); } });
        }

        @Override
        public void doUpdateVisitedHistory(WebView v, String url, boolean isReload) {
            currentUrl = url == null ? "" : url;
        }

        // The renderer crashed or was killed by Android: build a fresh WebView and reload.
        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            recoverWebView();
            return true;
        }
    }

    private final class AppChromeClient extends WebChromeClient {
        // Camera / microphone (getUserMedia)
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (!isAppOrigin(request.getOrigin() == null ? null : request.getOrigin().toString())) {
                        request.deny();
                        return;
                    }
                    List<String> res = new ArrayList<>();
                    List<String> need = new ArrayList<>();
                    for (String r : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) {
                            res.add(r);
                            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
                                need.add(Manifest.permission.CAMERA);
                        } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                            res.add(r);
                            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                                need.add(Manifest.permission.RECORD_AUDIO);
                        }
                    }
                    if (res.isEmpty()) { request.deny(); return; }
                    String[] granted = res.toArray(new String[0]);
                    if (need.isEmpty()) { request.grant(granted); return; }
                    if (pendingMediaRequest != null) pendingMediaRequest.deny();
                    pendingMediaRequest = request;
                    pendingMediaResources = granted;
                    requestPermissions(need.toArray(new String[0]), REQ_MEDIA);
                }
            });
        }

        // Geolocation
        @Override
        public void onGeolocationPermissionsShowPrompt(final String origin, final GeolocationPermissions.Callback callback) {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (!isAppOrigin(origin)) { callback.invoke(origin, false, false); return; }
                    if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                        callback.invoke(origin, true, false);
                        return;
                    }
                    pendingGeoCallback = callback;
                    pendingGeoOrigin = origin;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_GEO);
                }
            });
        }

        // <input type="file">
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (filePathCallback != null) filePathCallback.onReceiveValue(null);
            filePathCallback = cb;
            // Photos: our own picker inside the app (never the phone's one).
            if (NativePhotoPicker.wants(params)) {
                final boolean multi = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                final boolean video = NativePhotoPicker.acceptsVideo(params);
                runOnUiThread(new Runnable() {
                    public void run() { openPhotoPicker(multi, video); }
                });
                return true;
            }
            try {
                startActivityForResult(params.createIntent(), REQ_FILE);
            } catch (Exception e) {
                filePathCallback = null;
                cb.onReceiveValue(null);
                return false;
            }
            return true;
        }

        // <video> / Fullscreen API
        @Override
        public void onShowCustomView(View view, CustomViewCallback cb) {
            if (customView != null) { cb.onCustomViewHidden(); return; }
            customView = view;
            customViewCallback = cb;
            root.addView(view, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            setFullscreen(true);
        }

        @Override
        public void onHideCustomView() { hideCustomView(); }

        // window.open() / target="_blank": http(s) goes to the phone's browser, own pages stay here.
        @Override
        public boolean onCreateWindow(WebView v, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            final WebView tmp = new WebView(MainActivity.this);
            tmp.setWebViewClient(new WebViewClient() {
                private boolean handled = false;
                private void take(String url) {
                    if (handled || url == null || url.equals("about:blank")) return;
                    handled = true;
                    openNewWindow(url);
                    tmp.post(new Runnable() { public void run() { try { tmp.destroy(); } catch (Exception ignored) { } } });
                }
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                    take(r.getUrl() == null ? null : r.getUrl().toString());
                    return true;
                }
                @Override
                public void onPageStarted(WebView w, String url, Bitmap f) {
                    take(url);
                    try { w.stopLoading(); } catch (Exception ignored) { }
                }
            });
            WebView.WebViewTransport t = (WebView.WebViewTransport) resultMsg.obj;
            t.setWebView(tmp);
            resultMsg.sendToTarget();
            return true;
        }

        // alert() / confirm() / prompt(): WebView shows nothing unless the app does.
        @Override
        public boolean onJsAlert(WebView v, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView v, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView v, String url, String message, String def, final JsPromptResult result) {
            final EditText input = new EditText(MainActivity.this);
            input.setText(def);
            new AlertDialog.Builder(MainActivity.this).setMessage(message).setView(input)
                    .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
            return true;
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            Log.d(TAG, "console: " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
            return true;
        }
    }

    // ---- Own photo picker -------------------------------------------------

    private NativePhotoPicker photoPicker;
    private boolean pickerMulti, pickerVideo;
    private volatile int pickerTopPx, pickerBottomPx;

    private void finishFileChooser(Uri[] result) {
        ValueCallback<Uri[]> cb = filePathCallback;
        filePathCallback = null;
        if (cb != null) cb.onReceiveValue(result);
    }

    private void openPhotoPicker(boolean multi, boolean video) {
        pickerMulti = multi;
        pickerVideo = video;
        if (NativePhotoPicker.hasAccess(this)) { showPhotoPicker(); return; }
        requestPermissions(NativePhotoPicker.permissions(), REQ_PHOTOS);
    }

    private void showPhotoPicker() {
        if (photoPicker != null) return;
        float dn = getResources().getDisplayMetrics().density;
        photoPicker = new NativePhotoPicker(this, pickerMulti, pickerVideo,
                pickerTopPx / dn, pickerBottomPx / dn,
                new NativePhotoPicker.Listener() {
                    public void onDone(Uri[] uris) { closePhotoPicker(); finishFileChooser(uris); }
                    public void onCancel() { closePhotoPicker(); finishFileChooser(null); }
                });
        root.addView(photoPicker, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void closePhotoPicker() {
        if (photoPicker == null) return;
        root.removeView(photoPicker);
        photoPicker = null;
    }

    private void hideCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        if (customViewCallback != null) customViewCallback.onCustomViewHidden();
        customViewCallback = null;
        setFullscreen(false);
    }

    private void openNewWindow(final String uri) {
        if (uri == null) return;
        runOnUiThread(new Runnable() {
            public void run() {
                if (isAppOrigin(uri) && webView != null) webView.loadUrl(uri);
                else openExternal(uri);
            }
        });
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

    /** The page can only talk to the app through this object (same functions as iOS). */
    private final class Bridge {
        private boolean trusted() { return isAppOrigin(currentUrl); }

        @JavascriptInterface
        public void post(String json) {
            if (trusted()) handleBridgeMessage(json);
        }

        @JavascriptInterface
        public boolean notificationsEnabled() {
            return trusted() && notificationsEnabledNow();
        }

        @JavascriptInterface
        public void requestNotifications() {
            if (!trusted()) return;
            runOnUiThread(new Runnable() { public void run() { requestNotificationsFromPage(); } });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            if (!trusted()) return;
            runOnUiThread(new Runnable() { public void run() { openNotificationSettingsNow(); } });
        }

        @JavascriptInterface
        public String getState() {
            try { return stateJson().toString(); } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface
        public void saveBlob(String base64, String mime, String name) {
            if (!trusted()) return;
            if (base64 == null || base64.isEmpty()) { toast("Download failed"); return; }
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String m = (mime == null || mime.isEmpty()) ? "application/octet-stream" : mime;
                String n = downloadName(null, name, m);
                writeToDownloads(n, m, new ByteArrayInputStream(data));
                toast("Saved to Downloads: " + n);
            } catch (Exception e) {
                Log.w(TAG, "Blob save failed", e);
                toast("Download failed");
            }
        }
    }

    private void recoverWebView() {
        runOnUiThread(new Runnable() {
            public void run() {
                if (blocked || webView == null) return;
                try {
                    int idx = content.indexOfChild(webView);
                    content.removeView(webView);
                    webView.destroy();
                    webView = new WebView(MainActivity.this);
                    content.addView(webView, idx < 0 ? 1 : idx,
                            new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
                    configureWebView();
                    pageLoaded = false;
                    lastSig = null;
                    tryLoad();
                } catch (Throwable t) {
                    Log.e(TAG, "Couldn't recover WebView", t);
                }
            }
        });
    }

    // ---- Android runtime permissions -----------------------------------

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MEDIA && pendingMediaRequest != null) {
            PermissionRequest req = pendingMediaRequest;
            String[] res = pendingMediaResources;
            pendingMediaRequest = null;
            pendingMediaResources = null;
            boolean all = grantResults.length > 0;
            for (int r : grantResults) if (r != PackageManager.PERMISSION_GRANTED) all = false;
            if (all) req.grant(res); else req.deny();
        } else if (requestCode == REQ_PHOTOS) {
            if (NativePhotoPicker.hasAccess(this)) showPhotoPicker();
            else {
                toast("Allow photo access to choose a picture");
                finishFileChooser(null);
            }
        } else if (requestCode == REQ_NOTIF) {
            boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            deliverNotifResult(ok && notificationsEnabledNow());
        } else if (requestCode == REQ_GEO && pendingGeoCallback != null) {
            boolean ok = false;
            for (int r : grantResults) if (r == PackageManager.PERMISSION_GRANTED) ok = true;
            pendingGeoCallback.invoke(pendingGeoOrigin, ok, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
    }

    /**
     * WebView has no Web Notifications API, so the page asks the app instead
     * (window.AsklyNotifications, see bridge.js). Works on every Android version:
     *  - Android 13+: shows the system POST_NOTIFICATIONS prompt, or opens the app's
     *    notification settings if the user already denied it (Android stops showing the prompt).
     *  - Android 12 and lower: no prompt exists; if the user switched notifications off, opens settings.
     */
    private boolean notificationsEnabledNow() {
        try {
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            return nm == null || nm.areNotificationsEnabled();
        } catch (Throwable t) {
            return false;
        }
    }

    private void requestNotificationsFromPage() {
        if (notificationsEnabledNow()) { deliverNotifResult(true); return; }
        // Make sure the channel exists so the system lists it in the app's notification settings.
        try { AsklyMessagingService.ensureChannel(this); } catch (Throwable ignored) {}
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            boolean askedBefore = prefs.getBoolean("notifAsked", false);
            if (askedBefore && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                // Denied for good: the system will not show the prompt again.
                openNotificationSettingsNow();
                return;
            }
            prefs.edit().putBoolean("notifAsked", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
            return;
        }
        // Permission granted (or Android 12-) but notifications are switched off in settings.
        openNotificationSettingsNow();
    }

    private void openNotificationSettingsNow() {
        try {
            awaitingNotifSettings = true;
            Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
            startActivity(i);
        } catch (Exception e) {
            awaitingNotifSettings = false;
            Log.w(TAG, "Couldn't open notification settings", e);
            deliverNotifResult(false);
        }
    }

    private void deliverNotifResult(final boolean ok) {
        runOnUiThread(new Runnable() {
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript("window.__asklyNotifResult&&window.__asklyNotifResult(" + ok + ")", null);
                }
            }
        });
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

    private void startDownload(final String url, final String userAgent, final String cd, final String mime) {
        if (url == null) { toast("Download failed"); return; }
        if (url.startsWith("blob:")) {
            // WebView can't fetch blob: URLs itself: ask the page to read it and hand the bytes back.
            final String guess = URLUtil.guessFileName(url, cd, mime);
            runOnUiThread(new Runnable() {
                public void run() {
                    if (webView != null) webView.evaluateJavascript("window.__asklyFetchBlob&&window.__asklyFetchBlob("
                            + JSONObject.quote(url) + "," + JSONObject.quote(guess) + ")", null);
                }
            });
            return;
        }
        if (url.startsWith("data:")) {
            try {
                int comma = url.indexOf(',');
                String meta = url.substring(5, comma);
                String m = meta.contains(";") ? meta.substring(0, meta.indexOf(';')) : meta;
                if (m.isEmpty()) m = "application/octet-stream";
                byte[] data = meta.contains(";base64")
                        ? Base64.decode(url.substring(comma + 1), Base64.DEFAULT)
                        : Uri.decode(url.substring(comma + 1)).getBytes("UTF-8");
                String n = downloadName(cd, null, m);
                writeToDownloads(n, m, new ByteArrayInputStream(data));
                toast("Saved to Downloads: " + n);
            } catch (Exception e) {
                Log.w(TAG, "data: download failed", e);
                toast("Download failed");
            }
            return;
        }
        new Thread(new Runnable() {
            public void run() {
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setRequestProperty("User-Agent", userAgent);
                    String ck = CookieManager.getInstance().getCookie(url);
                    if (ck != null) c.setRequestProperty("Cookie", ck);
                    String m = mime;
                    if (m == null || m.isEmpty()) m = c.getContentType();
                    if (m != null && m.contains(";")) m = m.substring(0, m.indexOf(';')).trim();
                    if (m == null || m.isEmpty()) m = "application/octet-stream";
                    String disp = (cd != null && !cd.isEmpty()) ? cd : c.getHeaderField("Content-Disposition");
                    String name = downloadName(disp, url, m);
                    InputStream in = c.getInputStream();
                    try {
                        writeToDownloads(name, m, in);
                    } finally {
                        try { in.close(); } catch (Exception ignored) { }
                    }
                    toast("Saved to Downloads: " + name);
                } catch (Exception e) {
                    Log.w(TAG, "Download failed", e);
                    toast("Download failed");
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        }, "askly-download").start();
    }

    /** cd = Content-Disposition (may be null), hint = a file name or URL to fall back on. */
    private static String downloadName(String cd, String hint, String mime) {
        String name = null;
        if (cd != null) {
            Matcher m = Pattern.compile("filename\\*?=(?:UTF-8'')?\"?([^\";]+)\"?", Pattern.CASE_INSENSITIVE).matcher(cd);
            if (m.find()) name = Uri.decode(m.group(1).trim());
        }
        if ((name == null || name.isEmpty()) && hint != null && !hint.isEmpty()) {
            if (hint.contains("/")) {
                String last = Uri.parse(hint).getLastPathSegment();
                if (last != null && !last.isEmpty()) name = last;
            } else {
                name = hint;
            }
        }
        if (name == null || name.isEmpty()) name = "download";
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

    private boolean verifyCachesPending = false;

    /**
     * First launch of a new app version: delete the old web files cache from disk BEFORE the web view
     * exists, so the new files load on the very first page - no reload. Logins/chats (cookies, local
     * storage, IndexedDB) are not touched. Any folder layout is found by name, and a safety check
     * after the page loads (verifyOldCaches) makes sure no old service worker / cache survived.
     */
    @SuppressWarnings("deprecation")
    private void clearOldWebCacheOnNewVersion() {
        try {
            android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            int cur = (int) (Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
            if (prefs.getInt("cache_version_code", -1) == cur) return;
            verifyCachesPending = true;
            java.io.File[] dirs = new java.io.File(getApplicationInfo().dataDir).listFiles();
            if (dirs != null) {
                for (java.io.File d : dirs) {
                    if (d.isDirectory() && d.getName().startsWith("app_webview")) purgeCacheDirs(d, 0);
                }
            }
            deleteRecursive(new java.io.File(getCacheDir(), "WebView"));
            prefs.edit().putInt("cache_version_code", cur).apply();
        } catch (Exception e) {
            Log.w(TAG, "cache clear failed: " + e);
        }
    }

    private void purgeCacheDirs(java.io.File dir, int depth) {
        if (depth > 4) return;
        java.io.File[] kids = dir.listFiles();
        if (kids == null) return;
        for (java.io.File f : kids) {
            if (!f.isDirectory()) continue;
            String n = f.getName();
            if (n.equals("Cache") || n.equals("Code Cache") || n.equals("Service Worker") || n.equals("GPUCache")) deleteRecursive(f);
            else purgeCacheDirs(f, depth + 1);
        }
    }

    /**
     * Safety net, new version only: if an old service worker or cache somehow survived, remove it and
     * reload once so the new files are used. Normally finds nothing, so there is no reload.
     */
    private void verifyOldCaches() {
        if (!verifyCachesPending || webView == null) return;
        verifyCachesPending = false;
        webView.evaluateJavascript("(async function(){try{var n=0;"
                + "if(navigator.serviceWorker){var r=await navigator.serviceWorker.getRegistrations();for(var x of r){await x.unregister();n++}}"
                + "if(window.caches){var k=await caches.keys();for(var c of k){await caches.delete(c);n++}}"
                + "if(n>0&&!sessionStorage.getItem('__swpurged')){sessionStorage.setItem('__swpurged','1');location.reload()}"
                + "}catch(e){}})()", null);
    }

    private static void deleteRecursive(java.io.File f) {
        if (f == null || !f.exists()) return;
        java.io.File[] kids = f.listFiles();
        if (kids != null) for (java.io.File k : kids) deleteRecursive(k);
        f.delete();
    }

    private void tryLoad() {
        if (entryPath == null || webView == null) return;
        if (!pageLoaded || forceReload) {
            if (verifyCachesPending) webView.clearCache(true);
            webView.loadUrl(appOrigin() + entryPath);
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
        if (webView == null) return;
        try {
            JSONObject o = stateJson();
            String sig = o.toString();
            if (sig.equals(lastSig)) return;
            lastSig = sig;
            lastKbDp = dp;
            webView.evaluateJavascript("window.__asklyNative&&window.__asklyNative(" + sig + ")", null);
        } catch (Exception e) {
            Log.w(TAG, "Couldn't send keyboard height: " + e);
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
                    if (type.equals("updateNativeApp")) {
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
        // The REAL insets decide, not the settings: some phones (Xiaomi, Huawei, Samsung "hide bar")
        // report 3-button mode while the bar is hidden / swiped away, which used to leave a black
        // strip at the bottom. No visible buttons => nothing is reserved at all.
        if (!navButtonsVisible(insets, imeBottom)) {
            navBottom = 0;
            // Fallback for phones that under-report (some One UI / OEM builds): the guesses above
            // said "no bar", but the screen really is taller than the app area. Never in gesture mode.
            if (!fullscreen && navMode() != 2) navBottom = displayDiffBottom();
        }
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
        navSpacer.getLayoutParams().height = spacer;
        statusSpacer.requestLayout();
        navSpacer.requestLayout();
        content.setPadding(0, 0, 0, 0);
        float density = getResources().getDisplayMetrics().density;
        insTop = Math.round(top / density);
        insLeft = Math.round(left / density);
        insRight = Math.round(right / density);
        insBottom = (fullscreen || nativeSpacer) ? 0 : Math.round(navBottom / density);
        currentKbDp = Math.round(covered / density);
        sendKeyboardHeight(currentKbDp);
        if (blockScreen != null) blockScreen.setInsetsDp(insTop, insBottom);
        pickerTopPx = top;
        pickerBottomPx = navBottomPx(insets);
        if (photoPicker != null) photoPicker.setInsets(pickerTopPx, pickerBottomPx);
    }

    private int navBottomPx(WindowInsets insets) {
        return Build.VERSION.SDK_INT >= 30
                ? insets.getInsets(WindowInsets.Type.systemBars()).bottom
                : insets.getSystemWindowInsetBottom();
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

    /** True only while the on-screen back/home/recents buttons are really showing. */
    @SuppressWarnings("deprecation")
    private boolean navButtonsVisible(WindowInsets insets, int imeBottom) {
        if (navMode() == 2) return false;                       // gesture navigation
        if (Build.VERSION.SDK_INT >= 30) {
            if (!insets.isVisible(WindowInsets.Type.navigationBars())) return false;   // swiped away / hidden
            // Gesture pill or hidden bar: nothing tappable at the bottom.
            return insets.getInsets(WindowInsets.Type.tappableElement()).bottom > 0;
        }
        // Android 8-10: the system inset is 0 when the bar is hidden (and no keyboard is open).
        if (imeBottom == 0) return false;
        return !isGestureNav(insets);
    }

    /** Real display height minus the app's usable height = a visible bottom navigation bar (portrait). */
    @SuppressWarnings("deprecation")
    private int displayDiffBottom() {
        try {
            android.view.Display d = getWindowManager().getDefaultDisplay();
            android.graphics.Point real = new android.graphics.Point();
            android.graphics.Point app = new android.graphics.Point();
            d.getRealSize(real);
            d.getSize(app);
            return Math.max(0, real.y - app.y);
        } catch (Exception e) {
            return 0;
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

        try {
            webView = new WebView(this);
            content.addView(webView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        } catch (Throwable t) {
            webView = null;   // reported by onCreate (configureWebView throws, showFatal explains)
            Log.e(TAG, "Couldn't create WebView", t);
        }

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


    // ------------------------------------------------------------------
    // Blocking screens (no web view, no JavaScript)
    // ------------------------------------------------------------------

    /** Stops every page and JavaScript task and throws the web view away. */
    private void killWebView() {
        blocked = true;
        pageLoaded = false;
        if (webView == null) return;
        try {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.onPause();
            webView.pauseTimers();
            ViewGroup p = (ViewGroup) webView.getParent();
            if (p != null) p.removeView(webView);
            webView.removeAllViews();
            webView.destroy();
        } catch (Exception ignored) {
        }
        webView = null;
    }

    private void showBlock(BlockScreen s) {
        if (blockScreen != null) root.removeView(blockScreen);
        blockScreen = s;
        s.setInsetsDp(insTop, insBottom);
        if (overlay != null) overlay.setVisibility(View.GONE);
        root.addView(s, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        applyBars(Color.BLACK, Color.BLACK, null, null, false);
    }

    /** "Askly is out of date": full screen, the only button installs the new release. */
    private void showUpdateRequired(String version) {
        killWebView();
        String body = "A new version of Askly" + (version == null || version.isEmpty() ? "" : " (" + version + ")")
                + " is out. You need to update to keep using the app.";
        showBlock(new BlockScreen(this, "Askly is out of date", body)
                .addButton("Update", true, new Runnable() {
                    public void run() { if (updater != null) updater.install(); }
                }));
    }

    private void openLink(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception e) {
            toast("Couldn't open the link");
        }
    }

    private void openPlayStoreWebView() {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(AppConfig.WEBVIEW_PLAY_MARKET)));
        } catch (Exception e) {
            openLink(AppConfig.WEBVIEW_PLAY_WEB);
        }
    }

    /**
     * The phone's WebView is missing / too old for Askly. Detect which WebView the phone really uses
     * and offer the matching way to update it: Huawei WebView for Huawei, a system update for Amazon
     * Fire, and the Play Store or Uptodown for everyone else (some phones have no Google services).
     */
    private void showWebViewHelp(boolean missing, int chromium) {
        killWebView();
        String pkg = "";
        try {
            PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(this);
            if (wv != null && wv.packageName != null) pkg = wv.packageName;
        } catch (Throwable ignored) {
        }
        String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase();
        boolean huawei = pkg.equals("com.huawei.webview") || maker.equals("huawei");
        boolean amazon = pkg.startsWith("com.amazon.webview") || maker.equals("amazon");

        String detail = missing ? "Your phone's WebView is missing or turned off."
                : "Your phone's WebView is too old (Chromium " + chromium + "; Askly needs " + AppConfig.MIN_CHROMIUM + " or newer).";
        BlockScreen s;
        if (huawei) {
            s = new BlockScreen(this, "Your WebView needs an update",
                    detail + "\n\nOn Huawei phones, updating Huawei WebView fixes this.")
                    .addButton("Update Huawei WebView", true, new Runnable() {
                        public void run() { openLink(AppConfig.HUAWEI_WEBVIEW_UPTODOWN); }
                    });
        } else if (amazon) {
            s = new BlockScreen(this, "Your WebView needs an update",
                    detail + "\n\nOn Fire tablets the WebView updates with the system. Open Settings → Device Options → System Updates and install any update, then come back.");
        } else {
            s = new BlockScreen(this, "Your WebView needs an update",
                    detail + "\n\nUpdate \"Android System WebView\" (and Chrome), then open Askly again.")
                    .addButton("Update on Google Play", true, new Runnable() {
                        public void run() { openPlayStoreWebView(); }
                    })
                    .addButton("Download from Uptodown", false, new Runnable() {
                        public void run() { openLink(AppConfig.WEBVIEW_UPTODOWN); }
                    })
                    .addNote("No Google Play on your phone? Use the Uptodown button.");
        }
        s.addButton("I've updated it — try again", false, new Runnable() {
            public void run() { recreate(); }
        });
        showBlock(s);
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
}
