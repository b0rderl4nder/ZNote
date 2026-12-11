package io.github.borderarea01.znote;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.view.accessibility.*;
import android.webkit.WebView;
import android.widget.*;
import java.net.*;
import java.io.*;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.json.*;

/** Disposable LAN + relay endpoints only, on an isolated emulator. */
final class RouteSmoke {
    final Instrumentation test;
    final String lan="http://10.0.2.2:3842",remote="http://10.0.2.2:3843";
    RouteSmoke(Instrumentation test){this.test=test;}
    Context context(){return test.getTargetContext();}
    void check(boolean condition,String message)throws Exception{if(!condition)throw new Exception(message);}
    JSONObject control(String mode)throws Exception{
        HttpURLConnection c=(HttpURLConnection)new URL(lan+"/test/control?mode="+mode).openConnection();c.setConnectTimeout(2000);c.setReadTimeout(3000);
        try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] block=new byte[1024];int n;while((n=in.read(block))!=-1)out.write(block,0,n);return new JSONObject(out.toString("UTF-8"));}finally{c.disconnect();}
    }
    Bundle session(String pin,boolean localOnly){Bundle extras=new Bundle();extras.putBoolean("local_only",localOnly);return context().getContentResolver().call(Uri.parse("content://"+context().getPackageName()+".capture-session"),"session",pin,extras);}
    String tree(AccessibilityNodeInfo node){if(node==null)return "";StringBuilder s=new StringBuilder();if(node.getText()!=null)s.append(node.getText()).append(" | ");if(node.getContentDescription()!=null)s.append(node.getContentDescription()).append(" | ");for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);s.append(tree(child));if(child!=null)child.recycle();}return s.toString();}
    UiAutomation ui(){return test.getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);}
    void until(String text)throws Exception{long end=SystemClock.uptimeMillis()+15000;String last="";while(SystemClock.uptimeMillis()<end){AccessibilityNodeInfo root=ui().getRootInActiveWindow();last=tree(root);if(root!=null)root.recycle();if(last.contains(text))return;Thread.sleep(150);}throw new Exception("Missing "+text+": "+last);}
    void touch(String text)throws Exception{
        long end=SystemClock.uptimeMillis()+15000;
        while(SystemClock.uptimeMillis()<end){
            AccessibilityNodeInfo root=ui().getRootInActiveWindow();
            if(root!=null)try{
                java.util.List<AccessibilityNodeInfo> matches=root.findAccessibilityNodeInfosByText(text);
                try{
                    for(AccessibilityNodeInfo node:matches){
                        if(!node.isEnabled()||!node.isVisibleToUser())continue;
                        if(!text.contentEquals(node.getText()==null?"":node.getText())
                                &&!text.contentEquals(node.getContentDescription()==null?"":node.getContentDescription()))continue;
                        android.graphics.Rect bounds=new android.graphics.Rect();
                        node.getBoundsInScreen(bounds);
                        if(bounds.isEmpty())continue;
                        long now=SystemClock.uptimeMillis();
                        MotionEvent down=MotionEvent.obtain(now,now,MotionEvent.ACTION_DOWN,bounds.centerX(),bounds.centerY(),0);
                        MotionEvent up=MotionEvent.obtain(now,now+80,MotionEvent.ACTION_UP,bounds.centerX(),bounds.centerY(),0);
                        try{
                            down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                            up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                            ui().injectInputEvent(down,true);
                            ui().injectInputEvent(up,true);
                        }finally{down.recycle();up.recycle();}
                        return;
                    }
                }finally{for(AccessibilityNodeInfo node:matches)node.recycle();}
            }finally{root.recycle();}
            Thread.sleep(150);
        }
        throw new Exception("No visible enabled control: "+text);
    }
    View find(View view,Class<?> kind){if(kind.isInstance(view))return view;if(view instanceof android.view.ViewGroup){android.view.ViewGroup g=(android.view.ViewGroup)view;for(int i=0;i<g.getChildCount();i++){View result=find(g.getChildAt(i),kind);if(result!=null)return result;}}return null;}
    void checkpoint(String text){Bundle b=new Bundle();b.putString("stream","\n"+text+"\n");test.sendStatus(0,b);}
    void share(String text)throws Exception{
        context().startActivity(new Intent(context(),ShareActivity.class).setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        // A cached catalogue allows saving before its background refresh ends.
        touch("保存到知识库");until("继续采集");until("已入库");
        touch("收起采集面板");Thread.sleep(300);
    }
    String evaluate(MainActivity activity,String expression)throws Exception{
        CompletableFuture<String> result=new CompletableFuture<>();
        test.runOnMainSync(()->{
            View view=find(activity.getWindow().getDecorView(),WebView.class);
            if(view instanceof WebView)((WebView)view).evaluateJavascript(expression,result::complete);
            else result.complete("null");
        });
        return result.get(3,TimeUnit.SECONDS);
    }
    void waitForPage(MainActivity activity,String condition)throws Exception{
        long end=SystemClock.uptimeMillis()+15000;
        while(SystemClock.uptimeMillis()<end){
            if("true".equals(evaluate(activity,condition)))return;
            Thread.sleep(150);
        }
        throw new Exception("WebView condition not met: "+condition);
    }
    void run(){Bundle result=new Bundle();try{
        check(ConnectionRoutes.local("http://192.168.20.99:3741"),"Private IPv4 rejected");check(ConnectionRoutes.local("http://[fd00::1]:3741"),"Private IPv6 rejected");check(!ConnectionRoutes.local("https://192.168.example.com"),"Public host treated as LAN");check(!ConnectionRoutes.local("https://10.attacker.com"),"Public prefix treated as LAN");
        check("https://library.example.com".equals(ConnectionRoutes.choose("https://library.example.com",lan,remote,true,value->false)),"Explicit full server file uploads regressed");
        context().getSharedPreferences("MainActivity",0).edit().clear().putString("origin",remote).putString("remote_capture_origin",remote).putString("previous_origin",lan).commit();
        context().getSharedPreferences("CaptureSharing",0).edit().clear().commit();
        context().getSharedPreferences("CaptureAuthorization",0).edit().putString(Uri.encode(lan),"zn_"+"a".repeat(64)).putString(Uri.encode(remote),"zn_"+"b".repeat(64)).commit();
        // Give the isolated guest's first WebView/provider startup a chance to
        // settle before measuring normal route selection and request counts.
        control("online");session(lan,false);Bundle chosen=session(null,false);check(lan.equals(chosen.getString("origin")),"LAN not prioritized");check("lan".equals(chosen.getString("route")),"LAN label missing");check(("zn_"+"a".repeat(64)).equals(chosen.getString("token")),"Wrong LAN credential");check(control("stats").getInt("remoteRequests")==0,"LAN selection contacted relay");
        checkpoint("Saved beta.22 previous_origin migrated: authorized LAN chosen, zero relay requests");
        MainActivity activity=(MainActivity)test.startActivitySync(new Intent(context(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        test.runOnMainSync(()->WebView.setWebContentsDebuggingEnabled(true));
        until(lan);touch("连接并打开");until("ZNote · 局域网直连");
        final String[] url={""};test.runOnMainSync(()->url[0]=((WebView)find(activity.getWindow().getDecorView(),WebView.class)).getUrl());check(url[0].startsWith(lan),"Main library still opened relay");Bundle legacy=new Bundle();legacy.putBoolean("legacy_job",true);check(remote.equals(context().getContentResolver().call(Uri.parse("content://"+context().getPackageName()+".capture-session"),"session",null,legacy).getString("origin")),"Pre-upgrade jobs lost their remote origin");
        share("https://example.com/lan-test");check(control("stats").getInt("localSubmissions")==1,"LAN share not submitted");check(control("stats").getInt("remoteRequests")==0,"LAN capture contacted relay");
        checkpoint("Real Android main UI and share UI use LAN; save and completion, zero relay requests");
        control("offline");chosen=session(null,false);check(remote.equals(chosen.getString("origin")),"Unavailable LAN did not fall back");check(("zn_"+"b".repeat(64)).equals(chosen.getString("token")),"Relay did not use its own credential");check(session(null,true).getString("origin").isEmpty(),"File upload routed to relay");check(lan.equals(session(lan,false).getString("origin")),"Pinned LAN job was rerouted");
        share("https://example.com/remote-test");check(control("stats").getInt("remoteSubmissions")==1,"Fallback share not submitted");
        checkpoint("LAN unavailable: links use remote, files stay local-only, submitted jobs keep their original origin");
        control("online");check(lan.equals(session(null,false).getString("origin")),"LAN recovery was not automatic");check(remote.equals(session(remote,false).getString("origin")),"Pinned remote job switched to LAN");
        control("unauthorized");check(remote.equals(session(null,false).getString("origin")),"Unauthorized LAN was selected");
        control("invalid");check(remote.equals(session(null,false).getString("origin")),"Non-ZNote response was selected");
        control("timeout");long began=SystemClock.elapsedRealtime();check(remote.equals(session(null,false).getString("origin")),"Timeout fallback failed");check(SystemClock.elapsedRealtime()-began<2500,"LAN timeout delayed fallback excessively");control("online");
        check(control("stats").getInt("credentialLeaks")==0,"Origin credentials crossed routes");
        checkpoint("Capture provider recovery, invalid response, revoked local auth, bounded timeout and credential isolation passed");
        String browse="http://10.0.2.2:3844";
        check(MainActivity.normalizeBrowseAddress("http://100.88.1.2:3741/").equals("http://100.88.1.2:3741"),"Private VPN address rejected");
        try{MainActivity.normalizeBrowseAddress("http://8.8.8.8:3741");throw new AssertionError("Public HTTP browse address accepted");}catch(Exception expected){}
        check(lan.equals(ConnectionRoutes.chooseBrowse(remote,lan,remote,browse,value->true)),"Browse did not prefer LAN");
        check("".equals(ConnectionRoutes.chooseBrowse(remote,lan,remote,remote,value->!value.equals(lan))),"Gallery selection returned the capture inbox when LAN failed");
        check("".equals(ConnectionRoutes.chooseBrowse(lan,lan,remote,browse,value->false)),"Both gallery routes offline must keep the native connection page");
        check(browse.equals(ConnectionRoutes.chooseBrowse(lan,lan,remote,browse,value->value.equals(browse))),"A reachable private gallery should remain available outside the LAN");
        test.runOnMainSync(activity::finish);
        context().getSharedPreferences("MainActivity",0).edit().putString("origin",remote).putString(MainActivity.BROWSE_ORIGIN,browse).commit();
        control("offline");
        MainActivity privateGallery=(MainActivity)test.startActivitySync(new Intent(context(),MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        touch("连接并打开");until("ZNote · 私有远程浏览");until("访问密码 / PIN");
        waitForPage(privateGallery,"location.port==='3844' && !!document.querySelector('input[type=password]')");
        evaluate(privateGallery,"(()=>{const input=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'route-test-0059');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
        waitForPage(privateGallery,"document.querySelector('input[type=password]')?.value==='route-test-0059' && !!document.querySelector('form button:not([disabled])')");
        evaluate(privateGallery,"(()=>{const input=document.querySelector('input[type=password]');input.blur();const submit=input.form.querySelector('button:not([disabled])');submit.click();return true})()");
        waitForPage(privateGallery,"location.port==='3844' && [...document.querySelectorAll('.item-card img')].some(img=>img.alt.includes('Android 路线验收') && img.complete && img.naturalWidth===80)");
        waitForPage(privateGallery,"!document.querySelector('input[type=password]')");
        check(remote.equals(session(null,false).getString("origin")),"Private browse changed capture routing");
        JSONObject browseStats=control("stats");
        check(browseStats.getInt("credentialLeaks")==0,"Capture token crossed into browse route");
        check(browseStats.getInt("privateLogins")==1&&browseStats.getInt("privateThumbnails")>0,"Did not browse a saved image through the private origin");
        android.graphics.Bitmap privateScreenshot=ui().takeScreenshot();
        if(privateScreenshot!=null)try(FileOutputStream out=context().openFileOutput("route-private-gallery.png",0)){
            privateScreenshot.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);
        }finally{privateScreenshot.recycle();}
        control("online");
        checkpoint("Private remote browse authenticates and displays a saved thumbnail without changing capture routing");
        result.putString("stream","\nZNOTE_ANDROID_ROUTE_PASS\n");test.finish(Activity.RESULT_OK,result);
    }catch(Throwable e){result.putString("stream","\nZNOTE_ANDROID_ROUTE_FAIL: "+e+"\n");test.finish(Activity.RESULT_CANCELED,result);}}
}
