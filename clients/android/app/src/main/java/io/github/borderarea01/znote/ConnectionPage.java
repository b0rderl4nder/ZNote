package io.github.borderarea01.znote;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;

/** Native connection form. Routing, authorization and persistence stay in MainActivity. */
final class ConnectionPage extends ScrollView {
    final EditText address;
    private final Button connect, invite;
    private Button remote;
    private final String savedAddress;
    private final Button changeAddress;
    private final TextView addressTitle, savedSummary;
    private boolean editing;
    private Button previous;
    private final TextView feedback;
    private final LinearLayout content;
    private final int ink=NativeUi.TEXT, muted=NativeUi.MUTED, surface=NativeUi.SURFACE, bg=NativeUi.BG;
    private final boolean light=!NativeAppearance.dark;
    private final int accent=light?0xff245a99:0xffb2cbf2;
    private final int border=blend(surface,ink,light?.16f:.18f);
    private final int field=blend(bg,surface,.38f);
    private String notice="";
    private boolean failure;

    ConnectionPage(Context c,String saved,String last,String initialMessage,Runnable submit,Runnable importInvite,
                   Runnable configureBrowse,Runnable appearance,Runnable updates,Runnable help,Runnable openRemote) {
        super(c);
        savedAddress=saved;
        setFillViewport(true);
        setVerticalScrollBarEnabled(false);
        setClipToPadding(false);
        FrameLayout frame=new FrameLayout(c);
        addView(frame,new ScrollView.LayoutParams(-1,-2));
        content=new LinearLayout(c){
            @Override protected void onMeasure(int width,int height){
                int w=Math.min(dp(508),View.MeasureSpec.getSize(width));
                super.onMeasure(View.MeasureSpec.makeMeasureSpec(w,View.MeasureSpec.EXACTLY),height);
            }
        };
        content.setOrientation(LinearLayout.VERTICAL);
        content.setFocusableInTouchMode(true);
        content.setPadding(dp(20),dp(12),dp(20),dp(20));
        frame.addView(content,new FrameLayout.LayoutParams(-1,-2,Gravity.TOP|Gravity.CENTER_HORIZONTAL));

        LinearLayout top=row();
        ImageView logo=new ImageView(c);
        logo.setImageResource(NativeAppearance.glitch?R.drawable.ic_glitch:R.drawable.ic_launcher);
        logo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        top.addView(logo,new LinearLayout.LayoutParams(dp(32),dp(32)));
        TextView brand=label("ZNote",20,ink,true);
        brand.setPadding(dp(9),0,0,0);
        top.addView(brand,new LinearLayout.LayoutParams(0,-2,1));
        Button info=NativeUi.button(c,"",help);
        NativeUi.quiet(info);
        info.setContentDescription("连接说明");
        info.setTooltipText("连接说明");
        info.setPadding(dp(14),0,dp(14),0);
        info.setCompoundDrawablesRelativeWithIntrinsicBounds(CaptureVisuals.icon(c,"help",muted,20),null,null,null);
        top.addView(info,new LinearLayout.LayoutParams(dp(48),dp(48)));
        content.addView(top,full());

        LinearLayout hero=row();
        LinearLayout intro=column(0);
        TextView title=label("连接到你的知识库",26,ink,true);
        title.setAccessibilityHeading(true);
        intro.addView(title);
        TextView summary=label(saved.isEmpty()
                ?openRemote==null?"在手机上浏览和采集，内容存入电脑或 NAS。":"手机已配置远程采集。要浏览图库，请填写知识库的服务器地址。"
                :"打开上次使用的知识库，继续浏览与采集。",14,muted,false);
        summary.setLineSpacing(dp(2),1);
        add(intro,summary,7);
        hero.addView(intro,new LinearLayout.LayoutParams(0,-2,1));
        if(c.getResources().getConfiguration().screenWidthDp>=350 && c.getResources().getConfiguration().fontScale<=1.2f){
            ImageView artwork=new ImageView(c);
            artwork.setImageResource(R.drawable.connection_library);
            artwork.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(76),dp(65));
            size.setMarginStart(dp(8));
            hero.addView(artwork,size);
        }
        add(content,hero,18);

        LinearLayout card=column(16);
        card.setBackground(box(surface,18,border));
        add(content,card,19);
        LinearLayout caption=row();
        addressTitle=label("服务器地址",14,ink,true);
        caption.addView(addressTitle,new LinearLayout.LayoutParams(0,-2,1));
        changeAddress=NativeUi.button(c,"修改地址",this::toggleAddress);
        NativeUi.quiet(changeAddress);
        changeAddress.setTextColor(accent);
        changeAddress.setTextSize(13);
        changeAddress.setPadding(dp(10),0,dp(2),0);
        caption.addView(changeAddress,new LinearLayout.LayoutParams(-2,-2));
        card.addView(caption,full());

        savedSummary=label(saved,19,ink,true);
        savedSummary.setTextDirection(View.TEXT_DIRECTION_LTR);
        savedSummary.setTextIsSelectable(true);
        card.addView(savedSummary,full());
        address=new EditText(c);
        address.setId(View.generateViewId());
        addressTitle.setLabelFor(address.getId());
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        address.setTextDirection(View.TEXT_DIRECTION_LTR);
        address.setTextSize(16);
        address.setTextColor(ink);
        address.setHintTextColor(muted);
        address.setPadding(dp(13),dp(9),dp(13),dp(9));
        address.setMinHeight(dp(50));
        address.setBackgroundTintList(null);
        StateListDrawable states=new StateListDrawable();
        states.addState(new int[]{android.R.attr.state_focused},box(field,10,accent));
        states.addState(new int[]{},box(field,10,border));
        address.setBackground(states);
        address.setHint("http://192.168.1.10:3741");
        address.setText(saved);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        add(card,address,9);
        addressMode(saved.isEmpty());

        feedback=label("",13,muted,false);
        feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        feedback.setCompoundDrawablePadding(dp(6));
        add(card,feedback,8);
        status(initialMessage,false);
        connect=NativeUi.button(c,"连接并打开",submit);
        NativeUi.primary(connect);
        connect.setMinHeight(dp(49));
        connect.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        add(card,connect,12);
        address.setOnEditorActionListener((v,id,e)->{
            if(id!=EditorInfo.IME_ACTION_GO && !(e!=null&&e.getKeyCode()==KeyEvent.KEYCODE_ENTER&&e.getAction()==KeyEvent.ACTION_DOWN))return false;
            if(connect.isEnabled())connect.performClick();
            return true;
        });
        if(!last.isEmpty()&&!last.equals(saved)){
            previous=NativeUi.button(c,"使用上次连接",()->{restoreAddress(last,last.length(),true);connect.performClick();});
            NativeUi.quiet(previous);
            add(card,previous,3);
        }

        rule(card,14);
        if(openRemote!=null){
            remote=listButton("打开远程采集","route",openRemote);
            card.addView(remote,full());
            rule(card,0);
        }
        invite=listButton("导入连接邀请","paste",importInvite);
        card.addView(invite,full());
        // The row already supplies its own touch padding.
        card.setPadding(dp(16),dp(16),dp(16),dp(3));

        TextView settings=label("设置",13,muted,true);
        settings.setAccessibilityHeading(true);
        settings.setPadding(dp(2),0,0,0);
        add(content,settings,22);
        LinearLayout options=column(0);
        options.setBackground(box(surface,15,border));
        options.setPadding(dp(12),dp(2),dp(12),dp(2));
        add(content,options,8);
        if(configureBrowse!=null){
            options.addView(listButton("设置外出浏览地址","route",configureBrowse),full());
            rule(options,0);
        }
        options.addView(listButton("界面与图标","appearance",appearance),full());
        rule(options,0);
        options.addView(listButton("检查更新","update",updates),full());
        content.requestFocus();
    }

    void busy(boolean active){
        connect.setEnabled(!active);
        connect.setAlpha(active?.72f:1f);
        connect.setText(active?"正在连接…":"连接并打开");
        address.setEnabled(!active);
        changeAddress.setEnabled(!active);
        invite.setEnabled(!active);
        if(remote!=null)remote.setEnabled(!active);
        if(previous!=null)previous.setEnabled(!active);
        if(active)status("",false);
    }
    void status(String message,boolean error){
        notice=message==null?"":message;
        failure=error;
        feedback.setText(notice);
        int tint=error?(light?0xff983c30:0xffffafa4):muted;
        feedback.setTextColor(tint);
        feedback.setCompoundDrawablesRelativeWithIntrinsicBounds(error?CaptureVisuals.icon(getContext(),"alert",tint,16):null,null,null,null);
        feedback.setVisibility(notice.isEmpty()?GONE:VISIBLE);
    }
    String notice(){return notice;}
    boolean failed(){return failure;}
    boolean isEditingAddress(){return editing;}
    void invalidAddress(String reason){
        addressMode(true);
        status(reason,true);
        address.requestFocus();
    }
    void restoreAddress(String value,int caret,boolean wasEditing){
        address.setText(value);
        address.setSelection(Math.max(0,Math.min(address.length(),caret)));
        addressMode(wasEditing);
    }
    private void addressMode(boolean edit){
        editing=edit||savedAddress.isEmpty();
        address.setVisibility(editing?VISIBLE:GONE);
        savedSummary.setVisibility(editing?GONE:VISIBLE);
        addressTitle.setText(editing?"服务器地址":"上次使用");
        addressTitle.setLabelFor(editing?address.getId():View.NO_ID);
        addressTitle.setTextColor(editing?ink:muted);
        changeAddress.setVisibility(savedAddress.isEmpty()?GONE:VISIBLE);
        changeAddress.setText(editing?"取消修改":"修改地址");
    }
    private void toggleAddress(){
        InputMethodManager keyboard=getContext().getSystemService(InputMethodManager.class);
        status("",false);
        if(editing){
            address.setText(savedAddress);
            keyboard.hideSoftInputFromWindow(address.getWindowToken(),0);
            addressMode(false);
            changeAddress.requestFocus();
        }else{
            addressMode(true);
            address.requestFocus();
            address.setSelection(address.length());
            keyboard.showSoftInput(address,InputMethodManager.SHOW_IMPLICIT);
        }
    }
    private Button listButton(String text,String icon,Runnable action){
        Context c=getContext();
        Button b=NativeUi.button(c,text,action);
        NativeUi.quiet(b);
        b.setTextColor(ink);
        b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        b.setTextSize(14);
        b.setMinHeight(dp(49));
        b.setPadding(dp(3),dp(6),dp(3),dp(6));
        b.setCompoundDrawablePadding(dp(10));
        int res=icon.equals("route")?R.drawable.connection_route:icon.equals("appearance")?R.drawable.connection_appearance:icon.equals("update")?R.drawable.connection_update:0;
        Drawable leading=res==0?CaptureVisuals.icon(c,icon,accent,19):c.getDrawable(res).mutate();
        if(res!=0)leading.setTint(accent);
        Drawable arrow=c.getDrawable(R.drawable.connection_chevron).mutate();
        arrow.setTint(muted);
        b.setCompoundDrawablesRelativeWithIntrinsicBounds(leading,null,arrow,null);
        return b;
    }
    private void rule(LinearLayout into,int top){
        View line=new View(getContext());
        line.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        line.setBackgroundColor(border);
        LinearLayout.LayoutParams params=new LinearLayout.LayoutParams(-1,1);
        params.topMargin=dp(top);
        into.addView(line,params);
    }
    private int dp(int n){return NativeUi.dp(getContext(),n);}
    private static int blend(int a,int b,float f){return android.graphics.Color.rgb(
            Math.round(android.graphics.Color.red(a)*(1-f)+android.graphics.Color.red(b)*f),
            Math.round(android.graphics.Color.green(a)*(1-f)+android.graphics.Color.green(b)*f),
            Math.round(android.graphics.Color.blue(a)*(1-f)+android.graphics.Color.blue(b)*f));}
    private GradientDrawable box(int color,int radius,int stroke){
        GradientDrawable shape=NativeUi.shape(getContext(),color,radius);
        shape.setStroke(dp(1),stroke);
        return shape;
    }
    private TextView label(String value,int size,int color,boolean bold){
        TextView v=NativeUi.label(getContext(),value,size);
        v.setTextColor(color);v.setIncludeFontPadding(false);
        if(bold)v.setTypeface(Typeface.create("sans-serif",Typeface.BOLD));
        return v;
    }
    private LinearLayout column(int padding){LinearLayout group=new LinearLayout(getContext());group.setOrientation(LinearLayout.VERTICAL);int p=dp(padding);group.setPadding(p,p,p,p);return group;}
    private LinearLayout row(){LinearLayout group=new LinearLayout(getContext());group.setGravity(Gravity.CENTER_VERTICAL);return group;}
    private LinearLayout.LayoutParams full(){return new LinearLayout.LayoutParams(-1,-2);}
    private void add(LinearLayout parent,View child,int top){LinearLayout.LayoutParams p=full();p.topMargin=dp(top);parent.addView(child,p);}
}
