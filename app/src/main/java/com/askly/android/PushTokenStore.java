package com.askly.android;

import android.content.Context;
import android.content.SharedPreferences;

/** Keeps the Firebase device token so the web app can read it (see LocalServer). */
final class PushTokenStore {
    private PushTokenStore() {}

    private static Context app;

    static void init(Context c) {
        if (app == null) app = c.getApplicationContext();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences("askly", Context.MODE_PRIVATE);
    }

    static void save(Context c, String token) {
        if (token == null || token.isEmpty()) return;
        prefs(c).edit().putString("fcmToken", token).apply();
    }

    /** False on phones without Google Play Services (e.g. Huawei): FCM push cannot work there. */
    static boolean supported() {
        if (app == null) return true;
        try {
            app.getPackageManager().getPackageInfo("com.google.android.gms", 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static volatile String lastError;
    static void setError(String e) { lastError = e; }
    static String error() { return lastError; }

    /** Latest token, or null if Firebase hasn't produced one yet. */
    static String get() {
        return app == null ? null : prefs(app).getString("fcmToken", null);
    }
}
