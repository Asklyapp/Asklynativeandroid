package com.askly.android;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.LruCache;
import android.util.Size;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.widget.AbsListView;
import android.widget.BaseAdapter;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Askly's own photo chooser (replaces the phone's picker for <input type="file" accept="image/*">).
 * Full screen grid of the phone's photos, tap to select, "Done" hands the pictures to the web view.
 */
final class NativePhotoPicker extends FrameLayout {

    interface Listener {
        void onDone(Uri[] uris);
        void onCancel();
    }

    private static final int COLUMNS = 3;
    private static final int ACCENT = 0xFF7C5CFF;

    // ---- decide whether to use it -----------------------------------------

    /** True when the page asks for pictures (and nothing else). */
    static boolean wants(WebChromeClient.FileChooserParams p) {
        if (p == null) return false;
        String[] types = p.getAcceptTypes();
        if (types == null) return false;
        boolean any = false;
        for (String t : types) {
            if (t == null) continue;
            t = t.trim().toLowerCase(Locale.ROOT);
            if (t.isEmpty()) continue;
            any = true;
            boolean media = t.startsWith("image/") || t.startsWith("video/")
                    || t.equals(".jpg") || t.equals(".jpeg") || t.equals(".png") || t.equals(".gif")
                    || t.equals(".webp") || t.equals(".heic") || t.equals(".mp4") || t.equals(".mov");
            if (!media) return false;
        }
        return any;
    }

    static boolean acceptsVideo(WebChromeClient.FileChooserParams p) {
        String[] types = p.getAcceptTypes();
        if (types == null) return false;
        for (String t : types) {
            if (t == null) continue;
            t = t.trim().toLowerCase(Locale.ROOT);
            if (t.startsWith("video/") || t.equals(".mp4") || t.equals(".mov")) return true;
        }
        return false;
    }

    // ---- permission ----------------------------------------------------------

    static String[] permissions() {
        if (Build.VERSION.SDK_INT >= 34) {
            return new String[]{Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_VIDEO,
                    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"};
        }
        if (Build.VERSION.SDK_INT >= 33) {
            return new String[]{Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO};
        }
        return new String[]{Manifest.permission.READ_EXTERNAL_STORAGE};
    }

    /** Full access, or (Android 14+) the "selected photos only" access. */
    static boolean hasAccess(Context c) {
        if (Build.VERSION.SDK_INT >= 33) {
            if (c.checkSelfPermission(Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED) return true;
            return Build.VERSION.SDK_INT >= 34 && c.checkSelfPermission(
                    "android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED;
        }
        return c.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    // ---- view -------------------------------------------------------------------

    private static final class Item {
        final Uri uri;
        final boolean video;
        Item(Uri u, boolean v) { uri = u; video = v; }
    }

    private final Listener listener;
    private final boolean multi;
    private final List<Item> items = new ArrayList<>();
    private final Set<Uri> selected = new LinkedHashSet<>();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final LruCache<Uri, Bitmap> cache = new LruCache<Uri, Bitmap>(
            Math.max(4 * 1024, (int) (Runtime.getRuntime().maxMemory() / 1024 / 8))) {
        @Override protected int sizeOf(Uri k, Bitmap b) { return b.getByteCount() / 1024; }
    };
    private final LinearLayout column;
    private final View topPad;
    private final View bottomPad;
    private final TextView doneBtn;
    private final TextView emptyView;
    private final GridView grid;
    private final Adapter adapter = new Adapter();
    private final int cell;
    private boolean closed = false;

    NativePhotoPicker(Context ctx, boolean multi, boolean includeVideo, float topDp, float bottomDp, Listener l) {
        super(ctx);
        this.listener = l;
        this.multi = multi;
        setBackgroundColor(Color.BLACK);
        setClickable(true);

        float d = ctx.getResources().getDisplayMetrics().density;
        int screenW = ctx.getResources().getDisplayMetrics().widthPixels;
        int gap = Math.round(2 * d);
        cell = (screenW - gap * (COLUMNS - 1)) / COLUMNS;

        column = new LinearLayout(ctx);
        column.setOrientation(LinearLayout.VERTICAL);
        addView(column, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        topPad = new View(ctx);
        column.addView(topPad, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                Math.round(topDp * d)));

        // top bar: Cancel | title | Done
        LinearLayout bar = new LinearLayout(ctx);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        int hp = Math.round(16 * d);
        bar.setPadding(hp, 0, hp, 0);
        column.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.round(52 * d)));

        TextView cancel = text(ctx, "Cancel", 16, Color.WHITE, false);
        cancel.setOnClickListener(v -> finish(null));
        bar.addView(cancel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView title = text(ctx, multi ? "Choose photos" : "Choose a photo", 17, Color.WHITE, true);
        title.setGravity(Gravity.CENTER);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 2f));

        doneBtn = text(ctx, "Done", 16, ACCENT, true);
        doneBtn.setGravity(Gravity.END);
        doneBtn.setVisibility(multi ? View.VISIBLE : View.INVISIBLE);
        doneBtn.setOnClickListener(v -> {
            if (!selected.isEmpty()) finish(selected.toArray(new Uri[0]));
        });
        bar.addView(doneBtn, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        refreshDone();

        FrameLayout body = new FrameLayout(ctx);
        column.addView(body, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        grid = new GridView(ctx);
        grid.setNumColumns(COLUMNS);
        grid.setHorizontalSpacing(gap);
        grid.setVerticalSpacing(gap);
        grid.setStretchMode(GridView.NO_STRETCH);
        grid.setColumnWidth(cell);
        grid.setOverScrollMode(View.OVER_SCROLL_NEVER);
        grid.setAdapter(adapter);
        body.addView(grid, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        emptyView = text(ctx, "No photos found", 15, 0xB3FFFFFF, false);
        emptyView.setGravity(Gravity.CENTER);
        emptyView.setVisibility(View.GONE);
        body.addView(emptyView, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        bottomPad = new View(ctx);
        column.addView(bottomPad, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                Math.round(bottomDp * d)));

        load(ctx.getContentResolver(), includeVideo);
    }

    /** Called with pixels by the activity when the system bars change. */
    void setInsets(int topPx, int bottomPx) {
        topPad.getLayoutParams().height = topPx;
        bottomPad.getLayoutParams().height = bottomPx;
        topPad.requestLayout();
        bottomPad.requestLayout();
    }

    private TextView text(Context c, String s, int sp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private void refreshDone() {
        doneBtn.setText(selected.isEmpty() ? "Done" : "Done (" + selected.size() + ")");
        doneBtn.setAlpha(selected.isEmpty() ? 0.4f : 1f);
    }

    private void finish(Uri[] result) {
        if (closed) return;
        closed = true;
        pool.shutdownNow();
        cache.evictAll();
        if (result == null) listener.onCancel(); else listener.onDone(result);
    }

    // ---- loading photos (newest first) ----------------------------------------------

    private void load(final ContentResolver cr, final boolean includeVideo) {
        pool.execute(() -> {
            final List<Item> found = new ArrayList<>();
            try {
                Uri files = MediaStore.Files.getContentUri("external");
                String sel = MediaStore.Files.FileColumns.MEDIA_TYPE + "=" + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE
                        + (includeVideo ? " OR " + MediaStore.Files.FileColumns.MEDIA_TYPE + "="
                        + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO : "");
                try (Cursor c = cr.query(files,
                        new String[]{MediaStore.Files.FileColumns._ID, MediaStore.Files.FileColumns.MEDIA_TYPE},
                        sel, null, MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
                    if (c != null) {
                        while (c.moveToNext()) {
                            long id = c.getLong(0);
                            boolean video = c.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;
                            Uri base = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                                    : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                            found.add(new Item(ContentUris.withAppendedId(base, id), video));
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            ui.post(() -> {
                if (closed) return;
                items.clear();
                items.addAll(found);
                adapter.notifyDataSetChanged();
                emptyView.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
            });
        });
    }

    @SuppressWarnings("deprecation")
    private Bitmap thumb(Item it) {
        ContentResolver cr = getContext().getContentResolver();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                return cr.loadThumbnail(it.uri, new Size(cell, cell), null);
            }
            long id = ContentUris.parseId(it.uri);
            return it.video
                    ? MediaStore.Video.Thumbnails.getThumbnail(cr, id, MediaStore.Video.Thumbnails.MINI_KIND, null)
                    : MediaStore.Images.Thumbnails.getThumbnail(cr, id, MediaStore.Images.Thumbnails.MINI_KIND, null);
        } catch (Exception e) {
            return null;
        }
    }

    // ---- grid ---------------------------------------------------------------------------------

    private final class Cell extends FrameLayout {
        final ImageView image;
        final TextView badge;
        final TextView tag;
        Uri bound;

        Cell(Context c) {
            super(c);
            setLayoutParams(new AbsListView.LayoutParams(cell, cell));
            setBackgroundColor(0xFF1C1C1E);
            image = new ImageView(c);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            addView(image, new LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            float d = c.getResources().getDisplayMetrics().density;
            int s = Math.round(24 * d);
            badge = new TextView(c);
            badge.setGravity(Gravity.CENTER);
            badge.setTextSize(13);
            badge.setTextColor(Color.WHITE);
            badge.setTypeface(Typeface.DEFAULT_BOLD);
            LayoutParams bp = new LayoutParams(s, s, Gravity.TOP | Gravity.END);
            bp.setMargins(0, Math.round(6 * d), Math.round(6 * d), 0);
            addView(badge, bp);
            tag = new TextView(c);
            tag.setText("▶");
            tag.setTextSize(12);
            tag.setTextColor(Color.WHITE);
            LayoutParams tp = new LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START);
            tp.setMargins(Math.round(6 * d), 0, 0, Math.round(4 * d));
            addView(tag, tp);
        }

        void paintSelection(Uri u) {
            boolean on = selected.contains(u);
            image.setAlpha(on ? 0.6f : 1f);
            android.graphics.drawable.GradientDrawable g = new android.graphics.drawable.GradientDrawable();
            g.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            if (on) {
                g.setColor(ACCENT);
                badge.setText(multi ? String.valueOf(indexOf(u) + 1) : "✓");
            } else {
                g.setColor(0x40000000);
                g.setStroke(Math.round(2 * getResources().getDisplayMetrics().density), Color.WHITE);
                badge.setText("");
            }
            badge.setBackground(g);
        }
    }

    private int indexOf(Uri u) {
        int i = 0;
        for (Uri x : selected) { if (x.equals(u)) return i; i++; }
        return -1;
    }

    private final class Adapter extends BaseAdapter {
        public int getCount() { return items.size(); }
        public Object getItem(int p) { return items.get(p); }
        public long getItemId(int p) { return p; }

        public View getView(int pos, View convert, ViewGroup parent) {
            final Cell v = convert instanceof Cell ? (Cell) convert : new Cell(parent.getContext());
            final Item it = items.get(pos);
            v.bound = it.uri;
            v.tag.setVisibility(it.video ? View.VISIBLE : View.GONE);
            v.paintSelection(it.uri);
            Bitmap hit = cache.get(it.uri);
            if (hit != null) {
                v.image.setImageBitmap(hit);
            } else {
                v.image.setImageDrawable(null);
                pool.execute(() -> {
                    if (closed) return;
                    final Bitmap b = thumb(it);
                    if (b == null) return;
                    cache.put(it.uri, b);
                    ui.post(() -> { if (it.uri.equals(v.bound)) v.image.setImageBitmap(b); });
                });
            }
            v.setOnClickListener(x -> {
                if (!multi) { finish(new Uri[]{it.uri}); return; }
                if (!selected.remove(it.uri)) selected.add(it.uri);
                refreshDone();
                adapter.notifyDataSetChanged();   // numbers on the other picks may shift
            });
            return v;
        }
    }
}
