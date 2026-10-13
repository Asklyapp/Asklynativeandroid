package com.askly.android;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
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
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.WebExtension;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity implements AppController.Listener {

    private static final String TAG = "Askly";
    private static final String EXTENSION_URI = "resource://android/assets/messaging/";
    private static final String EXTENSION_ID = "bridge@askly.app";
    private static final int REQ_FILE = 4711;

    private static GeckoRuntime sRuntime;

    private SharedPreferences prefs;
    private FrameLayout root;
    private LinearLayout content;
    private View statusSpacer;
    private View navSpacer;
    private GeckoView geckoView;
    private GeckoSession session;

    private LinearLayout overlay;
    private TextView titleView;
    private TextView detailView;
    private ProgressBar progressBar;

    private AppController controller;
    private Haptics haptics;

    private int statusColor = Color.BLACK;
    private int navColor = Color.BLACK;

    private boolean extensionReady = false;
    private String entryPath = null;
    private boolean forceReload = false;
    private boolean pageLoaded = false;
    private boolean canGoBack = false;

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
        ManifestStore.init(this);
        haptics = new Haptics(this);

        try {
            LocalServer.start();
        } catch (Exception e) {
            Log.e(TAG, "Local server failed to start", e);
            showFatal("Couldn't start the local server: " + e.getMessage());
            return;
        }

        if (sRuntime == null) sRuntime = GeckoRuntime.create(getApplicationContext());
        openSession();
        installBridgeExtension();

        controller = new AppController(this);
        controller.startUpOrSync();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (controller != null) controller.onForeground();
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
        });

        session.setContentDelegate(new GeckoSession.ContentDelegate() {
            public void onCrash(GeckoSession s) { recoverSession(); }
            public void onKill(GeckoSession s) { recoverSession(); }
        });

        session.setPromptDelegate(new GeckoSession.PromptDelegate() {
            public GeckoResult<PromptResponse> onFilePrompt(GeckoSession s, FilePrompt prompt) {
                return handleFilePrompt(prompt);
            }
        });

        session.open(sRuntime);
        geckoView.setSession(session);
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
            handleBridgeMessage(message);
            return null;
        }

        // Older GeckoView signature, harmless if unused.
        public GeckoResult<Object> onMessage(Object message, WebExtension.MessageSender sender) {
            handleBridgeMessage(message);
            return null;
        }
    };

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
