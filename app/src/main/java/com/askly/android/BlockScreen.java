package com.askly.android;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Full-screen, native (no web view) page with the Askly icon, a title, a message and buttons.
 * Used for "Askly is out of date" and for "your WebView needs an update".
 */
final class BlockScreen extends ScrollView {

    private final LinearLayout column;
    private final Activity act;
    private final TextView titleView;
    private final TextView bodyView;
    private final String idleTitle, idleBody;
    private final android.widget.ProgressBar busyBar;
    private final java.util.List<View> buttons = new java.util.ArrayList<>();

    BlockScreen(Activity act, String title, String body) {
        super(act);
        this.act = act;
        this.idleTitle = title;
        this.idleBody = body;
        setBackgroundColor(Color.BLACK);
        setFillViewport(true);
        setClickable(true);

        column = new LinearLayout(act);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER);
        int pad = dp(28);
        column.setPadding(pad, pad, pad, pad);
        addView(column, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        ImageView icon = new ImageView(act);
        try { icon.setImageDrawable(act.getPackageManager().getApplicationIcon(act.getPackageName())); }
        catch (Exception ignored) { }
        column.addView(icon, new LinearLayout.LayoutParams(dp(96), dp(96)));

        TextView t = new TextView(act);
        t.setText(title);
        t.setTextColor(Color.WHITE);
        t.setTextSize(22);
        t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        t.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tl.topMargin = dp(24);
        column.addView(t, tl);
        titleView = t;

        TextView b = new TextView(act);
        b.setText(body);
        b.setTextColor(0xCCFFFFFF);
        b.setTextSize(15);
        b.setGravity(Gravity.CENTER);
        b.setLineSpacing(0, 1.15f);
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bl.topMargin = dp(12);
        column.addView(b, bl);
        bodyView = b;

        busyBar = new android.widget.ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal);
        busyBar.setVisibility(View.GONE);
        LinearLayout.LayoutParams pbl = new LinearLayout.LayoutParams(dp(220), ViewGroup.LayoutParams.WRAP_CONTENT);
        pbl.topMargin = dp(24);
        column.addView(busyBar, pbl);
    }

    /** Busy mode (download / install): new text, a progress bar (pct < 0 = spinning), buttons hidden. */
    void setBusy(String title, String body, int pct) {
        titleView.setText(title);
        bodyView.setText(body);
        busyBar.setVisibility(View.VISIBLE);
        busyBar.setIndeterminate(pct < 0);
        if (pct >= 0) { busyBar.setMax(100); busyBar.setProgress(pct); }
        for (View v : buttons) v.setVisibility(View.GONE);
    }

    /** Back to the normal screen with its buttons. */
    void setIdle() {
        titleView.setText(idleTitle);
        bodyView.setText(idleBody);
        busyBar.setVisibility(View.GONE);
        for (View v : buttons) v.setVisibility(View.VISIBLE);
    }

    /** Safe-area padding (dp) so nothing sits under the status or navigation bar. */
    void setInsetsDp(int topDp, int bottomDp) {
        int pad = dp(28);
        column.setPadding(pad, pad + dp(topDp), pad, pad + dp(bottomDp));
    }

    BlockScreen addButton(String label, boolean primary, final Runnable onTap) {
        Button btn = new Button(act);
        btn.setAllCaps(false);
        btn.setText(label);
        btn.setTextSize(16);
        btn.setTextColor(primary ? Color.BLACK : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(26));
        bg.setColor(primary ? Color.WHITE : 0x33FFFFFF);
        btn.setBackground(bg);
        btn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) { onTap.run(); }
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(primary ? 28 : 12);
        column.addView(btn, lp);
        buttons.add(btn);
        return this;
    }

    BlockScreen addNote(String text) {
        TextView n = new TextView(act);
        n.setText(text);
        n.setTextColor(0x99FFFFFF);
        n.setTextSize(13);
        n.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(20);
        column.addView(n, lp);
        return this;
    }

    private int dp(int v) {
        return Math.round(v * act.getResources().getDisplayMetrics().density);
    }
}
