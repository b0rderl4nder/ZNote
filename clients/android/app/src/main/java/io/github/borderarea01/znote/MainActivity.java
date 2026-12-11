package io.github.borderarea01.znote;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import java.net.URI;
import java.net.URL;
import java.net.HttpURLConnection;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    static final String BROWSE_ORIGIN = "private_browse_origin";
    private LinearLayout root;
    private WebView web;
    private String origin="";
    private ValueCallback<Uri[]> chooser;
    private String draft;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private final java.util.concurrent.ExecutorService network=Executors.newSingleThreadExecutor();
    private int attempt=0;
    private boolean backBusy=false;
    private android.window.OnBackInvokedCallback backCallback;
    private float pullStartY;
    private boolean pullArmed;
    private static final int PICK=20,SAVE=21;
    private AlertDialog connectionDialog;
    private boolean connectionBusy;
    private boolean viewingRelay;
    private ConnectionPage connectionPage;
    private final BroadcastReceiver appearanceReceiver=new BroadcastReceiver(){@Override public void onReceive(Context c,Intent i){NativeAppearance.apply(c,i.getStringExtra("style"),i.getStringExtra("mode"));appearanceChanged();}};
    @Override public void onCreate(Bundle state){super.onCreate(state);NativeAppearance.load(this);NativeAppearance.window(this);NativeAppearance.register(this,appearanceReceiver);if(Build.VERSION.SDK_INT>=33){backCallback=this::handleBack;getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,backCallback);}showConnect("");if(state!=null&&state.containsKey("editing_server"))connectionPage.restoreAddress(state.getString("editing_server",""),state.getInt("server_caret"),true);if(!importIntent(getIntent()))AppUpdates.backgroundCheck(this);}
    @Override protected void onSaveInstanceState(Bundle out){
        super.onSaveInstanceState(out);
        if(web==null&&connectionPage!=null&&connectionPage.isEditingAddress()&&connectionPage.address.length()<=4096){
            out.putString("editing_server",connectionPage.address.getText().toString());
            out.putInt("server_caret",connectionPage.address.getSelectionEnd());
        }
    }
    private void chooseAppearance(){NativeAppearance.choose(this,this::appearanceChanged);}
    private void appearanceChanged(){
        NativeAppearance.window(this);
        if(root==null)return;
        if(web==null){
            ConnectionPage old=connectionPage;
            showConnect("");
            if(old!=null){
                connectionPage.restoreAddress(old.address.getText().toString(),old.address.getSelectionEnd(),old.isEditingAddress());
                connectionPage.status(old.notice(),old.failed());
            }
            return;
        }
        root.setBackgroundColor(NativeUi.BG);
        web.setBackgroundColor(NativeUi.BG);
        ViewGroup toolbar=(ViewGroup)root.getChildAt(0);
        toolbar.setBackgroundColor(NativeUi.BG);
        for(int i=0;i<toolbar.getChildCount();i++){
            View item=toolbar.getChildAt(i);
            if(item instanceof TextView)((TextView)item).setTextColor(NativeUi.TEXT);
        }
        if(root.getChildAt(1) instanceof TextView)((TextView)root.getChildAt(1)).setTextColor(NativeUi.TEXT);
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('znote:native-appearance',{detail:"+NativeAppearance.snapshot()+"}))",null);
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);importIntent(intent);}
    private boolean importIntent(Intent intent){
        if(!Intent.ACTION_VIEW.equals(intent.getAction())||intent.getData()==null)return false;
        String value=intent.getData().toString();intent.setData(null);confirmImport(value);return true;
    }
    private void importInput(){
        AlertDialog.Builder builder=connectionDialogBuilder();
        EditText value=new EditText(builder.getContext());value.setHint("粘贴 ZNote 连接邀请链接");value.setMaxLines(4);value.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        LinearLayout input=new LinearLayout(this);input.setPadding(dp(24),dp(8),dp(24),0);input.addView(value,new LinearLayout.LayoutParams(-1,-2));
        AlertDialog dialog=builder.setTitle("导入连接").setView(input).setNegativeButton("取消",null).setPositiveButton("继续",null).create();
        dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{try{ConnectionImport.parse(value.getText().toString());String link=value.getText().toString();value.setText("");dialog.dismiss();confirmImport(link);}catch(Exception e){value.setError(e.getMessage());}}));dialog.show();
    }
    private void confirmImport(String link){
        final ConnectionImport invitation;try{invitation=ConnectionImport.parse(link);}catch(Exception e){Toast.makeText(this,e.getMessage(),Toast.LENGTH_LONG).show();return;}
        if(connectionBusy){Toast.makeText(this,"正在连接，请稍候",Toast.LENGTH_SHORT).show();return;}
        if(connectionDialog!=null)connectionDialog.dismiss();
        AlertDialog dialog=connectionDialogBuilder().setTitle("连接远程采集").setMessage(invitation.origin+"\n\n将自动配置地址并授权浮窗采集，原局域网地址会保留。请确认这是你的采集入口。").setNegativeButton("取消",null).setPositiveButton("确认连接",null).create();
        connectionDialog=dialog;dialog.setOnDismissListener(d->{if(connectionDialog==dialog)connectionDialog=null;});
        dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            connectionBusy=true;
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(false);dialog.setCancelable(false);dialog.setMessage("正在连接并授权…");
            network.execute(()->{try{
                ConnectionImport.Authorization auth=invitation.authorize();
                runOnUiThread(()->{if(isFinishing()||isDestroyed())return;
                    String cookie=auth.cookie.split(";",2)[0],key=Uri.encode(invitation.origin),fingerprint;
                    try{fingerprint=android.util.Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(cookie.getBytes(StandardCharsets.UTF_8)),android.util.Base64.NO_WRAP);}catch(Exception e){throw new IllegalStateException(e);}
                    CookieManager.getInstance().setCookie(invitation.origin,auth.cookie,accepted->{
                        if(isFinishing()||isDestroyed())return;
                        connectionBusy=false;
                        if(!accepted){dialog.setMessage("浏览器授权未保存，请重试连接");dialog.setCancelable(true);dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(true);dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);return;}
                        CookieManager.getInstance().flush();
                        getSharedPreferences("CaptureAuthorization",0).edit().putString(key,auth.token).putString(key+".session",fingerprint).apply();
                        android.content.SharedPreferences prefs=getSharedPreferences("MainActivity",MODE_PRIVATE);String previous=prefs.getString("origin","");android.content.SharedPreferences.Editor edit=prefs.edit();
                        if(!previous.isEmpty()&&!previous.equals(invitation.origin)&&!previous.equals(prefs.getString("remote_capture_origin",""))){edit.putString("previous_origin",previous);if(ConnectionRoutes.local(previous))edit.putString("lan_origin",previous);}
                        edit.putString("origin",invitation.origin).putString("remote_capture_origin",invitation.origin).remove("share_collection").apply();
                        dialog.dismiss();showConnect("远程采集已授权，浮窗可以直接保存链接。");
                    });
                });
            }catch(Exception e){runOnUiThread(()->{if(isFinishing()||isDestroyed())return;connectionBusy=false;dialog.setMessage(invitation.origin+"\n\n"+(e instanceof java.net.SocketTimeoutException?"连接超时，请保持代理开启后重试":e instanceof IOException?e.getMessage():"连接失败，请检查网络后重试"));dialog.setCancelable(true);dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(true);dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);});}});
        }));dialog.show();
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView text(String value,int size,int color){TextView v=new TextView(this);v.setText(value);v.setTextSize(size);v.setTextColor(color);v.setPadding(0,dp(8),0,dp(8));return v;}
    private Button button(String title,Runnable run){return NativeUi.button(this,title,run);}
    private void insets(View view){view.setOnApplyWindowInsetsListener((v,i)->{if(Build.VERSION.SDK_INT>=30){android.graphics.Insets s=i.getInsets(WindowInsets.Type.systemBars());v.setPadding(s.left,s.top,s.right,s.bottom);}else v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());return i;});}
    @Override protected void onPause(){if(web!=null){web.onPause();web.pauseTimers();}super.onPause();}
    @Override protected void onResume(){super.onResume();if(web!=null){web.resumeTimers();web.onResume();selectAvailableRoute();}}
    private SharedPreferences connections() {
        return getSharedPreferences("MainActivity", MODE_PRIVATE);
    }
    private boolean privateBrowse(String target) {
        return ConnectionRoutes.sameOrigin(target, connections().getString(BROWSE_ORIGIN, ""));
    }
    private JSONObject readConnectionStatus(String target, String path, int connectTimeout, int readTimeout) throws Exception {
        return readConnectionStatus(target, path, connectTimeout, readTimeout, null, null);
    }
    private JSONObject readConnectionStatus(String target, String path, int connectTimeout, int readTimeout,
                                           String header, String credential) throws Exception {
        URL url = new URL(target+path);
        HttpURLConnection connection = (HttpURLConnection)(ConnectionRoutes.privateBrowseHttp(target)
                ? url.openConnection(java.net.Proxy.NO_PROXY) : url.openConnection());
        connection.setConnectTimeout(connectTimeout);
        connection.setReadTimeout(readTimeout);
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        if(header!=null)connection.setRequestProperty(header, credential);
        try {
            int code=connection.getResponseCode();
            if (header!=null && (code==401||code==403)) throw new SecurityException();
            if (code != 200) throw new IOException();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] block = new byte[512];
                int length;
                while ((length = in.read(block)) != -1) {
                    if (out.size()+length > 2048) throw new IOException();
                    out.write(block, 0, length);
                }
            }
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            connection.disconnect();
        }
    }
    private JSONObject checkHealth(String target, int connectTimeout, int readTimeout) throws Exception {
        JSONObject health = readConnectionStatus(target, "/api/health", connectTimeout, readTimeout);
        if (!"ok".equals(health.optString("status")) || health.optString("version").isEmpty()) throw new IOException();
        return health;
    }
    private boolean configuredGallery(String target, int connectTimeout, int readTimeout) throws Exception {
        Object configured = readConnectionStatus(target, "/api/auth/status", connectTimeout, readTimeout).opt("configured");
        if (!(configured instanceof Boolean)) throw new IOException();
        return Boolean.TRUE.equals(configured);
    }
    private boolean fullServerAvailable(String target) {
        try {
            int connect = ConnectionRoutes.local(target) ? 1400 : 5000;
            if ("remote-capture".equals(checkHealth(target, connect, connect).optString("mode"))) return false;
            boolean configured = configuredGallery(target, connect, connect);
            return configured || !privateBrowse(target);
        } catch (Exception ignored) {
            return false;
        }
    }
    private String browseRoute() {
        SharedPreferences prefs = connections();
        String relay = prefs.getString("remote_capture_origin", "");
        String saved = prefs.getString("origin", "");
        String fallback = prefs.getString(BROWSE_ORIGIN, "");
        String lan = ConnectionRoutes.browseLan(saved, prefs.getString("lan_origin", ""), relay,
                prefs.getString("previous_origin", ""));
        return ConnectionRoutes.chooseBrowse(galleryAddress(prefs), lan, relay, fallback, this::fullServerAvailable);
    }
    private void selectAvailableRoute(){
        final WebView current=web;final String previous=origin;
        if(current==null||viewingRelay||fullScreen!=null||(connections().getString("remote_capture_origin","").isEmpty()
                &&connections().getString(BROWSE_ORIGIN,"").isEmpty()))return;
        network.execute(()->{try{
            String next=browseRoute();if(next.isEmpty()||ConnectionRoutes.sameOrigin(next,previous))return;
            runOnUiThread(()->{if(web!=current||!origin.equals(previous)||isFinishing()||isDestroyed())return;
                // Route changes must not discard an editor, search or dialog.
                current.evaluateJavascript("!!document.querySelector('[role=dialog],[contenteditable=true]')||Array.from(document.querySelectorAll('textarea,input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])')).some(e=>String(e.value||'').trim())",editing->{
                    if(!"false".equals(editing)||web!=current||!origin.equals(previous)||fullScreen!=null)return;
                    disposeWeb();open(next,false,()->{});
                });
            });
        }catch(Exception ignored){}});
    }
    private void configurePrivateBrowse() {
        SharedPreferences prefs = connections();
        AlertDialog.Builder builder=connectionDialogBuilder();
        EditText address = new EditText(builder.getContext());
        address.setSingleLine(true);
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://你的私有地址");
        address.setText(prefs.getString(BROWSE_ORIGIN, ""));
        LinearLayout field = new LinearLayout(this);
        field.setPadding(dp(24), 0, dp(24), 0);
        field.addView(address, new LinearLayout.LayoutParams(-1, -2));
        AlertDialog dialog = builder.setTitle("外出浏览地址")
                .setMessage("填写同一台 ZNote 在私有网络内的地址，留空可关闭。首次打开该地址时独立登录。")
                .setView(field).setNegativeButton("取消", null).setPositiveButton("保存", null).create();
        dialog.show();
        Button save = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        save.setOnClickListener(v -> {
            if (address.getText().toString().trim().isEmpty()) {
                prefs.edit().remove(BROWSE_ORIGIN).apply();
                dialog.dismiss();
                showConnect("已关闭外出浏览");
                return;
            }
            String target;
            try {
                target = normalizeBrowseAddress(address.getText().toString());
                if (ConnectionRoutes.sameOrigin(target,prefs.getString("remote_capture_origin",""))) {
                    throw new IOException("远程收件箱只能采集链接，请填写知识库服务器地址");
                }
                if (ConnectionRoutes.sameOrigin(target,prefs.getString("lan_origin",""))
                        || ConnectionRoutes.sameOrigin(target,prefs.getString("origin",""))) {
                    throw new IOException("地址与当前连接相同，请填写外出时可达的私有地址");
                }
            } catch (Exception e) {
                address.setError(e.getMessage());
                return;
            }
            save.setEnabled(false);
            address.setEnabled(false);
            int current = attempt;
            network.execute(() -> {
                String failure = "";
                try {
                    if ("remote-capture".equals(checkHealth(target, 6000, 6000).optString("mode"))) {
                        failure = "这是远程收件箱，请填写知识库服务器地址";
                    } else if (!configuredGallery(target, 6000, 6000)) {
                        failure = "该知识库尚未设置访问密码，请在主机上初始化后再连接";
                    }
                } catch (Exception e) {
                    failure = "连接不上，请先确认手机已接入私有网络且该地址可访问";
                }
                String result = failure;
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed() || attempt != current || !dialog.isShowing()) return;
                    if (!result.isEmpty()) {
                        save.setEnabled(true);
                        address.setEnabled(true);
                        address.setError(result);
                        return;
                    }
                    prefs.edit().putString(BROWSE_ORIGIN,target).apply();
                    dialog.dismiss();
                    showConnect("外出浏览地址已保存");
                });
            });
        });
    }
    private void showConnect(String message){
        attempt++;
        disposeWeb();
        hideVideo();
        root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(NativeUi.BG);
        insets(root);
        setContentView(root);
        SharedPreferences prefs=connections();
        String relay=prefs.getString("remote_capture_origin","");
        String last=prefs.getString("previous_origin","");
        String saved=galleryAddress(prefs);
        connectionPage=new ConnectionPage(this,saved,
                ConnectionRoutes.sameOrigin(last,relay)?"":last,message,
                ()->connectFromForm(connectionPage.address.getText().toString(),connectionPage),
                this::importInput,this::configurePrivateBrowse,this::chooseAppearance,
                ()->startActivity(new Intent(this,UpdateActivity.class)),this::connectionHelp,
                relay.isEmpty()?null:()->connectRemote(relay,connectionPage));
        root.addView(connectionPage,new LinearLayout.LayoutParams(-1,-1));
    }
    private void connectionHelp(){
        connectionDialogBuilder().setTitle("连接知识库")
                .setMessage("打开电脑或 NAS 上的 ZNote，将它的访问地址填入手机。使用局域网地址时，请让手机与服务器连接同一网络。\n\n如果服务器设有访问密码，会在连接后提示输入。已有连接邀请也可以直接导入。")
                .setPositiveButton("知道了",null).show();
    }
    private AlertDialog.Builder connectionDialogBuilder(){
        boolean light=!NativeAppearance.dark;
        return new AlertDialog.Builder(this,light?android.R.style.Theme_Material_Light_Dialog_Alert:android.R.style.Theme_Material_Dialog_Alert);
    }
    private String galleryAddress(SharedPreferences prefs) {
        String relay=prefs.getString("remote_capture_origin","");
        for(String key:new String[]{"origin","lan_origin",BROWSE_ORIGIN,"previous_origin"}){
            String candidate=prefs.getString(key,"");
            if(!candidate.isEmpty()&&!ConnectionRoutes.sameOrigin(candidate,relay))return candidate;
        }
        return "";
    }
    private void disposeWeb() {
        WebView old=web;web=null;
        if(old==null)return;
        old.stopLoading();
        if(old.getParent() instanceof ViewGroup)((ViewGroup)old.getParent()).removeView(old);
        old.destroy();
    }
    private boolean relayAuthorized(String target,String header,String value) throws Exception {
        if(value==null||value.isEmpty())return false;
        try {
            JSONObject status=readConnectionStatus(target,"/api/relay/status",5000,5000,header,value);
            if(!(status.opt("online") instanceof Boolean))throw new IOException();
            return true;
        } catch(SecurityException denied){return false;}
    }
    private void connectRemote(String target,ConnectionPage form) {
        // Only an explicitly paired origin may receive its own device credential.
        if(!ConnectionRoutes.sameOrigin(target,connections().getString("remote_capture_origin","")))return;
        String cookie=CookieManager.getInstance().getCookie(target);
        String token=getSharedPreferences("CaptureAuthorization",0).getString(Uri.encode(target),"");
        int id=++attempt;
        form.busy(true);form.status("正在验证远程采集授权…",false);
        network.execute(()->{
            boolean webSession=false,deviceSession=false;
            String failure="";
            try {
                if(!"remote-capture".equals(checkHealth(target,5000,5000).optString("mode")))throw new IOException();
                webSession=relayAuthorized(target,"Cookie",cookie);
                if(!webSession&&!token.isEmpty())deviceSession=relayAuthorized(target,"Authorization","Bearer "+token);
                if(!webSession&&!deviceSession)failure="远程采集尚未授权或授权已过期。请在这里导入新的连接邀请。";
            } catch(Exception e){failure="未连接到远程采集，请检查网络后重试。已有授权会保留。";}
            final String reason=failure;final boolean withCookie=webSession;
            runOnUiThread(()->{
                if(id!=attempt||form!=connectionPage||isFinishing()||isDestroyed())return;
                form.busy(false);
                if(!reason.isEmpty()){form.status(reason,true);return;}
                if(withCookie){open(target,true,()->{});return;}
                form.status("设备已授权，可直接保存作品链接。",false);
                startActivityForResult(new Intent(this,ShareActivity.class).putExtra("paired_capture",target),22);
            });
        });
    }
    private void connectFromForm(String value,ConnectionPage form) {
        SharedPreferences prefs = connections();
        String fallback = prefs.getString(BROWSE_ORIGIN, "");
        String target;
        try {
            target = privateBrowse(value.trim()) ? fallback : normalize(value);
        } catch (Exception e) {
            form.invalidAddress(value.trim().isEmpty()?"请填写知识库服务器地址。已有远程采集邀请可直接导入。":e.getMessage());
            return;
        }
        String relay = prefs.getString("remote_capture_origin", "");
        if(ConnectionRoutes.sameOrigin(target,relay)){
            form.status("这是远程采集地址。要保存作品，请点「打开远程采集」；要浏览图库，请填写知识库服务器地址。",true);
            return;
        }
        boolean savedRoute = ConnectionRoutes.sameOrigin(target,galleryAddress(prefs));
        form.busy(true);
        form.status("正在连接知识库…",false);
        ((android.view.inputmethod.InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(form.address.getWindowToken(),0);
        int current = ++attempt;
        network.execute(() -> {
            String resolved = target;
            String failure = "";
            try {
                if (savedRoute) {
                    String chosen = browseRoute();
                    if(chosen.isEmpty())throw new IOException();
                    resolved = chosen;
                } else if ("remote-capture".equals(checkHealth(target, 5000, 5000).optString("mode"))) {
                    failure = "这是采集收件箱，只支持保存链接。浏览图库请填写知识库服务器地址。";
                } else if (!configuredGallery(target,5000,5000) && privateBrowse(target)) {
                    failure = "该知识库尚未设置访问密码。请在主机上初始化后再连接。";
                }
            } catch (Exception e) {
                failure = ConnectionRoutes.local(target)
                        ? fallback.isEmpty()?"未连接到知识库。这个局域网地址需要同一网络；在外面浏览请设置外出浏览地址。"
                            :"未连接到知识库。局域网和外出浏览地址均不可达，请检查服务器与私有网络。"
                        :"未连接到知识库，请检查服务器地址和网络后重试。";
            }
            String connected = resolved, result = failure;
            runOnUiThread(() -> {
                if (current!=attempt || isFinishing() || isDestroyed()) return;
                form.busy(false);
                if (!result.isEmpty()) {
                    form.status(result,true);
                    return;
                }
                Runnable remember=()->{if (!privateBrowse(connected) && !savedRoute) {
                    SharedPreferences.Editor edit = prefs.edit().putString("origin",connected);
                    if (ConnectionRoutes.local(connected)) edit.putString("lan_origin",connected);
                    // A new manually entered server must not inherit the old
                    // library's private address. The saved LAN can be restored.
                    if (!savedRoute && !ConnectionRoutes.sameOrigin(target,prefs.getString("lan_origin",""))) edit.remove(BROWSE_ORIGIN);
                    edit.apply();
                }};
                open(connected,false,remember);
            });
        });
    }
    static String normalize(String input) throws Exception {
        return normalizeAddress(input, false);
    }
    static String normalizeBrowseAddress(String input) throws Exception {
        return normalizeAddress(input, true);
    }
    private static String normalizeAddress(String input, boolean allowPrivateOverlay) throws Exception {
        String value=input.trim();URI u=new URI(value.contains("://")?value:"http://"+value);String scheme=u.getScheme(),host=u.getHost();
        if(host==null||!("http".equals(scheme)||"https".equals(scheme))||u.getUserInfo()!=null||u.getQuery()!=null||u.getFragment()!=null||u.getPort()==0||u.getPort()>65535||!(u.getPath().isEmpty()||u.getPath().equals("/")))throw new Exception("请填写知识库根地址，不要包含密码、路径或查询参数。");
        String target=scheme+"://"+u.getRawAuthority();
        boolean local=allowPrivateOverlay?ConnectionRoutes.privateBrowseHttp(target):ConnectionRoutes.local(target);
        if (scheme.equals("http") && !local) throw new Exception("请使用 HTTPS 地址。HTTP 仅用于本机或私有网络。");
        return target;
    }
    private boolean same(String value){return ConnectionRoutes.sameOrigin(value,origin);}
    private void external(String value){try{Uri u=Uri.parse(value);if(!java.util.Arrays.asList("http","https","mailto").contains(u.getScheme()))return;startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception e){Toast.makeText(this,"没有可打开此链接的应用",Toast.LENGTH_SHORT).show();}}
    private boolean publicLink(String value){try{Uri u=Uri.parse(value);return ("http".equalsIgnoreCase(u.getScheme())||"https".equalsIgnoreCase(u.getScheme()))&&u.getHost()!=null;}catch(Exception e){return false;}}
    private void captureLink(String value){
        if(!publicLink(value)){Toast.makeText(this,"这个链接不能交给采集器",Toast.LENGTH_SHORT).show();return;}
        startActivity(new Intent(this,ShareActivity.class).setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,value));
    }
    private void longPressActions(String value,boolean image){
        if(!publicLink(value))return;
        String[] actions=image?new String[]{"复制图片链接","采集这张图片","在浏览器打开"}:new String[]{"复制链接","采集此链接","在浏览器打开"};
        connectionDialogBuilder().setTitle(image?"图片操作":"链接操作").setItems(actions,(dialog,which)->{
            if(which==0){((android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("ZNote 链接",value));Toast.makeText(this,"已复制到剪贴板",Toast.LENGTH_SHORT).show();}
            else if(which==1)captureLink(value);
            else external(value);
        }).show();
    }
    private void enableNativeWebActions(WebView view){
        view.setLongClickable(true);view.setHapticFeedbackEnabled(true);
        view.setOnLongClickListener(v->{
            WebView.HitTestResult hit=view.getHitTestResult();if(hit==null)return false;
            int type=hit.getType();String value=hit.getExtra();
            boolean image=type==WebView.HitTestResult.IMAGE_TYPE||type==WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE;
            boolean link=image||type==WebView.HitTestResult.ANCHOR_TYPE||type==WebView.HitTestResult.SRC_ANCHOR_TYPE;
            if(!link||!publicLink(value))return false;
            longPressActions(value,image);return true;
        });
        // A small, native pull gesture keeps refresh discoverable on phones
        // while leaving normal WebView scrolling and text selection intact.
        view.setOnTouchListener((v,event)->{
            switch(event.getActionMasked()){
                case MotionEvent.ACTION_DOWN: pullStartY=event.getY();pullArmed=view.getScrollY()<=0;break;
                case MotionEvent.ACTION_MOVE: if(pullArmed&&event.getY()-pullStartY>dp(72)&&view.getScrollY()<=0){pullArmed=false;view.reload();Toast.makeText(this,"正在刷新知识库",Toast.LENGTH_SHORT).show();}break;
                case MotionEvent.ACTION_UP: case MotionEvent.ACTION_CANCEL: pullArmed=false;break;
            }
            return false;
        });
    }
    private void showPageFailure(WebView failed,String target,boolean relay,String reason){
        if(web!=failed)return;
        failed.setVisibility(View.INVISIBLE);
        failed.post(()->{
            if(web!=failed||isFinishing()||isDestroyed())return;
            showConnect("");
            if(!relay&&!ConnectionRoutes.sameOrigin(target,galleryAddress(connections()))){
                connectionPage.restoreAddress(target,target.length(),true);
            }
            connectionPage.status(reason,true);
        });
    }
    private void open(String target,boolean relay,Runnable remember){
        origin=target;viewingRelay=relay;connectionPage=null;root.removeAllViews();root.setBackgroundColor(NativeUi.BG);
        LinearLayout toolbar=new LinearLayout(this);toolbar.setBackgroundColor(NativeUi.BG);toolbar.setGravity(Gravity.CENTER_VERTICAL);toolbar.setPadding(dp(8),0,dp(8),0);root.addView(toolbar,new LinearLayout.LayoutParams(-1,dp(48)));
        boolean privateGallery = privateBrowse(target);
        String routeLabel = privateGallery ? "ZNote · 私有远程浏览"
                : relay ? "ZNote · 远程采集"
                : ConnectionRoutes.local(target) ? "ZNote · 局域网直连" : "ZNote";
        Button back=button("‹",this::handleBack);back.setContentDescription("返回上一层");back.setMinWidth(dp(40));back.setMinimumWidth(dp(40));NativeUi.quiet(back);toolbar.addView(back,new LinearLayout.LayoutParams(dp(44),-1));TextView title=text(routeLabel,15,NativeUi.TEXT);toolbar.addView(title,new LinearLayout.LayoutParams(0,-2,1));toolbar.addView(button("采集",()->startActivity(new Intent(this,ShareActivity.class))));Button more=button("⋯",()->{});NativeUi.quiet(more);more.setContentDescription("更多选项");toolbar.addView(more,new LinearLayout.LayoutParams(dp(44),-1));more.setOnClickListener(v->{PopupMenu menu=new PopupMenu(connectionDialogBuilder().getContext(),more);menu.getMenu().add("刷新知识库").setOnMenuItemClickListener(item->{if(web!=null)web.evaluateJavascript("window.ZNoteNavigation?window.dispatchEvent(new Event('znote:refresh')):location.reload()",null);return true;});menu.getMenu().add("界面与图标").setOnMenuItemClickListener(item->{chooseAppearance();return true;});menu.getMenu().add("检查应用更新").setOnMenuItemClickListener(item->{startActivity(new Intent(this,UpdateActivity.class));return true;});menu.getMenu().add("采集设置").setOnMenuItemClickListener(item->{startActivity(new Intent(this,CaptureAssistActivity.class));return true;});menu.getMenu().add("切换连接").setOnMenuItemClickListener(item->{connectionDialogBuilder().setMessage("切换前请保存当前编辑。").setNegativeButton("取消",null).setPositiveButton("切换",(d,w)->showConnect("")).show();return true;});menu.show();});
        TextView loading=text(relay?"已验证设备授权，正在打开远程采集…":"已找到知识库，正在打开页面…",15,NativeUi.TEXT);
        loading.setGravity(Gravity.CENTER);loading.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(loading,new LinearLayout.LayoutParams(-1,-2));
        web=new WebView(NativeAppearance.webContext(this));web.setVisibility(View.INVISIBLE);web.setBackgroundColor(NativeUi.BG);root.addView(web,new LinearLayout.LayoutParams(-1,0,1));WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(true);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setMediaPlaybackRequiresUserGesture(true);s.setSupportMultipleWindows(false);s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);web.addJavascriptInterface(new DraftDownload(),"ZNoteDownloads");web.addJavascriptInterface(new CaptureAuthorization(),"ZNoteCapture");web.addJavascriptInterface(new AppearanceBridge(),"ZNoteAppearance");enableNativeWebActions(web);
        final WebView opening=web;
        final String subject=relay?"远程采集":"知识库";
        Runnable timeout=()->{if(web==opening&&loading.getVisibility()==View.VISIBLE)showPageFailure(opening,target,relay,subject+"页面打开超时，请检查网络后重试。");};
        opening.postDelayed(timeout,18000);
        web.setWebViewClient(new WebViewClient(){
            private boolean broken;
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){if(same(request.getUrl().toString()))return false;if(request.isForMainFrame()){if(request.hasGesture())external(request.getUrl().toString());else{broken=true;showPageFailure(view,target,relay,subject+"跳转到了其他地址。请检查服务器地址后重试。");}}return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String path=request.getUrl().getPath();
                // The target can be restored between probing and opening.
                // Never initialize a server through the browse-only route.
                if(privateGallery&&!"GET".equals(request.getMethod())&&path!=null&&path.matches("(?i)^/api/auth/setup/?$")) {
                    byte[] body="{\"error\":\"请在服务器上设置访问密码\"}".getBytes(StandardCharsets.UTF_8);
                    return new WebResourceResponse("application/json","UTF-8",403,"Forbidden",
                            java.util.Collections.emptyMap(),new ByteArrayInputStream(body));
                }
                return super.shouldInterceptRequest(view,request);
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
                if(request.isForMainFrame()){broken=true;showPageFailure(view,target,relay,"未能打开"+subject+"页面。请检查网络后重试。");}
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,WebResourceResponse response){
                if(request.isForMainFrame()){broken=true;showPageFailure(view,target,relay,subject+"页面未打开（HTTP "+response.getStatusCode()+"）。请检查服务器后重试。");}
            }
            @Override public void onPageCommitVisible(WebView view,String url){
                if(web!=view||broken||!same(url)||loading.getVisibility()!=View.VISIBLE)return;
                opening.removeCallbacks(timeout);
                loading.setVisibility(View.GONE);view.setVisibility(View.VISIBLE);
                remember.run();
                Toast.makeText(MainActivity.this,relay?"已连接到远程采集":"已连接到知识库",Toast.LENGTH_SHORT).show();
            }
            @Override public void onPageFinished(WebView view,String url){if(web!=view||broken||!same(url))return;CookieManager.getInstance().flush();view.evaluateJavascript("if(!window.__znoteDownloads){window.__znoteDownloads=true;document.addEventListener('click',async e=>{const a=e.target.closest?.('a[download]');if(!a||!a.href.startsWith('blob:')||!a.download.endsWith('.md'))return;e.preventDefault();try{const b=await(await fetch(a.href)).blob();if(b.size>2000000)return;ZNoteDownloads.markdown(a.download,await b.text())}catch{}},true)}",null);}
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onConsoleMessage(ConsoleMessage message){if((getApplicationInfo().flags&android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0&&message.messageLevel()==ConsoleMessage.MessageLevel.ERROR)android.util.Log.e("ZNoteWeb",message.message()+" (line "+message.lineNumber()+")");return true;}
            @Override public boolean onJsConfirm(WebView view,String url,String message,JsResult result){if(!same(url)){result.cancel();return true;}connectionDialogBuilder().setTitle("ZNote").setMessage(message).setPositiveButton("确定",(d,w)->result.confirm()).setNegativeButton("取消",(d,w)->result.cancel()).setOnCancelListener(d->result.cancel()).show();return true;}
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){if(chooser!=null)chooser.onReceiveValue(null);chooser=callback;Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.addCategory(Intent.CATEGORY_OPENABLE);i.setType("*/*");String[] accept=params.getAcceptTypes();if(accept.length>0&&java.util.Arrays.stream(accept).allMatch(t->t.contains("/")))i.putExtra(Intent.EXTRA_MIME_TYPES,accept);i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);try{startActivityForResult(i,PICK);}catch(Exception e){chooser.onReceiveValue(null);chooser=null;}return true;}
            @Override public void onShowCustomView(View view,CustomViewCallback callback){if(fullScreen!=null){callback.onCustomViewHidden();return;}fullScreen=view;fullScreenCallback=callback;((android.widget.FrameLayout)getWindow().getDecorView()).addView(view,new android.widget.FrameLayout.LayoutParams(-1,-1));root.setVisibility(View.GONE);}
            @Override public void onHideCustomView(){hideVideo();}
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
        });
        web.setDownloadListener((url,ua,disposition,mime,length)->{if(!same(url)){if(!url.startsWith("blob:"))external(url);return;}try{DownloadManager.Request req=new DownloadManager.Request(Uri.parse(url));String cookie=CookieManager.getInstance().getCookie(url);if(cookie!=null)req.addRequestHeader("Cookie",cookie);req.addRequestHeader("User-Agent",ua);String filename=URLUtil.guessFileName(url,disposition,mime).replaceAll("[\\\\/:*?\"<>|]","_");req.setTitle(filename);if(mime!=null)req.setMimeType(mime);req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,filename);req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);((DownloadManager)getSystemService(DOWNLOAD_SERVICE)).enqueue(req);Toast.makeText(this,"已加入系统下载，进度请查看通知",Toast.LENGTH_LONG).show();}catch(Exception e){Toast.makeText(this,"下载未开始，请用浏览器打开后重试",Toast.LENGTH_LONG).show();}});web.loadUrl(origin);
    }
    private class AppearanceBridge {
        @JavascriptInterface public String snapshot(){return NativeAppearance.snapshot();}
        @JavascriptInterface public void set(String value){if(value==null||value.length()>1024)return;runOnUiThread(()->{if(web==null||!same(web.getUrl()))return;network.execute(()->{try{getContentResolver().call(Uri.parse("content://"+getPackageName()+".capture-session"),"appearance",value,null);}catch(Exception ignored){}});});}
    }
    private class CaptureAuthorization {
        @JavascriptInterface public void authorize(){runOnUiThread(()->{
            if(web==null||!same(web.getUrl())||privateBrowse(origin))return;
            String captureOrigin=origin;
            network.execute(()->{try{getContentResolver().call(Uri.parse("content://"+getPackageName()+".capture-session"),"session",captureOrigin,null);}catch(Exception ignored){}});
        });}
    }
    private class DraftDownload {
        @JavascriptInterface public void markdown(String name,String contents){if(contents==null||contents.length()>500000||name==null)return;runOnUiThread(()->{if(web==null||!same(web.getUrl())||draft!=null)return;draft=contents;Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/markdown");String safe=name.replaceAll("[\\\\/:*?\"<>|]","_");i.putExtra(Intent.EXTRA_TITLE,safe.substring(0,Math.min(80,safe.length())).replaceAll("(?i)\\.md$","")+".md");try{startActivityForResult(i,SAVE);}catch(Exception e){draft=null;Toast.makeText(MainActivity.this,"无法打开保存窗口",Toast.LENGTH_SHORT).show();}});}
    }
    private void hideVideo(){if(fullScreen!=null){((android.view.ViewGroup)fullScreen.getParent()).removeView(fullScreen);fullScreen=null;if(root!=null)root.setVisibility(View.VISIBLE);if(fullScreenCallback!=null){fullScreenCallback.onCustomViewHidden();fullScreenCallback=null;}}}
    void handleBack(){
        if(fullScreen!=null){hideVideo();return;}
        if(backBusy)return;
        final WebView current=web;
        if(current==null){moveTaskToBack(true);return;}
        if(!same(current.getUrl())){if(current.canGoBack())current.goBack();else showConnect("");return;}
        backBusy=true;
        current.evaluateJavascript("(()=>{if(window.ZNoteNavigation?.back)return window.ZNoteNavigation.back();const dialogs=[...document.querySelectorAll('[role=dialog]')];if(dialogs.length){(document.activeElement||dialogs.at(-1)).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));return true;}return false;})()",handled->{
            backBusy=false;if(web!=current||isFinishing()||isDestroyed())return;
            if(!"true".equals(handled)){if(current.canGoBack())current.goBack();else moveTaskToBack(true);}
        });
    }
    @Override public void onBackPressed(){handleBack();}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==PICK&&chooser!=null){Uri[] values=null;if(result==RESULT_OK&&data!=null){if(data.getClipData()!=null){int n=data.getClipData().getItemCount();values=new Uri[n];for(int i=0;i<n;i++)values[i]=data.getClipData().getItemAt(i).getUri();}else if(data.getData()!=null)values=new Uri[]{data.getData()};}chooser.onReceiveValue(values);chooser=null;}if(request==SAVE){String text=draft;draft=null;if(result==RESULT_OK&&data!=null&&data.getData()!=null&&text!=null)try(OutputStream out=getContentResolver().openOutputStream(data.getData())){out.write(text.getBytes(StandardCharsets.UTF_8));Toast.makeText(this,"Markdown 已保存",Toast.LENGTH_SHORT).show();}catch(Exception e){Toast.makeText(this,"保存失败，原笔记仍保留",Toast.LENGTH_LONG).show();}}}
    @Override protected void onDestroy(){if(Build.VERSION.SDK_INT>=33&&backCallback!=null)getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);try{unregisterReceiver(appearanceReceiver);}catch(Exception ignored){}attempt++;network.shutdownNow();if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}if(web!=null)web.destroy();super.onDestroy();}
}
