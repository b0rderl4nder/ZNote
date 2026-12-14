package io.github.borderarea01.znote;

import java.io.IOException;
import org.json.JSONException;
import org.json.JSONObject;

/** Options belong to a single submission, including any retries of that submission. */
final class CaptureOptions {
    static final int MAX_REMARK = 2000;
    static final CaptureOptions NONE = new CaptureOptions(false, "");
    static final String UPDATE_REQUIRED = "请更新采集服务后重试，收藏和备注已保留";
    final boolean favorite;
    final String remark;

    CaptureOptions(boolean favorite, String remark) {
        this.favorite = favorite;
        this.remark = remark.trim();
    }

    static CaptureOptions fromRow(JSONObject row) {
        return new CaptureOptions(row.optBoolean("favorite"), row.optString("remark", ""));
    }

    JSONObject applyTo(JSONObject object) throws JSONException {
        if (favorite) object.put("favorite", true);
        if (!remark.isEmpty()) object.put("remark", remark);
        return object;
    }

    // Older servers ignore unknown fields. Never submit an annotated capture
    // to a legacy route, even when the previous request failed.
    String endpoint(String base) {
        return favorite || !remark.isEmpty() ? base + "/annotated" : base;
    }

    static void checkSupport(String path, int code) throws IOException {
        if ((code == 404 || code == 405) && path.endsWith("/annotated")) {
            throw new IOException(UPDATE_REQUIRED);
        }
    }
}
