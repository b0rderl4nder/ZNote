import { saveImage, limitedImage, api, settings, connection,queueRemoteImage } from './client.js';
import { blockedSite } from './site-policy.js';
import {youtubeVideoId} from './youtube-url.js';
import {validateYoutubeResource} from './youtube-formats.js';
import {youtubePlaybackRequest} from './youtube-session.js';
import {startMediaTask, downloadJob, getDownloadJob} from './media-tasks.js';
import {readTaskTabMetadata} from './task-metadata.js';
import {captureSourceKey} from './vendor/capture-source.js';
import {listCaptureReceipts,capturePending} from './capture-receipts.js';
import {requestAt} from './connection-routes.js';
export async function captureJob(id, tabId) {
  return await getDownloadJob(id,tabId) || await api('/api/captures/'+encodeURIComponent(id));
}
async function downloadTask(resource, tab, config) {
  return downloadJob(await startMediaTask(resource,'download',tab.id,config));
}
const assertSiteAllowed = (url, config) => {
  if (blockedSite(url, config)) throw new Error('此网站已停用 ZNote 媒体采集，可在扩展弹窗或设置中恢复');
};
export async function record(operation) {
  await chrome.action.setBadgeText({ text: '…' });
  try {
    const item = await operation();
    if(item.kind==='remote-capture'){await chrome.storage.local.set({lastResult:{ok:true,message:'已加入远程图片采集，可在任务中查看进度',time:Date.now()}});await chrome.action.setBadgeText({text:'…'});return item;}
    if (item.kind === 'download') return item;
    await chrome.storage.local.set({ lastResult: { ok: true, message: item.duplicate ? '此知识库已收录，已补充来源' : '已保存到知识库', itemId: item.id, title:item.group_title||item.title, server:item.connection?.server, time: Date.now() } });
    await chrome.action.setBadgeBackgroundColor({ color: '#5865ce' }); await chrome.action.setBadgeText({ text: '✓' });
    return item;
  } catch (error) {
    await chrome.storage.local.set({ lastResult: { ok: false, message: error.message, time: Date.now() } });
    await chrome.action.setBadgeBackgroundColor({ color: '#af453e' }); await chrome.action.setBadgeText({ text: '!' });
    throw error;
  }
}
export async function collectImage(info, tab, preferOriginal = true) {
  const config = await settings();
  assertSiteAllowed(info.pageUrl || tab?.url, config);
  let candidates = [];
  if (preferOriginal) {
    try { candidates = await chrome.tabs.sendMessage(tab.id, { type: 'image-candidates', srcUrl: info.srcUrl }, { frameId: info.frameId || 0 }); } catch {}
  }
  const urls = [...new Set([...(Array.isArray(candidates) ? candidates.map(c => c.url) : []), info.srcUrl])];
  if(config.saveAction==='download')return downloadTask({id:urls[0],kind:'image',urls,title:info.selectionText||tab.title||'网页图片',source_url:info.pageUrl||tab.url},tab,config);
  const route=await connection(config);
  if(route.remote)return queueRemoteImage(urls,{source_url:info.pageUrl||tab?.url,title:(info.selectionText||tab?.title||'网页图片').slice(0,200)},route);
  let lastError;
  for (const url of urls) {
    let image;
    try { image = await limitedImage(url); } catch (e) { lastError = e; continue; }
    let filename; try { if (/^https?:/i.test(url)) filename = decodeURIComponent(new URL(url).pathname.split('/').pop()); } catch {}
    try {
      return await saveImage(image, { filename: filename || '网页图片.png', title: info.selectionText || filename || tab?.title || '网页图片', image_url: /^https?:/i.test(url) ? url : undefined, source_url: info.pageUrl || tab?.url,
        capture_note: preferOriginal ? (url !== info.srcUrl ? '已从网页提供的高清候选地址采集，未放大或重新编码。' : '未获得可用的更高清版本，已保存当前图片。') : '已保存当前图片。' }, undefined, route);
    } catch (e) { if (e.status !== 415) throw e; lastError = e; }
  }
  throw lastError || new Error('无法读取图片，可改用页面截图');
}
export async function capturePage(tab, region = null) {
  const config=await settings();
  if(config.saveAction!=='download')await connection(config,{localOnly:true});
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (active?.id !== tab.id) throw new Error('当前标签页已经改变，请重新点击截图');
  await chrome.tabs.sendMessage(tab.id,{type:'prepare-page-screenshot'},{frameId:0}).catch(()=>{});
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    let blob = await (await fetch(dataUrl)).blob();
    if (region) blob = await cropScreenshot(blob, region);
    if(config.saveAction==='download'){
      const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
      for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
      const url='data:image/png;base64,'+btoa(binary);
      return downloadTask({id:crypto.randomUUID(),kind:'image',urls:[url],title:`${tab.title||'网页'} · ${region?'区域截图':'截图'}`,source_url:tab.url},tab,config);
    }
    return await saveImage(blob, { title: `${tab.title || '网页'} · ${region?'区域截图':'截图'}`, filename: region?'区域截图.png':'页面截图.png', source_url: tab.url, capture_note: region?'手动框选的页面截图':'当前页面可见区域截图' },undefined,config);
  } finally {await chrome.tabs.sendMessage(tab.id,{type:'restore-page-screenshot'},{frameId:0}).catch(()=>{});}
}
export async function cropScreenshot(blob, region) {
  const { x, y, width, height, viewportWidth, viewportHeight } = region;
  if (![x,y,width,height,viewportWidth,viewportHeight].every(Number.isFinite) || x<0 || y<0 || width<8 || height<8 || viewportWidth<=0 || viewportHeight<=0 || x+width>viewportWidth+1 || y+height>viewportHeight+1) throw Error('截图区域无效，请重新框选');
  const image=await createImageBitmap(blob);
  try {
    const scaleX=image.width/viewportWidth, scaleY=image.height/viewportHeight;
    if(Math.abs(scaleX-scaleY)>0.05)throw Error('页面尺寸已改变，请重新框选');
    const left=Math.round(x*scaleX),top=Math.round(y*scaleY),w=Math.min(image.width-left,Math.round(width*scaleX)),h=Math.min(image.height-top,Math.round(height*scaleY));
    const canvas=new OffscreenCanvas(w,h);canvas.getContext('2d').drawImage(image,left,top,w,h,0,0,w,h);
    return await canvas.convertToBlob({type:'image/png'});
  } finally { image.close(); }
}
export async function captureRegion(tab) {
  const selected=await requestRegion(tab,'select-capture-region');
  return finishCaptureRegion(tab,selected);
}
async function requestRegion(tab,type) {
  const send=()=>chrome.tabs.sendMessage(tab.id,{type},{frameId:0});
  try { return await send(); }
  catch(error) {
    const missing=/Receiving end does not exist|Could not establish connection|message port closed/i.test(error.message);
    if(!missing||!/^https?:/i.test(tab.url||''))throw Error('当前网页无法打开框选截图');
    // Tabs opened before an extension reload can lack the current listener.
    const current=await chrome.tabs.get(tab.id);
    if(current.url!==tab.url)throw Error('页面已切换，请重新点击框选截图');
    try{
      await chrome.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},files:['region-capture.js']});
      return await send();
    }catch{throw Error('当前网页不允许框选截图，请在普通网页中使用');}
  }
}
export async function startCaptureRegion(tab) {
  const result=await requestRegion(tab,'select-capture-region-start');
  if(!result?.ok)throw Error(result?.error||'框选界面未能打开，请刷新网页后重试');
  return {started:true};
}
export async function finishCaptureRegion(tab,selected) {
  if(selected?.cancelled)return {cancelled:true};
  if(!selected?.region)throw Error(selected?.error||'未选择截图区域');
  const current=await chrome.tabs.get(tab.id);
  if(current.url!==selected.source_url)throw Error('页面已切换，请重新框选');
  await chrome.tabs.sendMessage(tab.id,{type:'region-capture-result',message:'正在保存截图…'},{frameId:0}).catch(()=>{});
  try {
    const item=await record(()=>capturePage(current,selected.region));
    if(item.kind!=='download')await chrome.tabs.sendMessage(tab.id,{type:'region-capture-result',message:'区域截图已保存到知识库'},{frameId:0}).catch(()=>{});
    return item;
  } catch(e) {
    await chrome.tabs.sendMessage(tab.id,{type:'region-capture-result',message:e.message||'截图保存失败，可重新框选重试'},{frameId:0}).catch(()=>{});throw e;
  }
}
export async function collectVideo(tab, url = tab.url) {
  const config = await settings();
  assertSiteAllowed(tab?.url, config);
  if(youtubeVideoId(url)&&youtubeVideoId(url)===youtubeVideoId(tab?.url))return collectYoutube(tab,config);
  const preview = await readTaskTabMetadata(tab,url);
  if(config.saveAction==='download')return downloadTask({id:url,kind:'work',text:url,title:preview.title||'作品视频',thumbnail:preview.thumbnail,source_url:url,videoOnly:true},tab,config);
  try {
    const job = await api('/api/imports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, request_id:'clipper-video-'+crypto.randomUUID(), collection_id: config.collection_id || null, tags: config.tags.split(/[,，]/).map(t => t.trim()).filter(Boolean) }) },config,preview);
    // The server owns long downloads; closing the popup or suspending the worker is safe.
    await chrome.storage.local.set({ lastImport: { id: job.id, server: job.connection?.server||serverUrlForJob(config.server), kind:job.connection?.kind||'imports', title:job.title, source:job.source_url } });
    return job;
  } catch (e) {
    await chrome.storage.local.set({ lastResult: { ok: false, message: e.message, time: Date.now() } });
    await chrome.action.setBadgeText({ text: '!' }); throw e;
  }
}
export async function collectGallery(tab, text = tab?.url, { dedupe = false, browserHtml = '', browserPost = null, browserHint = null, repeat, previousId } = {}) {
  try {
    const config = await settings();
    const value = String(text || '').trim();
    if (!value) throw new Error('请粘贴作品链接或先打开作品页面');
    const source = value.match(/https?:\/\/[^\s<>"\u200b]+/i)?.[0] || value;
    assertSiteAllowed(source, config);
    if(youtubeVideoId(source)&&youtubeVideoId(source)===youtubeVideoId(tab?.url))return collectYoutube(tab,config);
    const route=repeat&&config.saveAction==='save'?await connection(config):config;
    if(repeat==='check'&&config.saveAction==='save'&&!route.remote){
      const params=new URLSearchParams({source});
      if(config.collection_id)params.set('collection_id',config.collection_id);
      const {job}=await requestAt(route,'/api/captures?'+params);
      if(job?.repeat_required)return job;
    }
    if(!route.remote&&!browserPost&&!browserHint&&tab?.id&&/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[\w]+\/status\/\d+(?:[/?#]|$)/i.test(source)){
      const id=source.match(/\/status\/(\d+)/)?.[1],tabs=await chrome.tabs.query({url:['https://*.x.com/*','https://*.twitter.com/*']});
      const candidates=[tab,...tabs.filter(t=>t.id!==tab.id&&t.url?.match(/\/status\/(\d+)/)?.[1]===id)];let pageError;
      for(const candidate of candidates){
        const result=await chrome.tabs.sendMessage(candidate.id,{type:'x-post-page',url:source},{frameId:0}).catch(()=>null);
        if(result?.ok&&result.browserPost){browserPost=result.browserPost;browserHint=null;break;}
        if(result?.error)pageError=result.error;
        if(result?.browserHint)browserHint=result.browserHint;
      }
      if(!browserPost&&!browserHint&&pageError&&repeat!=='resume')throw Error(pageError);
    }
    if (!route.remote && !browserHtml && tab?.id && /^https:\/\/www\.xiaohongshu\.com\/(?:explore|discovery\/item)\/[a-f\d]+(?:[/?#]|$)/i.test(source)) {
      // Reuse the logged-in page's complete work data for the popup and link
      // entry as well as the per-post button. Server-only HTML can be gated.
      const result = await chrome.tabs.sendMessage(tab.id, { type: 'post-capture-page', url: source }, { frameId: 0 }).catch(() => null);
      if (result?.ok) browserHtml = result.pageHtml || '';
    }
    const preview = await readTaskTabMetadata(tab,source);
    const sourceKey=captureSourceKey(source)||source;
    if(config.saveAction==='download')return downloadTask({id:sourceKey,kind:'work',text:value,browserHtml,browserPost,browserHint,title:preview.title||'网页作品',thumbnail:preview.thumbnail,source_url:source},tab,config);
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([sourceKey,config.collection_id||null])));
    const workId='clipper-work-v3-'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    return await navigator.locks.request(workId,async()=>{
    const requestId=repeat==='restart'?'clipper-repeat-'+crypto.randomUUID():workId;
    if(repeat&&route.remote) {
      const {jobs}=await requestAt(route,'/api/captures');
      const matching=(jobs||[]).filter(row=>captureSourceKey(row.source_url)===sourceKey&&(row.collection_id||null)===(config.collection_id||null));
      const active=matching.find(row=>capturePending(row.status));
      const prior=repeat==='check'?active||matching[0]:matching.find(row=>row.id===previousId);
      if(repeat!=='check'&&!prior)throw Error('原采集记录已失效，请重新确认来源和知识库');
      if(prior&&(repeat==='check'||repeat==='restart'&&(active||prior.status!=='completed'))){
        const job=active||prior,ref={server:route.server,kind:'captures',time:Date.now()};
        await chrome.storage.local.set({['captureRoute:captures:'+job.id]:ref});
        return {...job,repeat_required:true};
      }
      if(repeat==='resume'){
        const ref={server:route.server,kind:'captures',time:Date.now()};
        await chrome.storage.local.set({['captureRoute:captures:'+prior.id]:ref});
        if(active||prior.status!=='failed')return active||prior;
        return api('/api/captures/'+prior.id+'/retry',{method:'POST'},config);
      }
    }
    const existing=!repeat&&(await listCaptureReceipts()).find(row=>row.kind==='captures'&&row.jobId&&['running','queued'].includes(row.state)
      &&(row.collection_id||null)===(config.collection_id||null)&&captureSourceKey(row.source)===sourceKey);
    if(existing){
      try{return await api('/api/captures/'+existing.jobId,{},config);}
      catch(error){
        if(error.status!==404)return {id:existing.jobId,status:existing.state,message:existing.message};
      }
    }
    let job = await api('/api/captures', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: value,
        image_mode: 'group',
        ...(['original','compress'].includes(config.largeImageDefault) ? { image_size_mode:config.largeImageDefault } : {}),
        collection_id: config.collection_id || null,
        tags: config.tags.split(/[,，]/).map(t => t.trim()).filter(Boolean),
        request_id: requestId,
        ...(repeat?{repeat,previous_id:previousId}:{}),
        ...(browserHtml ? { browser_html: browserHtml } : {}),
        ...(browserPost ? { browser_post: browserPost } : {}),
        ...(browserHint ? { browser_hint: browserHint } : {}),
      }),
    },route,preview);
    if(job.repeat_required)return job;
    if (dedupe && job.status === 'failed') {
      try {job=await api(`/api/captures/${job.id}/retry`,{method:'POST'},config);}
      catch(error){if(error.status!==409)throw error;job=await api(`/api/captures/${job.id}`,{},config);}
    }
    await chrome.storage.local.set({ lastCapture: { id: job.id, server: job.connection?.server||serverUrlForJob(config.server), kind:'captures', title:job.title, source:job.source_url||source, time: Date.now() } });
    return job;
    });
  } catch (e) {
    await chrome.storage.local.set({ lastResult: { ok: false, message: e.message, time: Date.now() } });
    await chrome.action.setBadgeText({ text: '!' });
    throw e;
  }
}
const serverUrlForJob = value => value.replace(/\/$/, '');
export async function collectYoutube(tab,config) {
  const current=await chrome.tabs.get(tab.id);
  if(youtubeVideoId(current.url)!==youtubeVideoId(tab.url))throw Error('页面已切换，请重新采集当前视频');
  const result=await chrome.tabs.sendMessage(tab.id,{type:'youtube-current-video',url:current.url,request:await youtubePlaybackRequest(tab.id,current.url)},{frameId:0}).catch(()=>null);
  if(!result?.ok)throw Error(result?.error||'请重新加载扩展并刷新 YouTube 页面，然后播放当前视频再采集');
  const resource=validateYoutubeResource(result.resource,current.url);
  const task=await startMediaTask(resource,config.saveAction==='download'?'download':'save',tab.id,config);
  return downloadJob(task);
}
