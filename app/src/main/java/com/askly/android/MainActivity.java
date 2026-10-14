package com.askly.android;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import com.wpe.wpeview.WPEView;

import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity implements AppController.Listener {

    private static final String TAG = "Askly";
    private static final int REQ_FILE = 4711;

    private SharedPreferences prefs;
    private FrameLayout root;
    private LinearLayout content;
    private View statusSpacer;
    private View navSpacer;
    private FrameLayout webHolder;
    private WPEView webView;

    private LinearLayout overlay;
    private TextView titleView;
    private TextView detailView;
    private ProgressBar progressBar;

    private AppController controller;
    private Haptics haptics;

    private int statusColor = Color.BLACK;
    private int navColor = Color.BLACK;

    private String entryPath = null;
    private boolean forceReload = false;
    private boolean pageLoaded = false;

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
        ManifestStore.init(this);
        haptics = new Haptics(this);

        LocalServer.setContext(this);
        LocalServer.setBridgeScript(readAsset("bridge.js"));
        LocalServer.setFsShim(readAsset("fs-shim.js"));
        LocalServer.setBridge(new LocalServer.Bridge() {
            public void onMessage(String json) {
                handleBridgeMessage(json);
            }
        });
        try {
            LocalServer.start();
        } catch (Exception e) {
            Log.e(TAG, "Local server failed to start", e);
            showFatal("Couldn't start the local server: " + e.getMessage());
            return;
        }

        if (!openWebView()) return;

        controller = new AppController(this);
        controller.startUpOrSync();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && webView != null) webView.requestFocus();
    }

    /** Called from bridge.js when a text field in the page gets / loses focus. */
    private void setKeyboard(boolean show) {
        if (webView == null) return;
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm == null) return;
        if (show) {
            webView.requestFocus();
            imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
        } else {
            imm.hideSoftInputFromWindow(webView.getWindowToken(), 0);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (controller != null) controller.onForeground();
    }

    @Override
    protected void onDestroy() {
        try {
            if (webView != null) {
                webHolder.removeView(webView);
                webView.getPage().close();
                webView = null;
            }
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else moveTaskToBack(true);
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            Log.e(TAG, "Couldn't read asset " + name, e);
            return "";
        }
    }

    // ------------------------------------------------------------------
    // WPE WebKit view (WebKit 2.42, runs on Android 9+)
    // ------------------------------------------------------------------

    private boolean openWebView() {
        try {
            // The engine keeps its data (cookies, IndexedDB, OPFS...) in the app's data directory,
            // shared by every view, so it survives restarts.
            webView = new WPEView(this);
            // The keyboard only appears for a view that has focus. Without this the web view never
            // takes focus and the system ignores the engine's request to show the keyboard.
            webView.setFocusable(true);
            webView.setFocusableInTouchMode(true);
            webView.setOnTouchListener(new View.OnTouchListener() {
                public boolean onTouch(View v, MotionEvent ev) {
                    if (ev.getAction() == MotionEvent.ACTION_DOWN && !v.hasFocus()) v.requestFocus();
                    return false; // keep handling the touch normally
                }
            });
            webHolder.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            return true;
        } catch (Throwable t) {
            Log.e(TAG, "Couldn't start WPE WebKit", t);
            showFatal("Couldn't start the web engine: " + t);
            return false;
        }
    }

    private void tryLoad() {
        if (entryPath == null || webView == null) return;
        if (!pageLoaded || forceReload) {
            String url = "http://" + AppConfig.LOCAL_HOST + ":" + localPort() + entryPath;
            webView.loadUrl(url);
            webView.requestFocus();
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
    // JS bridge messages (arrive as JSON text from bridge.js)
    // ------------------------------------------------------------------

    private void handleBridgeMessage(final String json) {
        runOnUiThread(new Runnable() {
            public void run() {
                try {
                    JSONObject m = new JSONObject(json);
                    String type = m.optString("type", "");
                    if (type.equals("updateNativeApp")) {
                        if (controller != null) controller.performAppUpdate();
                    } else if (type.equals("triggerHapticPattern")) {
                        haptics.play(m.optJSONArray("pattern"));
                    } else if (type.equals("setSystemBars")) {
                        handleSetSystemBars(m);
                    } else if (type.equals("keyboard")) {
                        setKeyboard(m.optBoolean("show", false));
                    } else if (type.equals("pickFiles")) {
                        pickFiles(m.optBoolean("multiple", false), m.optString("accept", ""));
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
        int left, top, right, bottom;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            left = bars.left;
            top = bars.top;
            right = bars.right;
            bottom = Math.max(bars.bottom, ime.bottom);
        } else {
            left = insets.getSystemWindowInsetLeft();
            top = insets.getSystemWindowInsetTop();
            right = insets.getSystemWindowInsetRight();
            bottom = insets.getSystemWindowInsetBottom(); // includes the keyboard
        }
        statusSpacer.getLayoutParams().height = top;
        navSpacer.getLayoutParams().height = bottom;
        statusSpacer.requestLayout();
        navSpacer.requestLayout();
        content.setPadding(left, 0, right, 0);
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

        webHolder = new FrameLayout(this);
        content.addView(webHolder, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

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
        root.requestApplyInsets();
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
    // File picker (<input type="file">), driven by bridge.js
    // ------------------------------------------------------------------

    private void pickFiles(boolean multiple, String accept) {
        LocalServer.setPickResult(null); // drop any stale result from an earlier pick
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        List<String> mimes = new ArrayList<>();
        for (String t : accept.split(",")) {
            t = t.trim();
            if (t.contains("/")) mimes.add(t);
        }
        if (!mimes.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
        if (multiple) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(i, REQ_FILE);
        } catch (Exception e) {
            Log.w(TAG, "No file picker available: " + e);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE) return;
        if (resultCode != RESULT_OK || data == null) {
            LocalServer.setPickResult("[]"); // cancelled: lets bridge.js stop waiting
            return;
        }

        List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            for (int k = 0; k < clip.getItemCount(); k++) uris.add(clip.getItemAt(k).getUri());
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        if (uris.isEmpty()) {
            LocalServer.setPickResult("[]");
            return;
        }

        LocalServer.clearPicked();
        JSONArray list = new JSONArray();
        try {
            for (Uri uri : uris) {
                String mime = getContentResolver().getType(uri);
                String id = LocalServer.registerPicked(uri, mime);
                JSONObject o = new JSONObject();
                o.put("url", "/__picked/" + id);
                o.put("name", displayName(uri));
                o.put("type", mime == null ? "" : mime);
                list.put(o);
            }
        } catch (Exception e) {
            Log.w(TAG, "Couldn't read picked files: " + e);
            LocalServer.setPickResult("[]");
            return;
        }
        // The page polls /__pick_result (see bridge.js); this engine has no evaluateJavascript().
        LocalServer.setPickResult(list.toString());
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {
        }
        if (name == null || name.isEmpty()) {
            name = uri.getLastPathSegment();
            if (name == null || name.isEmpty()) name = "file";
        }
        return name;
    }
}
