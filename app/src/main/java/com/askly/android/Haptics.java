package com.askly.android;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Accepts the exact same pattern format as the iOS app:
 *   [{ type: "impact"|"notification"|"selection",
 *      style: "light"|"medium"|"heavy"|"soft"|"rigid" | "success"|"warning"|"error",
 *      intensity: 0.0-1.0,
 *      delay: ms (added to the previous step's time, same as iOS) }, ...]
 * and approximates each step with the phone's vibration motor.
 */
final class Haptics {

    private final Vibrator vibrator;
    private final Handler handler = new Handler(Looper.getMainLooper());

    @SuppressWarnings("deprecation")
    Haptics(Context ctx) {
        vibrator = (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }

    void play(JSONArray pattern) {
        if (pattern == null || vibrator == null || !vibrator.hasVibrator()) return;

        long currentDelay = 0;
        for (int i = 0; i < pattern.length(); i++) {
            JSONObject step = pattern.optJSONObject(i);
            if (step == null) continue;

            final String type = step.optString("type", "impact");
            final String style = step.optString("style", "medium");
            double intensity = step.optDouble("intensity", 1.0);
            if (Double.isNaN(intensity)) intensity = 1.0;
            final float power = (float) Math.max(0.0, Math.min(1.0, intensity));
            currentDelay += (long) Math.max(0.0, step.optDouble("delay", 0.0));

            handler.postDelayed(new Runnable() {
                public void run() { fire(type, style, power); }
            }, currentDelay);
        }
    }

    private void fire(String type, String style, float power) {
        try {
            if (type.equals("notification")) {
                if (style.equals("success")) {
                    wave(new long[]{0, 18, 70, 32}, new int[]{0, 110, 0, 210});
                } else if (style.equals("warning")) {
                    wave(new long[]{0, 35, 80, 35}, new int[]{0, 170, 0, 170});
                } else if (style.equals("error")) {
                    wave(new long[]{0, 25, 55, 25, 55, 45}, new int[]{0, 210, 0, 210, 0, 255});
                }
            } else if (type.equals("selection")) {
                one(8, 45);
            } else {
                if (power <= 0f) return;
                int ms, amp;
                if (style.equals("light"))      { ms = 10; amp = 70;  }
                else if (style.equals("heavy")) { ms = 30; amp = 220; }
                else if (style.equals("soft"))  { ms = 24; amp = 55;  }
                else if (style.equals("rigid")) { ms = 10; amp = 200; }
                else                            { ms = 18; amp = 130; }
                one(ms, Math.max(1, Math.round(amp * power)));
            }
        } catch (Exception ignored) {
        }
    }

    private void one(long ms, int amplitude) {
        vibrator.vibrate(VibrationEffect.createOneShot(ms, Math.min(255, amplitude)));
    }

    private void wave(long[] timings, int[] amplitudes) {
        vibrator.vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1));
    }
}
