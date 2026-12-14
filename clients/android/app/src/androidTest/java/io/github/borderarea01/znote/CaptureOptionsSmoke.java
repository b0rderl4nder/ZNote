package io.github.borderarea01.znote;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import org.json.JSONObject;

/** Disposable emulator, external clipboard fixture and a loopback submission server. */
final class CaptureOptionsSmoke {
    private static final String ORIGIN = "http://10.0.2.2:3751";
    private static final String COPIED = "分享作品 https://b23.tv/fixture-work，复制本条信息打开 App";
    private static final String REMARK = "回看第 2 段\n光线与构图 🎞";
    private static final String SAVE = "保存到知识库";
    private final BackgroundSubmitSmoke screen;

    CaptureOptionsSmoke(Instrumentation instrumentation) {
        screen = new BackgroundSubmitSmoke(instrumentation);
    }

    private void prepare() throws Exception {
        screen.check(Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk"), "Emulator only");
        screen.c.getSharedPreferences("MainActivity", 0).edit().putString("origin", ORIGIN).commit();
        screen.c.getSharedPreferences("CaptureAuthorization", 0).edit()
                .putString(Uri.encode(ORIGIN), "zn_" + "d".repeat(64)).commit();
        screen.c.getSharedPreferences("CaptureSharing", 0).edit().putString("share_collection", "models").commit();
        screen.c.getSharedPreferences("CaptureAssist", 0).edit()
                .putBoolean("copy_link_prompt", true).putBoolean("capture_bubble", true).commit();
        screen.control("legacy");
        screen.shell("settings put secure show_ime_with_hard_keyboard 1");
        screen.shell("settings put secure enabled_accessibility_services io.github.borderarea01.znote/.CaptureAssistService");
        screen.shell("settings put secure accessibility_enabled 1");
        screen.node("ZNote 贴边页签，点击展开，拖动换位置", 12000).recycle();
    }

    private void checkFavorite(boolean checked) throws Exception {
        AccessibilityNodeInfo favorite = screen.node("加入收藏", 3000);
        try {
            screen.check(favorite.isCheckable() && favorite.isChecked() == checked,
                    "Unexpected favorite state, expected " + checked);
        } finally {
            favorite.recycle();
        }
    }

    private void addRemark(String text) throws Exception {
        screen.tap("添加备注");
        Thread.sleep(500);
        screen.tap("采集备注");
        AccessibilityNodeInfo field = screen.node("采集备注", 3000);
        try {
            Bundle value = new Bundle();
            value.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            screen.check(field.isEditable() && field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, value),
                    "Unable to enter remark");
        } finally {
            field.recycle();
        }
        Thread.sleep(550);
    }

    private void checkKeyboard() throws Exception {
        long deadline = SystemClock.uptimeMillis() + 5000;
        while (SystemClock.uptimeMillis() < deadline) {
            for (AccessibilityWindowInfo window : screen.ui.getWindows()) {
                if (window.getType() != AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
                Rect keyboard = new Rect();
                window.getBoundsInScreen(keyboard);
                if (keyboard.isEmpty()) continue;
                for (String value : new String[]{"采集备注", SAVE}) {
                    AccessibilityNodeInfo field = screen.node(value, 1500);
                    Rect bounds = new Rect();
                    field.getBoundsInScreen(bounds);
                    field.recycle();
                    screen.check(!bounds.isEmpty() && bounds.bottom <= keyboard.top,
                            value + " covered by keyboard: " + bounds + " vs " + keyboard);
                }
                return;
            }
            Thread.sleep(80);
        }
        throw new AssertionError("Soft keyboard not visible");
    }

    private void copyAndRetry() throws Exception {
        String started = screen.shell("am start -W -n tv.danmaku.bili/io.github.borderarea01.capturefixture.PageActivity"
                + " --ez menuOpen true --ez copyOnly true");
        screen.check(started.contains("Status: ok"), "External fixture failed: " + started);
        screen.node("分享至", 6000).recycle();
        Thread.sleep(300);
        screen.tap("复制\n链接");
        screen.node(COPIED, 12000).recycle();
        screen.node("建模学习", 12000).recycle();
        checkFavorite(false);
        screen.shot("options-form");
        screen.tap("加入收藏");
        checkFavorite(true);
        addRemark("  " + REMARK + "  ");
        checkKeyboard();
        screen.shot("options-keyboard");
        screen.check(screen.control("").getJSONArray("requests").length() == 0, "Saved before confirmation");
        screen.tap(SAVE);
        screen.node("分享，按钮", 2500).recycle();
        JSONObject first = screen.waitRequests(1).getJSONArray("requests").getJSONObject(0);
        screen.check("/api/captures/annotated".equals(first.getString("fixture_path")), "Wrong endpoint");
        screen.check(COPIED.equals(first.getString("text")) && "models".equals(first.getString("collection_id"))
                && "group".equals(first.getString("image_mode")), "Changed share or target");
        screen.check(first.getBoolean("favorite") && REMARK.equals(first.getString("remark")), "Lost capture options");

        // An older server returns 404. Never silently resend to an endpoint that ignores the metadata.
        screen.pending();
        screen.node("提交未完成", 10000).recycle();
        screen.shot("options-retained");
        JSONObject retained = screen.control("online");
        screen.check(retained.getInt("jobs") == 0 && retained.getJSONArray("requests").length() == 1,
                "Unexpected unannotated fallback");
        screen.tap("重试提交");
        JSONObject retry = screen.waitRequests(2).getJSONArray("requests").getJSONObject(1);
        for (String key : new String[]{"text", "collection_id", "image_mode", "request_id", "favorite", "remark", "fixture_path"}) {
            screen.check(first.get(key).equals(retry.get(key)), "Retry changed " + key);
        }
        screen.node("暂无待提交任务", 10000).recycle();
        screen.tap("返回");
        screen.report("Copy, keyboard, annotated endpoint and stable retry passed");
    }

    private void checkNextCapture() throws Exception {
        String link = "https://example.test/next-work";
        screen.open(link);
        checkFavorite(false);
        screen.node("添加备注", 1500).recycle();
        screen.absent("采集备注");
        screen.tap(SAVE);
        JSONObject next = screen.waitRequests(3).getJSONArray("requests").getJSONObject(2);
        screen.check("/api/captures".equals(next.getString("fixture_path")) && link.equals(next.getString("text")),
                "Unannotated capture must still work with older servers");
        screen.check(!next.has("favorite") && !next.has("remark"), "New capture inherited previous options");
    }

    private void checkShareSheet() throws Exception {
        String link = "https://example.test/share-sheet";
        screen.c.startActivity(new Intent(screen.c, ShareActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link));
        screen.node(link, 5000).recycle();
        checkFavorite(false);
        addRemark("只记备注");
        screen.shot("options-share");
        screen.tap(SAVE);
        JSONObject jobs = screen.waitRequests(4);
        JSONObject last = jobs.getJSONArray("requests").getJSONObject(3);
        screen.check("/api/captures/annotated".equals(last.getString("fixture_path"))
                && "只记备注".equals(last.getString("remark")) && !last.has("favorite") && link.equals(last.getString("text")),
                "Share sheet must send the remark independently");
        screen.check(jobs.getInt("jobs") == 3, "Unexpected duplicate work");
    }

    void run() {
        Bundle report = new Bundle();
        try {
            prepare();
            copyAndRetry();
            checkNextCapture();
            checkShareSheet();
            report.putString("stream", "\nZNOTE_CAPTURE_OPTIONS_PASS\n");
            screen.test.finish(Activity.RESULT_OK, report);
        } catch (Throwable e) {
            try { screen.shot("options-failure"); } catch (Exception ignored) {}
            report.putString("stream", "\nZNOTE_CAPTURE_OPTIONS_FAIL: " + android.util.Log.getStackTraceString(e) + "\n");
            screen.test.finish(Activity.RESULT_CANCELED, report);
        }
    }
}
