import{portalAppearanceScript,portalAppearanceCss}from'./portal-appearance.js';
export const portalHtml=`<!doctype html><html lang="zh-CN"><head><meta name="znote-app" content="remote-capture"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ZNote · 远程采集</title><link rel="icon" href="/themes/glitch/icon.svg?v=10"><script src="/portal.js"></script><link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/themes/glitch/fragments.css?v=9"></head><body><main><header class="portal-header"><span class="logo">Z</span><div><h1>ZNote</h1><p>远程采集</p></div><span id="online" role="status"></span><button id="appearance" type="button" class="secondary" aria-label="切换界面风格">建筑故障</button></header><form id="login" class="signal-surface" hidden><h2>授权远程采集</h2><p class="pair-info">此入口用于外出时提交作品链接。首次使用或授权失效时，需要开发机生成的一次性连接码。</p><label>设备连接码<input id="code" type="password" autocomplete="one-time-code" required placeholder="输入开发机生成的一次性连接码"></label><button class="signal-button">连接设备</button></form><section id="workspace" hidden><section class="signal-surface browser-tools"><div class="heading"><h2>浏览器备用连接</h2></div><button type="button" class="signal-button" data-znote-connect data-znote-remote-connect>连接浏览器扩展备用</button><p id="znote-connect-status" role="status">本机可达时优先直连，外出时用此入口采集链接。</p></section>
<form id="capture" class="signal-surface">
  <div class="heading">
    <h2>保存一个作品</h2>
    <label class="favorite"><input type="checkbox" id="favorite">加入收藏</label>
  </div>
  <label>分享文字或链接<textarea id="text" rows="4" required placeholder="粘贴作品的完整分享文字或链接"></textarea></label>
  <label>保存到<select id="library"><option value="">未分类</option></select></label>
  <label>保存方式<select id="mode"><option value="group">图片组 · 正文存备注</option><option value="note">图文笔记</option></select></label>
  <label>备注（选填）<textarea id="remark" rows="2" maxlength="2000" placeholder="写下想法，保留原文"></textarea></label>
  <button class="signal-button">提交采集</button>
  <p id="capture-error" role="alert" hidden></p>
</form>
<section class="signal-surface"><div class="heading"><h2>最近任务</h2><button id="refresh" class="secondary">刷新</button></div><div id="jobs"></div></section></section><p id="status" role="status" aria-live="polite">正在检查远程采集连接…</p><button type="button" class="secondary" id="retry-connection" hidden>重新连接</button><footer>资源保存在你的开发机 · 离线任务等待开发机上线</footer></main><script src="/themes/glitch/motion.js?v=9" defer></script></body></html>`;
export const portalCss=`:root{color-scheme:dark;font:15px/1.6 system-ui,'Microsoft YaHei',sans-serif;background:#111722;color:#e7edf5}*{box-sizing:border-box}body{margin:0}main{width:min(100% - 32px,600px);margin:40px auto}header{display:flex;align-items:center;gap:14px;margin-bottom:32px}.logo{display:grid;place-items:center;width:46px;height:46px;border:1px solid #46566e;border-radius:15px;background:#233c60;font-size:30px;font-style:italic;font-weight:700}h1{font-size:22px;line-height:1;margin:0}header p{color:#a4b2c6;margin:5px 0 0;font-size:12px}#online{margin-left:auto;color:#a4b2c6;font-size:12px}h2{font-size:17px;margin:0 0 20px}form,section>section{padding:24px;border:1px solid #344156;border-radius:18px;background:#1b2432;margin-bottom:20px}.pair-info{font-size:13px;line-height:1.65;margin:0 0 16px}label{display:grid;gap:8px;margin:16px 0;color:#b3bfd0;font-size:13px}input,select,textarea,button{font:inherit;border-radius:10px;border:1px solid #45556d;padding:12px;color:#e7edf5;background:#141d2a;width:100%;min-width:0}textarea{resize:vertical}button{cursor:pointer;background:#2563eb;border-color:#5287f4;font-weight:600;margin-top:8px;min-height:44px}button:disabled{opacity:.5;cursor:wait}.secondary{background:transparent;width:auto;font-size:12px;min-height:34px;padding:5px 12px;margin:0}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #86b4ff;outline-offset:3px}.heading{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}.heading h2{margin:0}.job{border-top:1px solid #344156;padding:16px 0;overflow-wrap:anywhere}.job:first-child{border:0}.job .secondary{margin-left:10px}.job strong{font-size:14px}.job p{font-size:12px;color:#afbdd0;margin:6px 0}.job[data-state=failed] p,#status{color:#edbf93}a{font-size:12px;color:#b1ceff}footer{color:#97a8bf;font-size:11px;text-align:center;margin:22px 0}[hidden]{display:none!important}@media(max-width:420px){main{margin:24px auto}form,section>section{padding:20px}}
#capture .heading{flex-wrap:wrap;gap:4px 10px;margin-block:-8px}
#capture .favorite{display:flex;align-items:center;min-height:44px;margin:0;cursor:pointer}
#favorite{width:18px;height:18px;flex-shrink:0;accent-color:#2563eb;margin:0;padding:0;cursor:pointer}
#capture-error{margin:10px 0 0;font-size:13px;overflow-wrap:anywhere}
`+portalAppearanceCss;
export const portalScript=portalAppearanceScript+`document.addEventListener('DOMContentLoaded',()=>{const $=id=>document.getElementById(id);const replace=(node,...children)=>{while(node.firstChild)node.removeChild(node.firstChild);for(const child of children)node.appendChild(child);};let loading=false,trackedJob="",pages=1;
function needPairing(){$('login').hidden=false;$('workspace').hidden=true;$('online').textContent='未授权';$('retry-connection').hidden=true;}
async function api(path,method='GET',body){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
    const response=await fetch(path,{method,signal:controller.signal,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    if(response.status===401)needPairing();
    const value=await response.json();
    if(!response.ok){const error=new Error(value.error||'请求失败');error.status=response.status;throw error;}
    return value;
  }catch(error){if(error.name==='AbortError'||error instanceof TypeError)throw new Error('远程采集暂时连不上，请检查网络后重试。');throw error;}
  finally{clearTimeout(timer);}
}async function history(){
  const map=new Map();let next=0;
  for(let i=0;i<pages;i++){const result=await api(next?"/api/captures?offset="+next:"/api/captures");for(const job of result.jobs)map.set(job.id,job);next=result.next;if(!next)break;}
  return {jobs:[...map.values()],next};
}async function refresh(){if(loading)return;loading=true;$('retry-connection').hidden=true;
  if($('workspace').hidden)$('status').textContent='正在检查远程采集连接…';
  try{const [collections,{jobs,next},state]=await Promise.all([api('/api/collections'),history(),api('/api/relay/status')]);const selected=$('library').value;replace($('library'),new Option('未分类',''),...collections.map(c=>new Option(c.name,c.id)));if([...$('library').options].some(o=>o.value===selected))$('library').value=selected;$('online').textContent=state.online?'开发机在线':'等待开发机上线';if($('workspace').hidden||!$('retry-connection').hidden||$('status').dataset.connection==='error')$('status').textContent='';
    delete $('status').dataset.connection;$('login').hidden=true;$('workspace').hidden=false;replace($('jobs'));for(const job of jobs){const card=document.createElement('article');card.className='job';card.dataset.state=job.status;const title=document.createElement('strong'),message=document.createElement('p'),source=document.createElement('a');title.textContent=job.title;message.textContent=job.message;source.href=job.source_url;source.textContent='查看来源 ↗';source.target='_blank';source.rel='noreferrer';card.append(title,message,source);if(job.status==='failed'){const retry=document.createElement('button');retry.className='secondary';retry.textContent='重试';retry.onclick=async()=>{retry.disabled=true;try{await api('/api/captures/'+job.id+'/retry','POST',{});trackedJob=job.id;await refresh();}catch(e){$('status').textContent=e.message;}finally{retry.disabled=false;}};card.append(retry);}
    if(['failed','completed'].includes(job.status)){
      const remove=document.createElement('button');remove.className='secondary';remove.textContent='移除记录';
      remove.onclick=async()=>{if(!confirm('只移除远程记录，已入库内容会保留。继续吗？'))return;remove.disabled=true;
        try{await api('/api/captures/'+job.id,'DELETE');await refresh();}catch(e){$('status').textContent=e.message;}finally{remove.disabled=false;}};
      card.append(remove);
    }
    $('jobs').append(card);}
    if(next){const more=document.createElement('button');more.textContent='显示更早的记录';more.onclick=()=>{if(!loading){pages++;refresh();}};$('jobs').append(more);}
    if(!jobs.length)$('jobs').textContent='还没有采集任务';if(trackedJob){const current=jobs.find(j=>j.id===trackedJob);if(current)$('status').textContent=current.message;}}
  catch(e){$('status').dataset.connection='error';$('status').textContent=e.message;
    $('retry-connection').hidden=e.status===401||!$('login').hidden;}
  finally{loading=false;}
}$('login').onsubmit=async e=>{e.preventDefault();const b=$('login').querySelector('button');b.disabled=true;try{await api('/api/auth/login','POST',{password:$('code').value});$('code').value='';$('status').textContent='';await refresh();}catch(e){$('status').textContent=e.message;}finally{b.disabled=false;}};
let previousInput='',requestId='';
$('capture').onsubmit=async e=>{
  e.preventDefault();
  const controls=Array.from($('capture').elements);
  const remark=$('remark').value.trim(),favorite=$('favorite').checked;
  const input={text:$('text').value,collection_id:$('library').value||null,image_mode:$('mode').value,
    ...(favorite?{favorite:true}:{}),...(remark?{remark}:{})};
  // Reuse the request ID if the previous receipt was lost and nothing changed.
  const fingerprint=JSON.stringify(input);
  if(previousInput!==fingerprint){
    requestId='portal:'+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
    previousInput=fingerprint;
  }
  const error=$('capture-error');
  error.hidden=true;
  controls.forEach(control=>{control.disabled=true;});
  try{
    const job=await api(favorite||remark?'/api/captures/annotated':'/api/captures','POST',{...input,request_id:requestId});
    trackedJob=job.id;
    $('status').textContent=job.message;
    $('text').value='';$('remark').value='';$('favorite').checked=false;
    previousInput='';requestId='';
    await refresh();
  }catch(e){
    if(e.status===401)$('status').textContent=e.message;
    else{
      error.textContent=e.status===404&&(favorite||remark)?'请更新远程收件箱，当前版本无法保存收藏和备注':e.message;
      error.hidden=false;
    }
  }finally{controls.forEach(control=>{control.disabled=false;});}
};
document.querySelector('[data-znote-remote-connect]').onclick=()=>{$('znote-connect-status').textContent='请先安装或重新加载 ZNote 网页采集扩展，再刷新本页';};$('refresh').onclick=refresh;$('retry-connection').onclick=refresh;refresh();const poll=setInterval(()=>{if(!document.hidden&&!$('workspace').hidden)refresh();},10000);window.addEventListener('pagehide',()=>clearInterval(poll),{once:true});},{once:true});`;
