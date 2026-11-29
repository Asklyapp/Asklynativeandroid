package com.askly.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.IntentSender;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Checks GitHub for a newer release of the app (public repo, no token needed), offers it, downloads
 * the APK while the app stays open, and hands it to Android's installer.
 *
 * A release counts as newer when its tag (for example "v5.0.9") is a higher version than the one in
 * the version.json bundled inside the installed app. The workflow writes the tag straight from that
 * same version.json, so you only ever edit the number in one place.
 *
 * When a newer release exists the activity is told through Listener.onUpdateRequired(): it kills the
 * web view and shows the blocking "Askly is out of date" screen, whose button calls install().
 */
final class AppUpdater {

    private static final String ACTION = "com.askly.android.INSTALL_RESULT";
    private static final long RECHECK_MS = 30L * 60L * 1000L;

    private static final String VERSION_JSON = "/native/app/os/srcc/version.json";
    private static final String PREF_REQUIRED = "requiredVersion";

    interface Listener {
        void onUpdateRequired(String version, String notes);
        /** Install screen text. title == null: back to the normal "out of date" screen. pct < 0: spinner. */
        void onInstallUi(String title, String body, int pct);
    }

    private static final class Release {
        String version; String tag; String notes; String url; long size;
    }

    private final Activity act;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();

    private boolean checking = false, downloading = false, awaitingPermission = false, installing = false;
    private long lastCheck = 0;
    private Release pending;
    private AlertDialog dialog;
    private ProgressBar bar;
    private TextView status;
    private BroadcastReceiver receiver;

    private final Listener listener;
    private final android.content.SharedPreferences prefs;

    AppUpdater(Activity act, Listener listener) {
        this.act = act;
        this.listener = listener;
        this.prefs = act.getSharedPreferences("askly", Context.MODE_PRIVATE);
    }

    /** Version of the app that is installed = the version.json bundled inside this APK. */
    String installedVersion() {
        try {
            byte[] d = AssetStore.get().data(VERSION_JSON);
            if (d == null) return null;
            return new JSONObject(new String(d, StandardCharsets.UTF_8)).optString("version", null);
        } catch (Exception e) {
            return null;
        }
    }

    /** "public" or "beta": the releaseType in the version.json bundled inside this APK (default beta). */
    String installedType() {
        try {
            byte[] d = AssetStore.get().data(VERSION_JSON);
            if (d == null) return "beta";
            String t = new JSONObject(new String(d, StandardCharsets.UTF_8)).optString("releaseType", "beta");
            return "public".equalsIgnoreCase(t.trim()) ? "public" : "beta";
        } catch (Exception e) {
            return "beta";
        }
    }

    /** Public builds only look at the public repo, beta builds only at the beta repo. */
    private String updateRepo() {
        return "public".equals(installedType()) ? AppConfig.GITHUB_REPO_PUBLIC : AppConfig.GITHUB_REPO_BETA;
    }

    /**
     * Runs before the app starts: a newer release was seen on an earlier launch and this install is
     * still older, so block immediately instead of waiting for the network.
     */
    boolean knownUpdateRequired() {
        String saved = prefs.getString(PREF_REQUIRED, null);
        String mine = installedVersion();
        return saved != null && mine != null && compare(saved, mine) > 0;
    }

    String requiredVersion() { return prefs.getString(PREF_REQUIRED, ""); }

    /** Numeric dotted compare: "5.0.10" > "5.0.9". Missing parts count as 0. */
    static int compare(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length ? num(x[i]) : 0, q = i < y.length ? num(y[i]) : 0;
            if (p != q) return p < q ? -1 : 1;
        }
        return 0;
    }

    private static int num(String s) {
        try { return Integer.parseInt(s.replaceAll("[^0-9]", "")); } catch (Exception e) { return 0; }
    }

    /** True from the moment the download starts until the install fails or is cancelled. */
    boolean isInstalling() { return installing; }

    /** The "Update" button on the blocking screen. */
    void install() {
        if (pending != null) { onDownloadTapped(pending); return; }
        check(true, true);   // release details not loaded yet (offline start): fetch them, then offer
    }

    private boolean enabled() {
        String repo = updateRepo();
        return repo != null && repo.contains("/") && !repo.startsWith("OWNER/");
    }

    // ------------------------------------------------------------------ check

    void check(boolean force) { check(force, false); }

    private void check(boolean force, final boolean userAsked) {
        if (!enabled() || checking || downloading || installing) return;
        if (!force && System.currentTimeMillis() - lastCheck < RECHECK_MS) return;
        checking = true;
        bg.execute(new Runnable() {
            public void run() {
                Release r = null;
                try { r = fetchLatest(); } catch (Exception ignored) { }
                final Release rel = r;
                main.post(new Runnable() {
                    public void run() {
                        checking = false;
                        lastCheck = System.currentTimeMillis();
                        if (rel != null && !act.isFinishing()) {
                            String mine = installedVersion();
                            if (mine != null && compare(rel.version, mine) > 0) {
                                pending = rel;
                                prefs.edit().putString(PREF_REQUIRED, rel.version).apply();
                                listener.onUpdateRequired(rel.version, rel.notes);
                                if (userAsked) onDownloadTapped(rel);
                            } else if (mine != null) {
                                prefs.edit().remove(PREF_REQUIRED).apply();
                            }
                        }
                    }
                });
            }
        });
    }

    /** Back from the "allow installs" settings screen, or just returning to the app. */
    void onResume() {
        if (installing) return;   // back from the Android install prompt: stay on the install screen
        if (awaitingPermission && pending != null && canInstall()) {
            awaitingPermission = false;
            startDownload(pending);
            return;
        }
        check(false);
    }

    /**
     * Preferred: github.com/<repo>/releases/latest answers with a redirect to .../releases/tag/<tag>.
     * That is NOT part of the rate-limited REST API (60 requests/hour per IP, which phones sharing a
     * network use up quickly). The APK link follows the workflow's naming: Askly-<tag>.apk.
     * Falls back to the REST API if the redirect isn't there.
     */
    private Release fetchLatest() throws Exception {
        Release r = null;
        try { r = fetchViaRedirect(); } catch (Exception ignored) { }
        return r != null ? r : fetchViaApi();
    }

    private static String versionOfTag(String tag) {
        Matcher m = Pattern.compile("^[vV]?(\\d+(?:\\.\\d+)+)$").matcher(tag == null ? "" : tag.trim());
        return m.find() ? m.group(1) : null;
    }

    private Release fetchViaRedirect() throws Exception {
        URL url = new URL("https://github.com/" + updateRepo() + "/releases/latest");
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("User-Agent", "Askly-Android");
        try {
            int code = c.getResponseCode();
            if (code < 300 || code >= 400) return null;
            String loc = c.getHeaderField("Location");
            if (loc == null) return null;
            int i = loc.lastIndexOf("/releases/tag/");
            if (i < 0) return null;
            String tag = java.net.URLDecoder.decode(loc.substring(i + "/releases/tag/".length()), "UTF-8");
            String version = versionOfTag(tag);
            if (version == null) return null;
            Release r = new Release();
            r.tag = tag;
            r.version = version;
            r.notes = "";
            r.url = "https://github.com/" + updateRepo() + "/releases/download/" + tag + "/Askly-" + tag + ".apk";
            return r;
        } finally {
            c.disconnect();
        }
    }

    private Release fetchViaApi() throws Exception {
        URL url = new URL("https://api.github.com/repos/" + updateRepo() + "/releases/latest");
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("User-Agent", "Askly-Android");
        try {
            if (c.getResponseCode() != 200) return null;
            byte[] body = AssetStore.readAll(c.getInputStream());
            JSONObject o = new JSONObject(new String(body, StandardCharsets.UTF_8));
            Release r = new Release();
            r.tag = o.optString("tag_name", "");
            // Only real version tags count ("v5.0.9" / "5.0.9"). Old "build-57" tags are ignored.
            Matcher m = Pattern.compile("^[vV]?(\\d+(?:\\.\\d+)+)$").matcher(r.tag.trim());
            if (!m.find()) return null;
            r.version = m.group(1);
            r.notes = o.optString("body", "").trim();
            JSONArray assets = o.optJSONArray("assets");
            if (assets == null) return null;
            for (int i = 0; i < assets.length(); i++) {
                JSONObject a = assets.getJSONObject(i);
                if (a.optString("name", "").toLowerCase().endsWith(".apk")) {
                    r.url = a.optString("browser_download_url", "");
                    r.size = a.optLong("size", 0);
                    break;
                }
            }
            return (r.url == null || r.url.isEmpty()) ? null : r;
        } finally {
            c.disconnect();
        }
    }

    // ------------------------------------------------------------------ UI

    private void onDownloadTapped(final Release r) {
        if (!canInstall()) {
            awaitingPermission = true;
            dialog = new AlertDialog.Builder(act)
                    .setTitle("Allow installing updates")
                    .setMessage("Android needs your OK before Askly can install its own updates. "
                            + "Turn on \"Allow from this source\", then come back — the download starts automatically.")
                    .setPositiveButton("Open settings", new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface d, int w) {
                            try {
                                act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                        Uri.parse("package:" + act.getPackageName())));
                            } catch (Exception ignored) { }
                        }
                    })
                    .setNegativeButton("Cancel", new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface d, int w) { awaitingPermission = false; }
                    })
                    .show();
            return;
        }
        startDownload(r);
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || act.getPackageManager().canRequestPackageInstalls();
    }

    private void showProgress() {
        dismiss();
        act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        listener.onInstallUi("Updating Askly", "Downloading the update…\nKeep this screen open.", 0);
    }

    private void endInstall() {
        installing = false;
        act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        listener.onInstallUi(null, null, 0);
    }

    private void showError(String msg, final Release retry) {
        endInstall();
        dismiss();
        if (act.isFinishing()) return;
        AlertDialog.Builder b = new AlertDialog.Builder(act).setTitle("Update failed").setMessage(msg)
                .setNegativeButton("Close", null);
        if (retry != null) b.setPositiveButton("Try again", new DialogInterface.OnClickListener() {
            public void onClick(DialogInterface d, int w) { startDownload(retry); }
        });
        dialog = b.show();
    }

    private void dismiss() {
        try { if (dialog != null && dialog.isShowing()) dialog.dismiss(); } catch (Exception ignored) { }
        dialog = null;
    }

    // ------------------------------------------------------------------ download + install

    private void startDownload(final Release r) {
        if (downloading) return;
        downloading = true;
        installing = true;
        showProgress();
        registerReceiver();
        bg.execute(new Runnable() {
            public void run() {
                PackageInstaller.Session session = null;
                int id = -1;
                try {
                    PackageInstaller pi = act.getPackageManager().getPackageInstaller();
                    PackageInstaller.SessionParams p =
                            new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                    p.setAppPackageName(act.getPackageName());
                    if (r.size > 0) p.setSize(r.size);
                    id = pi.createSession(p);
                    session = pi.openSession(id);

                    HttpURLConnection c = (HttpURLConnection) new URL(r.url).openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent", "Askly-Android");
                    try {
                        if (c.getResponseCode() != 200) throw new Exception("Download failed (HTTP " + c.getResponseCode() + ")");
                        long total = c.getContentLengthLong() > 0 ? c.getContentLengthLong() : r.size;
                        try (InputStream in = c.getInputStream();
                             OutputStream out = session.openWrite("askly.apk", 0, total > 0 ? total : -1)) {
                            byte[] buf = new byte[65536];
                            long done = 0;
                            int n, lastPct = -1;
                            while ((n = in.read(buf)) != -1) {
                                out.write(buf, 0, n);
                                done += n;
                                if (total > 0) {
                                    final int pct = (int) (done * 100 / total);
                                    if (pct != lastPct) {
                                        lastPct = pct;
                                        final long d = done, t = total;
                                        main.post(new Runnable() {
                                            public void run() { setProgress(pct, d, t); }
                                        });
                                    }
                                }
                            }
                            session.fsync(out);
                        }
                    } finally {
                        c.disconnect();
                    }

                    main.post(new Runnable() {
                        public void run() {
                            listener.onInstallUi("Installing update",
                                    "Tap Install on the Android prompt.\nAskly restarts when it is done.", -1);
                        }
                    });
                    Intent cb = new Intent(ACTION).setPackage(act.getPackageName());
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    IntentSender sender = PendingIntent.getBroadcast(act, id, cb, flags).getIntentSender();
                    session.commit(sender);
                    session.close();
                    session = null;
                } catch (final Exception e) {
                    try { if (session != null) session.abandon(); } catch (Exception ignored) { }
                    main.post(new Runnable() {
                        public void run() {
                            downloading = false;
                            unregisterReceiver();
                            showError(String.valueOf(e.getMessage()), r);
                        }
                    });
                }
            }
        });
    }

    private void setProgress(int pct, long done, long total) {
        listener.onInstallUi("Updating Askly", "Downloading the update…\nKeep this screen open.\n"
                + (done / 1048576) + " / " + (total / 1048576) + " MB", pct);
    }

    @SuppressWarnings("deprecation")
    private void registerReceiver() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            public void onReceive(Context ctx, Intent i) {
                int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    listener.onInstallUi("Installing update",
                            "Tap Install on the Android prompt.\nAskly restarts when it is done.", -1);
                    Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try { act.startActivity(confirm); } catch (Exception ignored) { }
                    }
                } else if (st == PackageInstaller.STATUS_SUCCESS) {
                    downloading = false;
                    // Android now replaces the app and closes it. Stay on the install screen until then.
                    listener.onInstallUi("Update installed", "Restarting Askly…", -1);
                } else {
                    downloading = false;
                    String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    unregisterReceiver();
                    // Cancelled by the user on the Android prompt: just close quietly.
                    if (st == PackageInstaller.STATUS_FAILURE_ABORTED) {
                        endInstall();
                        dismiss();
                    } else {
                        showError(msg == null ? "The installer rejected the update." : msg, null);
                    }
                }
            }
        };
        IntentFilter f = new IntentFilter(ACTION);
        if (Build.VERSION.SDK_INT >= 33) act.getApplicationContext().registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else act.getApplicationContext().registerReceiver(receiver, f);
    }

    private void unregisterReceiver() {
        if (receiver == null) return;
        try { act.getApplicationContext().unregisterReceiver(receiver); } catch (Exception ignored) { }
        receiver = null;
    }
}
