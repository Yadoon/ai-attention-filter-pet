package io.atpet.probe;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

public final class FeedObserver extends AccessibilityService {
    private static final String TARGET = "tv.danmaku.bili";
    private static final int MAX_NODES = 400;
    private static final int MAX_LABELS = 32;
    private static final long PREVIEW_MS = 60_000;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable scan = this::scanCurrentWindow;
    private final Runnable expire = FeedObserver::clear;
    private static Preview preview;
    static boolean connected;

    record Label(String text, Rect bounds) {}
    record Preview(long time, int visited, List<Label> labels) {}

    static Preview lastPreview() {
        return preview != null && SystemClock.elapsedRealtime() - preview.time() < PREVIEW_MS
                ? preview : null;
    }

    static void clear() { preview = null; }

    @Override protected void onServiceConnected() {
        connected = true;
        clear();
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        handler.removeCallbacks(scan);
        if (TARGET.contentEquals(String.valueOf(event.getPackageName())) && enabled()) {
            handler.postDelayed(scan, 350);
        }
    }

    private boolean enabled() {
        return getSharedPreferences(MainActivity.PREFS, MODE_PRIVATE)
                .getBoolean(MainActivity.ENABLED, false);
    }

    private static boolean onScreen(AccessibilityNodeInfo node, Rect window, Rect bounds) {
        if (!node.isVisibleToUser()) return false;
        node.getBoundsInScreen(bounds);
        return !bounds.isEmpty() && bounds.intersect(window);
    }

    private static String textOf(AccessibilityNodeInfo node) {
        CharSequence text = node.getText();
        return text == null ? "" : text.toString().trim();
    }

    private void scanCurrentWindow() {
        if (!enabled()) return;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        var queue = new ArrayDeque<AccessibilityNodeInfo>();
        queue.add(root);
        var labels = new ArrayList<Label>();
        boolean selectedFeed = false;
        boolean live = false;
        boolean popular = false;
        int enqueued = 1;
        int visited = 0;
        var window = new Rect();
        try {
            if (!TARGET.contentEquals(String.valueOf(root.getPackageName()))) return;
            root.getBoundsInScreen(window);
            if (window.isEmpty()) { clear(); return; }
            while (!queue.isEmpty()) {
                AccessibilityNodeInfo node = queue.removeFirst();
                try {
                    visited++;
                    if (!TARGET.contentEquals(String.valueOf(node.getPackageName()))) continue;
                    var bounds = new Rect();
                    if (!onScreen(node, window, bounds)) continue;
                    String label = textOf(node);
                    boolean isTab = label.equals("推荐") || label.equals("直播") || label.equals("热门");
                    if (label.equals("推荐")) selectedFeed |= node.isSelected();
                    if (label.equals("直播")) live = true;
                    if (label.equals("热门")) popular = true;
                    int children = node.getChildCount();
                    if (children > MAX_NODES - enqueued) { clear(); return; }
                    for (int i = 0; i < children; i++) {
                        AccessibilityNodeInfo child = node.getChild(i);
                        if (child != null) { queue.addLast(child); enqueued++; }
                    }
                    // Never inspect editable/private input and never use arbitrary descriptions as video IDs.
                    if (!isTab && children == 0 && !node.isEditable() && !node.isPassword()
                            && !label.isEmpty() && labels.size() < MAX_LABELS) {
                        int end = label.offsetByCodePoints(0, Math.min(120, label.codePointCount(0, label.length())));
                        labels.add(new Label(label.substring(0, end), bounds));
                    }
                } finally { node.recycle(); }
            }
            if (!selectedFeed || !live || !popular || !enabled()) { clear(); return; }
            preview = new Preview(SystemClock.elapsedRealtime(), visited, java.util.Collections.unmodifiableList(new ArrayList<>(labels)));
            handler.removeCallbacks(expire);
            handler.postDelayed(expire, PREVIEW_MS);
        } finally {
            while (!queue.isEmpty()) queue.removeFirst().recycle();
        }
    }

    @Override public void onInterrupt() {
        handler.removeCallbacksAndMessages(null);
        clear();
    }

    @Override public void onDestroy() {
        connected = false;
        onInterrupt();
        super.onDestroy();
    }
}
