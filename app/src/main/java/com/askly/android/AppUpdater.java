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
 * A release counts as newer when its tag ends in a number ("build-57") that is bigger than the
 * installed versionCode. The workflow sets versionCode = run number, so the two always line up.
 */
final class AppUpdater {

    private static final String ACTION = "com.askly.android.INSTALL_RESULT";
    private static final long RECHECK_MS = 30L * 60L * 1000L;

    private static final class Release {
        int code; String tag; String notes; String url; long size;
    }

    private final Activity act;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newSingleThreadExecutor();

    private boolean checking = false, downloading = false, awaitingPermission = false;
    private long lastCheck = 0;
    private Release pending;
    private AlertDialog dialog;
    private ProgressBar bar;
    private TextView status;
    private BroadcastReceiver receiver;

    AppUpdater(Activity act) { this.act = act; }

    private boolean enabled() {
        return AppConfig.GITHUB_REPO != null && AppConfig.GITHUB_REPO.contains("/")
                && !AppConfig.GITHUB_REPO.startsWith("OWNER/");
    }

    // ------------------------------------------------------------------ check

    void check(boolean force) {
        if (!enabled() || checking || downloading) return;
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
                        if (rel != null && rel.code > installedCode() && !act.isFinishing()) {
                            pending = rel;
                            showOffer(rel);
                        }
                    }
                });
            }
        });
    }

    /** Back from the "allow installs" settings screen, or just returning to the app. */
    void onResume() {
        if (awaitingPermission && pending != null && canInstall()) {
            awaitingPermission = false;
            startDownload(pending);
            return;
        }
        check(false);
    }

    @SuppressWarnings("deprecation")
    private int installedCode() {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return Integer.MAX_VALUE;   // can't tell: never offer
        }
    }

    private Release fetchLatest() throws Exception {
        URL url = new URL("https://api.github.com/repos/" + AppConfig.GITHUB_REPO + "/releases/latest");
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
            Matcher m = Pattern.compile("(\\d+)\\s*$").matcher(r.tag);
            if (!m.find()) return null;
            r.code = Integer.parseInt(m.group(1));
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

    private void showOffer(final Release r) {
        dismiss();
        String msg = "A new version of Askly is available (update " + r.code + ").";
        if (!r.notes.isEmpty()) msg += "\n\n" + (r.notes.length() > 500 ? r.notes.substring(0, 500) + "…" : r.notes);
        dialog = new AlertDialog.Builder(act)
                .setTitle("Update available")
                .setMessage(msg)
                .setPositiveButton("Download", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) { onDownloadTapped(r); }
                })
                .setNegativeButton("Later", null)
                .show();
    }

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
        int pad = Math.round(24 * act.getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(act);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);
        status = new TextView(act);
        status.setText("Keep the app open while the update downloads.");
        status.setGravity(Gravity.START);
        box.addView(status);
        bar = new ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = pad / 2;
        box.addView(bar, lp);
        dialog = new AlertDialog.Builder(act)
                .setTitle("Downloading update")
                .setView(box)
                .setCancelable(false)
                .show();
        act.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void showError(String msg, final Release retry) {
        act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
                        public void run() { if (status != null) status.setText("Installing… confirm the Android prompt."); }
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
        if (bar != null) bar.setProgress(pct);
        if (status != null) {
            status.setText("Keep the app open while the update downloads.\n"
                    + (done / 1048576) + " / " + (total / 1048576) + " MB");
        }
    }

    @SuppressWarnings("deprecation")
    private void registerReceiver() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            public void onReceive(Context ctx, Intent i) {
                int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (confirm != null) {
                        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        try { act.startActivity(confirm); } catch (Exception ignored) { }
                    }
                } else if (st == PackageInstaller.STATUS_SUCCESS) {
                    downloading = false;   // the system restarts the app
                } else {
                    downloading = false;
                    String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    unregisterReceiver();
                    // Cancelled by the user on the Android prompt: just close quietly.
                    if (st == PackageInstaller.STATUS_FAILURE_ABORTED) {
                        act.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
