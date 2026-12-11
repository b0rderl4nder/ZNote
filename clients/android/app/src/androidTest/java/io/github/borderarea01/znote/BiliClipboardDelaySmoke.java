package io.github.borderarea01.znote;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.FileOutputStream;

/** The copy action has already opened the real :capture window. Exercise only its clipboard handoff. */
final class BiliClipboardDelaySmoke {
    private static final String FIELD = "作品链接或分享文案";
    private static final String CLOSE = "收起采集面板";
    private final Instrumentation test;
    private final Context context;
    private final UiAutomation ui;

    BiliClipboardDelaySmoke(Instrumentation test) {
        this.test = test;
        context = test.getTargetContext();
        ui = test.getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
    }

    private void putClip(String value, boolean sensitive) {
        ClipData clip = ClipData.newPlainText("fixture", value);
        if (sensitive) {
            PersistableBundle flags = new PersistableBundle();
            flags.putBoolean("android.content.extra.IS_SENSITIVE", true);
            clip.getDescription().setExtras(flags);
        }
        context.getSystemService(ClipboardManager.class).setPrimaryClip(clip);
    }

    private AccessibilityNodeInfo control(String description) throws Exception {
        long deadline = SystemClock.uptimeMillis() + 4000;
        do {
            AccessibilityNodeInfo root = ui.getRootInActiveWindow(), found = null;
            if (root != null) {
                try {
                    if (context.getPackageName().contentEquals(root.getPackageName())) {
                        for (AccessibilityNodeInfo n : root.findAccessibilityNodeInfosByText(description)) {
                            if (found == null && description.equals(String.valueOf(n.getContentDescription()))
                                    && n.isVisibleToUser()) found = n;
                            else n.recycle();
                        }
                    }
                } finally { root.recycle(); }
            }
            if (found != null) return found;
            Thread.sleep(60);
        } while (SystemClock.uptimeMillis() < deadline);
        throw new AssertionError("Floating panel control unavailable: " + description);
    }

    private String value() throws Exception {
        AccessibilityNodeInfo field = control(FIELD);
        try {
            if (!field.isEditable()) throw new AssertionError("Share link is not editable");
            return field.isShowingHintText() || field.getText() == null ? "" : field.getText().toString();
        } finally { field.recycle(); }
    }

    private void holds(String expected, long duration, String failure) throws Exception {
        long end = SystemClock.uptimeMillis() + duration;
        do {
            if (!expected.equals(value())) throw new AssertionError(failure);
            Thread.sleep(90);
        } while (SystemClock.uptimeMillis() < end);
    }

    private void openWithOldClip() throws Exception {
        putClip("https://b23.tv/previous-copy", false);
        Thread.sleep(180); // Clipboard timestamps use wall time. Open after that write.
        context.startActivity(new Intent(context, FloatingShareActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("source_package", "tv.danmaku.bili").putExtra("read_clipboard", true)
                .putExtra("copy_prompt", true).putExtra("copied_after", System.currentTimeMillis()));
        control(FIELD).recycle();
    }

    private void close() throws Exception {
        AccessibilityNodeInfo close = control(CLOSE);
        try {
            if (!close.performAction(AccessibilityNodeInfo.ACTION_CLICK)) throw new AssertionError("Panel close failed");
        } finally { close.recycle(); }
        Thread.sleep(350);
    }

    private void screenshot(String name) throws Exception {
        Bitmap image = ui.takeScreenshot();
        if (image == null) throw new AssertionError("Screenshot unavailable");
        try (FileOutputStream out = context.openFileOutput("bili-clip-" + name + ".png", 0)) {
            if (!image.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new AssertionError("Screenshot write failed");
        } finally { image.recycle(); }
    }

    void run() {
        Bundle result = new Bundle();
        boolean emulator = Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk");
        int code = Activity.RESULT_CANCELED;
        try {
            if (!emulator) throw new AssertionError("Only run against a disposable emulator");
            openWithOldClip();
            long opened = SystemClock.uptimeMillis();
            holds("", 450, "Accepted an old Bilibili clipboard entry");
            putClip("https://xhslink.cn/o/fixture", false);
            holds("", 450, "Accepted another platform's link");
            putClip("https://b23.tv/synthetic-sensitive", true);
            holds("", Math.max(500L, 5500 - (SystemClock.uptimeMillis() - opened)), "Automatically read a sensitive link");
            String late = "【延迟分享测试-哔哩哔哩】 https://b23.tv/new-copy";
            putClip(late, false);
            long deadline = SystemClock.uptimeMillis() + 3500;
            while (!late.equals(value()) && SystemClock.uptimeMillis() < deadline) Thread.sleep(75);
            holds(late, 350, "The same open panel missed the valid link delivered after five seconds");
            screenshot("late");
            close();

            openWithOldClip();
            String manual = "手动填写的作品 https://b23.tv/manual-choice";
            AccessibilityNodeInfo field = control(FIELD);
            try {
                Bundle args = new Bundle();
                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, manual);
                if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) throw new AssertionError("Manual edit failed");
            } finally { field.recycle(); }
            holds(manual, 180, "Manual edit did not reach the panel");
            putClip("https://b23.tv/arrived-after-manual-edit", false);
            holds(manual, 1300, "Delayed clipboard content overwrote the manual edit");
            screenshot("manual");
            close();
            result.putString("stream", "\nZNOTE_BILI_CLIP_DELAY_PASS\n");
            code = Activity.RESULT_OK;
        } catch (Throwable failure) {
            result.putString("stream", "\nZNOTE_BILI_CLIP_DELAY_FAIL: " + failure + "\n");
        } finally {
            if (emulator) putClip("", false);
        }
        test.finish(code, result);
    }
}
