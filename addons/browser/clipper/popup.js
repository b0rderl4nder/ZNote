import { settings, serverUrl, api, connection } from './client.js';
import { listCaptureReceipts, captureReceiptSource, captureSnapshot, updateCaptureReceipt } from './capture-receipts.js';
import { siteControlState, toggleSiteBlock } from './site-policy.js';
import { pluginShell } from './ui/panel.js';
import { taskPreviews } from './task-preview.js';
import {captureRow, taskFeed, liveTask} from './task-list.js';
import {captureHistoryReader} from './capture-history.js';
const historyReader=captureHistoryReader();
const $ = id => document.getElementById(id), selectPanel = pluginShell();
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let config=await settings(),siteState,galleryBusy=false;
const renderTaskPreview = taskPreviews(() => config);
$('page-title').textContent = tab?.title || '当前页面';
function renderMode(){
  const download=config.saveAction==='download';
  document.querySelector('.destination-row').hidden=download;$('connection-state').hidden=download;
  $('current-capture').firstElementChild.textContent=download?'下载当前作品':'采集当前作品';
  $('gallery-capture').textContent=download?'获取图组并下载':'获取图组并保存';
  $('article').textContent=download?'下载正文':'保存正文';
}
renderMode();
if (/^https?:/i.test(tab?.url || '')) $('gallery-link').value = tab.url;
function renderSite() {
  siteState = siteControlState(tab?.url, config);
  for(const node of [$('page-entry'),$('current-capture'),document.querySelector('.quick-tools')]) node.hidden=!siteState.supported;
  $('page-blocked').hidden = siteState.supported;
  document.querySelector('.more-tools').hidden = !siteState.supported;
  document.querySelector('.site-control').hidden = !siteState.supported;
  if (!siteState.supported) document.querySelector('.link-capture').open = true;
  $('site-name').textContent = (() => { try { return new URL(tab.url).host; } catch { return '当前页面不支持'; } })();
  for (const id of ['discover','video','current-capture']) $(id).disabled = !siteState.supported || siteState.blocked || (id === 'current-capture' && galleryBusy);
  for (const id of ['capture','capture-region','article']) $(id).disabled = !siteState.supported;
  $('gallery-capture').disabled = galleryBusy || (siteState.supported && siteState.blocked && !siteState.automatic);
  $('site-toggle').disabled = !siteState.supported || siteState.automatic;
  $('site-toggle').setAttribute('aria-pressed', String(siteState.blocked));
  $('site-toggle').textContent = !siteState.supported ? '不适用于此页面' : siteState.automatic ? '自动停用' : siteState.blocked ? (siteState.direct.length ? '恢复此网址' : '管理黑名单') : '禁用此网址';
  $('site-status').textContent = !siteState.supported ? '仅支持 HTTP(S) 网页' : siteState.automatic ? '知识库页面自动停用嗅探' : siteState.blocked ? '本站预览与嗅探已停用' : '本站采集已开启';
}
renderSite();
$('site-toggle').onclick = async () => {
  if (siteState.blocked && !siteState.direct.length) return chrome.runtime.openOptionsPage();
  try { const next = toggleSiteBlock(tab.url, config); await chrome.storage.local.set({blockedSites:next.blockedSites}); config = await settings(); renderSite(); }
  catch (error) { $('site-status').textContent = error.message; }
};
async function connect() {
  if(config.saveAction==='download')return;
  $('destination').disabled = true; $('connection-retry').hidden = true;
  if (!config.token&&!config.remoteToken) { $('connection-state').textContent = '尚未连接知识库，预览与下载仍可使用'; return; }
  $('connection-state').textContent = '正在读取知识库…';
  try {
    const collections = await api('/api/collections', {signal:AbortSignal.timeout(8000)}, config);
    $('destination').replaceChildren(new Option('未分类',''), ...collections.map(c => new Option(c.display_name || c.name, c.id)));
    if (config.collection_id && !collections.some(c => c.id === config.collection_id)) {const missing=new Option('原知识库已删除，请重新选择',config.collection_id);missing.disabled=true;$('destination').append(missing);$('destination').value=config.collection_id;throw Error('原目标知识库已删除，请重新选择');}
    $('destination').value = config.collection_id; $('connection-state').textContent = config.remoteToken?((await connection(config)).remote?'Cloudflare 备用 · 链接采集' : ''):'';
  } catch (error) { $('connection-state').textContent = error.message; $('connection-retry').hidden = false; }
  finally { $('destination').disabled = $('destination').options.length <= 1 && !!$('connection-state').textContent; }
}
$('destination').onchange = async () => {
  const previous = config.collection_id;
  try { await chrome.storage.local.set({collection_id:$('destination').value}); config = await settings(); $('connection-state').textContent = ''; }
  catch (error) { $('destination').value = previous; $('connection-state').textContent = error.message; }
};
$('connection-retry').onclick = async () => { config=await settings(); await connect(); };
connect();

function showFeedback(message, error=false) {
  const feedback=$('task-feedback');
  feedback.textContent=message;
  feedback.dataset.error=String(error);
  feedback.hidden=!message;
}
async function message(type, extra={}) {
  const result=await chrome.runtime.sendMessage({type,tabId:tab?.id,...extra});
  if(!result?.ok)throw Error(result?.error||'操作失败，请重试');
  return result;
}
async function submit(type, button, extra={}) {
  if(galleryBusy)return;
  galleryBusy=true;
  button.disabled=true;
  const work=type==='gallery', errorLine=$('region-error');
  errorLine.hidden=true;
  if(!work){
    selectPanel('tasks-panel');
    showFeedback(type==='capture'?'正在保存截图…':'正在提交…');
  }
  try{
    let result=await message(type,work?{...extra,repeat:'check'}:extra);
    while(result.job?.repeat_required){
      const choice=await globalThis.ZNoteConfirmRepeat(result.job);
      if(!choice)return;
      if(choice==='view')break;
      result=await message(type,{...extra,repeat:choice,previousId:result.job.id});
    }
    selectPanel('tasks-panel');
    showFeedback(result.job?.kind==='pixiv'?result.job.message:'');
  }catch(error){
    if(work){errorLine.textContent=error.message;errorLine.hidden=false;}
    else showFeedback(error.message,true);
  }
  finally{
    galleryBusy=false;
    renderSite();
    refreshTasks(true);
  }
}
$('current-capture').onclick=()=>submit('gallery',$('current-capture'),{text:tab?.url||''});
$('gallery-capture').onclick=()=>submit('gallery',$('gallery-capture'),{text:$('gallery-link').value.trim()});
$('video').onclick=()=>submit('video',$('video'));
$('capture').onclick=()=>submit('capture',$('capture'));
$('discover').onclick=async()=>{
  try{await message('open-panel');window.close();}
  catch(error){$('region-error').textContent=error.message;$('region-error').hidden=false;}
};
$('article').onclick=()=>{chrome.tabs.create({url:chrome.runtime.getURL('article.html')+'?tab='+tab.id});window.close();};
$('capture-region').onclick=async()=>{
  const button=$('capture-region'),error=$('region-error');
  button.disabled=true;error.hidden=true;
  try{await message('capture-region-start');window.close();}
  catch(failure){error.textContent=failure.message;error.hidden=false;}
  finally{renderSite();}
};

const cards=new Map();
let taskPage=0, rows=[], serverRows=[], lastHistory=0, busy=false, rerun=false;
const cached=new Map();
function renderProgress(card,row){
  const block=card.querySelector('.task-progress');
  const {saved,expected}=row.progress||{};
  block.hidden=!(expected>0&&['running','saving','queued'].includes(row.state));
  if(block.hidden)return;
  const confirmed=Math.min(expected,Math.max(0,saved||0)), percent=Math.round(100*confirmed/expected);
  const track=block.querySelector('[role=progressbar]');
  track.setAttribute('aria-valuemax',expected);
  track.setAttribute('aria-valuenow',confirmed);
  track.setAttribute('aria-valuetext',confirmed+' / '+expected);
  track.firstElementChild.style.width=100*confirmed/expected+'%';
  block.lastElementChild.textContent=confirmed+' / '+expected+' · '+percent+'%';
}
function taskCard(row){
  let card=cards.get(row.key);
  if(!card){
    card=document.createElement('article');
    card.className='task-card';
    card.innerHTML='<strong></strong><p class="task-message"></p><div class="task-progress" hidden><div class="progress-track" role="progressbar" aria-label="已保存的媒体" aria-valuemin="0"><div></div></div><span></span></div><div class="task-actions"></div>';
    cards.set(row.key,card);
  }
  card.id=row.slot||'';
  card.dataset.state=row.state==='rejected'?'failed':row.state;
  card.dataset.taskKind=row.kind;
  card.dataset.taskKey=row.key;
  const label=({imports:'平台视频',media:row.operation==='save'?'媒体采集':'浏览器下载',result:'最近结果'})[row.kind]||'作品采集';
  card.firstElementChild.textContent=label;
  const detail=card.querySelector('.task-message');
  detail.textContent=row.message||({submitting:'尚未确认提交结果，可稍后查看',pending:'暂时无法查询进度'})[row.state]||'';
  renderTaskPreview(card,{...row,type:label,server:row.remote?config.server:row.server});
  renderProgress(card,row);
  const actions=card.querySelector('.task-actions');
  const change=JSON.stringify([row.state,row.itemId,row.source,row.jobId,row.kind,row.routeKind]);
  if(actions.dataset.change!==change){
    actions.dataset.change=change;
    actions.replaceChildren();
    const itemId=row.itemId, source=captureReceiptSource(row.source);
    if(itemId||source){
      const link=document.createElement('a');
      link.target='_blank';link.rel='noreferrer';
      if(!itemId)link.className='task-source';
      link.href=itemId?serverUrl(config.server)+'/#item/'+encodeURIComponent(itemId):source;
      link.textContent=itemId?'查看入库内容 ↗':'打开来源 ↗';
      actions.append(link);
    }
    const retry=row.jobId&&['failed','cancelled'].includes(row.state);
    const cancel=row.kind==='imports'&&!row.remote&&row.routeKind!=='captures'&&['queued','running'].includes(row.state);
    if(retry||cancel){
      const button=document.createElement('button');
      button.textContent=retry?'重试任务':'取消视频采集';
      button.onclick=async()=>{
        button.disabled=true;
        try{
          const path='/api/'+row.kind+'/'+encodeURIComponent(row.jobId);
          const result=await api(path+(retry?'/retry':''),{method:retry?'POST':'DELETE'},config);
          if(result.id===row.jobId)cached.set(row.jobId,{job:result,fetched:Date.now()});
          refreshTasks(true);
        }catch(error){showFeedback(error.message,true);}
        finally{button.disabled=false;}
      };
      actions.append(button);
    }
  }
  return card;
}
function paint(){
  const count=rows.filter(row=>liveTask(row.state)).length;
  $('task-count').textContent=count;
  $('task-count').hidden=!count;
  $('tasks-empty').hidden=rows.length>0||!$('task-feedback').hidden;
  const pages=Math.max(1,Math.ceil(rows.length/15));
  taskPage=Math.min(taskPage,pages-1);
  $('task-pages').hidden=pages<2;
  $('task-prev').disabled=taskPage===0;
  $('task-next').disabled=taskPage===pages-1;
  $('task-page-count').textContent='第 '+(taskPage+1)+' / '+pages+' 页 · '+rows.length+' 条记录';
  const feed=$('previous-capture-list');
  const visible=rows.slice(taskPage*15,(taskPage+1)*15);
  const keys=new Set(visible.map(row=>row.key));
  for(const [key,card] of cards)if(!keys.has(key)){card.remove();cards.delete(key);}
  for(const [index,row] of visible.entries()){
    const card=taskCard(row);
    if(feed.children[index]!==card)feed.insertBefore(card,feed.children[index]||null);
  }
}

async function readServerHistory(now,force) {
  if(!config.token||(!force&&now-lastHistory<15000))return;
  lastHistory=now;
  const route={...config,remote:false};
  const paths=[['captures'],['imports']];
  const request=path=>api(path,{signal:AbortSignal.timeout(4500)},route);
  const results=await Promise.allSettled([historyReader(request,route.server),request('/api/imports')]);
  serverRows=results.flatMap((result,index)=>{
    const kind=paths[index][0];
    if(result.status!=='fulfilled')return serverRows.filter(row=>row.kind===kind);
    return (result.value.jobs||[]).map(job=>({...captureRow(kind,job),server:route.server}));
  });
}

function buildRows(local,session){
  const entries=new Map(serverRows.map(row=>[row.key,row]));
  for(const receipt of local.captureReceipts||[]){
    const key=receipt.jobId||receipt.key, current=entries.get(key);
    const {state,title,message,progress,itemId}=receipt;
    const newer=!current||!receipt.jobId||receipt.checkedAt>=lastHistory;
    entries.set(key,{...receipt,...current,key,
      ...(newer?{state,title,message,progress,itemId}:{}),
      sourceTitle:receipt.sourceTitle,thumbnail:receipt.thumbnail,
      activity:current?.activity||receipt.activity||receipt.created_at||0});
  }
  for(const [kind,ref,slot] of [['captures',local.lastCapture,'gallery-task'],['imports',local.lastImport,'video-task']]){
    if(!ref?.id)continue;
    entries.set(ref.id,{key:ref.id,jobId:ref.id,kind,state:'pending',activity:ref.time||0,
      title:ref.title,source:ref.source,server:ref.server,routeKind:ref.kind,...entries.get(ref.id),slot});
  }
  for(const [id,prior] of entries){
    const row=cached.get(id);
    if(!row?.job||row.fetched<lastHistory&&serverRows.some(value=>value.key===id)) continue;
    if(row.job.status==='removed'&&prior.state==='completed')continue;
    entries.set(id,captureRow(prior.kind,row.job,prior));
  }
  for(const media of [...(local.mediaHistory||[]),...session]){
    entries.set(media.id,{...media,key:media.id,kind:'media',resourceKind:media.resourceKind,state:media.status==='complete'?'completed':media.status,
      operation:media.action,activity:media.updated||0});
  }
  const result=local.lastResult;
  if(result&&!entries.has(result.id))
    entries.set('last-result',{...result,key:'last-result',kind:'result',slot:'last-task',state:result.ok?'completed':'failed',activity:result.time||0});
  return taskFeed([...entries.values()]);
}

async function refreshTasks(force=false){
  if($('tasks-panel').hidden)return;
  if(busy){rerun ||= force;return;}
  busy=true;
  try{
    const local=await chrome.storage.local.get(['lastResult','lastCapture','lastImport','captureReceipts','mediaHistory']);
    const session=Object.values((await chrome.storage.session.get('mediaTasks')).mediaTasks||{});
    const render=()=>{rows=buildRows(local,session);paint();};
    render();
    const now=Date.now();
    await readServerHistory(now,force);
    render();
    const due=rows.filter(row=>row.jobId&&(liveTask(row.state)||row.state==='pending')
      && (force||now-(cached.get(row.jobId)?.fetched||0)>=2000))
      .sort((a,b)=>(cached.get(a.jobId)?.fetched||0)-(cached.get(b.jobId)?.fetched||0)).slice(0,8);
    await Promise.allSettled(due.map(async row=>{
      try{
        const job=await api('/api/'+row.kind+'/'+encodeURIComponent(row.jobId),{signal:AbortSignal.timeout(3500)},config);
        cached.set(row.jobId,{job,fetched:Date.now()});
        for(const receipt of local.captureReceipts||[]){
          if(receipt.jobId===job.id&&['queued','running','saving'].includes(receipt.state))
            await updateCaptureReceipt(receipt.key,captureSnapshot(job));
        }
      }catch(error){
        cached.set(row.jobId,{job:error.status===404?{id:row.jobId,status:'removed',message:'任务记录已清除，可打开原网页重新采集'}:cached.get(row.jobId)?.job,
          fetched:Date.now()});
      }
    }));
    render();
  }finally{
    busy=false;
    if(rerun){rerun=false;void refreshTasks(true);}
  }
}
const taskRecords=await listCaptureReceipts();
const browserTasks=Object.values((await chrome.storage.session.get('mediaTasks')).mediaTasks||{});
if(taskRecords.some(row=>['queued','running','saving'].includes(row.state))||browserTasks.some(row=>liveTask(row.status)))selectPanel('tasks-panel');
void refreshTasks(true);
const poll=setInterval(()=>void refreshTasks(),2200);
window.addEventListener('pagehide',()=>clearInterval(poll),{once:true});
chrome.storage.onChanged.addListener((changes,area)=>{
  if((area==='local'&&['lastCapture','lastImport','lastResult','captureReceipts','mediaHistory'].some(key=>key in changes))
    ||(area==='session'&&changes.mediaTasks))void refreshTasks();
  if(area==='local'&&changes.saveAction)settings().then(value=>{config=value;renderMode();connect();});
});
document.querySelector('[data-panel-tabs]').addEventListener('panel-change',e=>{if(e.detail==='tasks-panel')void refreshTasks();});
for(const [id,step] of [['task-prev',-1],['task-next',1]])$(id).onclick=()=>{
  taskPage+=step;paint();$('task-help').scrollIntoView({block:'nearest'});
};

for(const [id,key] of [['quick-hover','hover'],['quick-dock','dock']]){
  $(id).checked=config[key]!==false;$(id).onchange=async()=>{try{await chrome.storage.local.set({[key]:$(id).checked});config=await settings();$('plugin-status').textContent='已保存，当前网页同步生效';}catch(e){$(id).checked=config[key]!==false;$('plugin-status').textContent=e.message;}};
}
$('settings').onclick=()=>chrome.runtime.openOptionsPage();
$('library-open').onclick=async()=>chrome.tabs.create({url:serverUrl((await connection(config)).server)});
document.body.dataset.ready='true';
