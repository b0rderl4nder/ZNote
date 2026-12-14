package io.github.borderarea01.znote;

import android.content.Context;
import android.graphics.Rect;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;

/** The same controls are used for clipboard captures, links and shared media. */
final class CaptureOptionsForm extends LinearLayout {
    private final CheckBox favorite;
    private final Button toggle;
    private final EditText remark;
    private final int ink = CaptureVisuals.INK;
    private final int muted = CaptureVisuals.MUTED;
    private final int accent = CaptureVisuals.ACCENT;

    CaptureOptionsForm(Context context, Bundle state, Runnable editing) {
        super(context);
        setOrientation(VERTICAL);
        LinearLayout row = new LinearLayout(context);
        row.setGravity(Gravity.CENTER_VERTICAL);
        addView(row);

        favorite = new CheckBox(context);
        favorite.setButtonDrawable(null);
        favorite.setText("加入收藏");
        favorite.setContentDescription("加入收藏");
        CaptureVisuals.action(favorite, "star", false);
        favorite.setOnCheckedChangeListener((view, checked) -> updateFavorite());
        favorite.setOnClickListener(view -> editing.run());
        row.addView(favorite, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));

        toggle = NativeUi.button(context, "添加备注", () -> {
            editing.run();
            showRemark(!expanded(), true);
        });
        CaptureVisuals.action(toggle, "remark", false);
        for (Button control : new Button[]{favorite, toggle}) {
            control.setMinWidth(0);
            control.setMinimumWidth(0);
            control.setPadding(dp(10), dp(4), dp(8), dp(4));
            control.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        }
        row.addView(toggle, new LayoutParams(0, LayoutParams.WRAP_CONTENT, 1));

        remark = new EditText(context);
        remark.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        remark.setContentDescription("采集备注");
        remark.setHint("写下你的备注（可选）");
        remark.setTextSize(14);
        remark.setTextColor(ink);
        remark.setHintTextColor(muted);
        remark.setMinLines(2);
        remark.setMaxLines(3);
        remark.setGravity(Gravity.TOP | Gravity.START);
        remark.setPadding(dp(12), dp(10), dp(12), dp(10));
        remark.setBackgroundTintList(null);
        remark.setBackground(NativeUi.shape(context, CaptureVisuals.FIELD, 10));
        remark.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> {
            if (b - t != ob - ot) revealRemark();
        });
        addView(remark);

        if (state != null) {
            favorite.setChecked(state.getBoolean("favorite"));
            remark.setText(state.getString("remark", ""));
        }
        updateFavorite();
        showRemark(state != null && state.getBoolean("remarkExpanded"), false);
    }

    private int dp(int n) { return NativeUi.dp(getContext(), n); }
    private boolean expanded() { return remark.getVisibility() == VISIBLE; }

    private void updateFavorite() {
        boolean on = favorite.isChecked();
        favorite.setCompoundDrawablesWithIntrinsicBounds(CaptureVisuals.icon(getContext(),
                on ? "star-filled" : "star", on ? accent : muted, 17), null, null, null);
        favorite.setTextColor(on ? accent : ink);
    }

    private void showRemark(boolean open, boolean fromUser) {
        boolean hasText = !remark.getText().toString().trim().isEmpty();
        toggle.setText(open ? "收起备注" : hasText ? "编辑备注" : "添加备注");
        toggle.setCompoundDrawablesWithIntrinsicBounds(CaptureVisuals.icon(getContext(),
                "remark", open || hasText ? accent : muted, 17), null, null, null);
        if (fromUser && !open && remark.hasFocus()) {
            getContext().getSystemService(InputMethodManager.class)
                    .hideSoftInputFromWindow(remark.getWindowToken(), 0);
            remark.clearFocus();
        }
        remark.setVisibility(open ? VISIBLE : GONE);
        if (!open || !fromUser) return;
        remark.requestFocus();
        remark.setSelection(remark.length());
        remark.post(() -> {
            if (!remark.isAttachedToWindow() || !remark.hasFocus()) return;
            getContext().getSystemService(InputMethodManager.class)
                    .showSoftInput(remark, InputMethodManager.SHOW_IMPLICIT);
        });
    }

    // IME resizing and multiline input both change the usable scroll area.
    // Android's default focus scrolling may reveal only the cursor line.
    void revealRemark() {
        if (!remark.hasFocus()) return;
        remark.post(() -> {
            if (remark.hasFocus() && remark.isShown())
                remark.requestRectangleOnScreen(new Rect(0, 0, remark.getWidth(), remark.getHeight()), true);
        });
    }

    CaptureOptions read() {
        CaptureOptions value = new CaptureOptions(favorite.isChecked(), remark.getText().toString());
        if (value.remark.length() <= CaptureOptions.MAX_REMARK) return value;
        showRemark(true, true);
        remark.setError("备注不能超过 " + CaptureOptions.MAX_REMARK + " 个字符");
        return null;
    }

    void save(Bundle state) {
        state.putBoolean("favorite", favorite.isChecked());
        state.putString("remark", remark.getText().toString());
        state.putBoolean("remarkExpanded", expanded());
    }

    void reset() {
        favorite.setChecked(false);
        remark.setText("");
        showRemark(false, true);
        setEditable(true);
    }

    void setEditable(boolean enabled) {
        favorite.setEnabled(enabled);
        toggle.setEnabled(enabled);
        remark.setEnabled(enabled);
    }
}
