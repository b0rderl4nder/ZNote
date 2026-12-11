package io.github.borderarea01.znote;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;

/** Read only share text or URLs. Never resolve a content URI while waiting for a copy. */
final class ShareClipboard {
    private ShareClipboard() {}

    private static boolean eligible(ClipDescription d, long copiedAfter) {
        return d != null && d.getTimestamp() >= copiedAfter &&
            (d.getExtras() == null || !d.getExtras().getBoolean("android.content.extra.IS_SENSITIVE", false));
    }

    static String read(ClipboardManager manager, String owner, long copiedAfter) {
        try {
            if (!eligible(manager.getPrimaryClipDescription(), copiedAfter)) return "";
            ClipData clip = manager.getPrimaryClip();
            // The clipboard can change between the two binder calls.
            if (clip == null || !eligible(clip.getDescription(), copiedAfter)) return "";
            for (int i = 0; i < Math.min(clip.getItemCount(), 8); i++) {
                ClipData.Item item = clip.getItemAt(i);
                if (item.getText() != null) {
                    String text = item.getText().toString();
                    if (CaptureAssistService.acceptsLink(owner, CaptureAssistService.link(text))) return text;
                }
                if (item.getUri() != null) {
                    String uri = item.getUri().toString();
                    if (CaptureAssistService.acceptsLink(owner, CaptureAssistService.link(uri))) return uri;
                }
            }
        } catch (RuntimeException ignored) {
            // Some devices temporarily deny access during a window focus change.
        }
        return "";
    }
}
