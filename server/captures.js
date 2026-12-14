import {MAX_ITEM_TAGS,MAX_TAG_LENGTH} from '../shared/tag-limits.js';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { sharedUrls } from '../shared/share-input.js';
import { youtubeVideoUrl } from '../shared/youtube.js';
import { markdownImages, replaceMarkdownImages } from '../shared/markdown-images.js';
import { videoDetails } from '../shared/video-details.js';
import { fetchRemoteImage } from './remote-images.js';
import { fetchCapturePage, extractCapturePage, fetchEhImageCandidates } from './capture-page.js';
import {confirmXCaptureHint,extractBrowserXPost,parseXCaptureHint} from './capture-x.js';
import {ehSite,ehPolicy} from './capture-eh-policy.js';
import { downloadVideo } from './imports.js';
import { downloadCaptureVideo,downloadCaptureBgm } from './capture-video.js';
import {douyinWork,renderDouyinCapture,hasCaptureResources} from './capture-browser.js';
import {MAX_CAPTURE_GROUP_IMAGES,MAX_CAPTURE_NOTE_IMAGES} from '../shared/capture-limits.js';
import {jlijiSet} from './capture-gallery.js';
import {pixivCapturePlan} from '../shared/pixiv-capture.js';
import {normalizeRemoteImage} from '../shared/remote-image.js';
import {captureSourceKey} from '../shared/source-identity.js';
import {captureOptions} from '../shared/capture-options.js';
import {captureFields,sameAnnotations} from './capture-annotations.js';
import {captureStore} from './capture-store.js';
const fail = (status, message) => Object.assign(Error(message), { status });
const stableId = value => { const h=createHash('sha256').update(value).digest('hex'); return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`; };
export const captureInput = z.object({ text: z.string().trim().min(1).max(16000), image_mode:z.enum(["group","note"]).optional(), image_size_mode:z.enum(['original','compress']).optional(), collection_id: z.string().nullable().default(null), tags: z.array(z.string().trim().min(1).max(MAX_TAG_LENGTH)).max(20).default([]), request_id: z.string().regex(/^[a-zA-Z0-9:_-]{1,160}$/).optional() });
function sameCaptureWork(job, sourceKey, input) {
  return sourceKey&&captureSourceKey(job.source_url)===sourceKey&&job.input.collection_id===input.collection_id
    &&sameAnnotations(job.input,input)&&(job.input.image_mode||'auto')===(input.image_mode||'auto')&&!job.input.remote_image&&!input.remote_image;
}
export function createCaptureManager({ db, dataDir, validateCollection, work, saveImage, saveNote, saveVideo, saveBgm, exists, findVideo = () => null, page = fetchCapturePage, image = fetchRemoteImage, imagePage = fetchEhImageCandidates, video = downloadVideo, captureVideo = downloadCaptureVideo, captureBgm = downloadCaptureBgm }) {
  const store=captureStore(db);
  const read=store.active;
  const write=jobs=>jobs.forEach(store.save);
  const stageFor = (job,input,plan) => {
    if(job.status==='running')return job.media_progress?'saving':'resolving';
    if(job.status!=='failed')return job.status;
    if(job.media_progress?.saved)return 'partial';
    return input.browser_hint&&!plan?'needs_source':'failed';
  };
  function patch(id,changes){
    if(!changes.status&&!changes.plan&&active?.id===id){
      // Only throttle descriptive text. Persist every media checkpoint.
      if(Object.keys(changes).length===1 && changes.message){
        const now=Date.now();
        if(now-active.lastMessageAt<250)return;
        active.lastMessageAt=now;
      }
      store.checkpoint(id,changes);
      return;
    }
    const job=store.get(id);
    if(!job)return;
    if(changes.status&&changes.status!==job.status){
      job.updated_at=new Date().toISOString();
      if(['completed','failed'].includes(changes.status))job.finished_at=job.updated_at;
    }
    Object.assign(job,changes);
    if(job.status==='completed'&&job.bgm_status!=='failed')delete job.plan;
    store.save(job);
    return job;
  }
  const exposed = ({input, plan, bgm_item_ids,bgm_only,video_item_ids,image_fallback_indices,...job}) => ({...job,stage:stageFor(job,input,plan),...(job.bgm_status==='failed'?{bgm_item_ids}:{}), collection_id: input.collection_id,image_mode:input.image_mode});
  const repeatMatches = (job,key,collection) => key&&captureSourceKey(job.source_url)===key
    &&job.input.collection_id===collection&&!job.input.remote_image;
  const activity = job => Date.parse(job.finished_at||job.last_attempt_at||job.created_at)||0;
  function matchingRepeat(jobs,key,collection) {
    const matching=jobs.filter(job=>repeatMatches(job,key,collection));
    const active=matching.find(job=>job.status==='running')||matching.find(job=>job.status==='queued');
    if(active)return active;
    const partial=matching.filter(job=>job.status==='failed'&&hasSavedMembers(job)).sort((a,b)=>activity(b)-activity(a))[0];
    if(partial)return partial;
    const recent=matching.sort((a,b)=>activity(b)-activity(a))[0];
    if(recent?.status==='completed')return recent;
    return recent;
  }
  let active, pending = Promise.resolve(), stopped=false;
  const prior = store.recent().reverse(); const changed=new Set();
  for(const j of prior) if(j.status==='running'){
    j.status='queued';j.message='等待继续采集';j.finished_at=null;changed.add(j);
  }
  // Older versions silently turned an empty group into a text-only note.
  // Preserve that note, but make the missing-media task retryable again.
  for(const j of prior) if(j.status==='completed'&&j.input.image_mode==='group'){
    const note=j.item_id&&exists(j.item_id);
    if(note?.kind==='note'&&(!note.storage_codec||note.storage_codec==='identity')&&!markdownImages(note.content||'',true).length){
      j.status='failed';j.message='此前只保存了文字笔记，图片未保存，请重试采集';j.empty_group_note_id=note.id;changed.add(j);
    }
  }
  write(changed);
  function existing(id, collection) {
    const item=exists(id);
    if(item && (item.deleted_at || item.collection_id !== collection)) throw fail(409,'本次采集的内容已删除或移动，未重新创建；请恢复后重试');
    return item;
  }
  function getBrowserHint(raw, source) {
    if (raw.browser_hint===undefined) return null;
    if (raw.browser_post!==undefined||raw.browser_html!==undefined||raw.browser_pixiv!==undefined||raw.remote_image!==undefined)
      throw fail(400,'作品补查不能同时提交其他浏览器作品数据');
    return parseXCaptureHint(raw.browser_hint,source);
  }
  function hasSavedMembers(job) {
    if(job.media_progress?.saved||Object.keys(job.video_item_ids||{}).length)return true;
    return [...(job.plan?.images||[]),...markdownImages(job.plan?.content||'')].some((_,index)=>exists(stableId(job.id+':image:'+index)));
  }
  const mediaPath = value => {
    try { const url=new URL(value); return url.origin+url.pathname; }
    catch { return null; }
  };
  async function readWork(source, signal, options, hint) {
    try {
      const resource=await page(source,signal,0,options);
      signal.throwIfAborted();
      if(hint) confirmXCaptureHint(resource.plan,hint,source);
      return resource;
    } catch (error) {
      signal.throwIfAborted();
      if(!hint)throw error;
      const detail=hint.reason==='video'?'网页未读取到完整视频地址':'网页没有读取到完整的图片或视频';
      throw fail(422,`${detail}，已补查同一条 X 推文。链接已保留，可重试。原因：${error.message}`);
    }
  }
  async function music(job,plan,ids,signal){
    if(!plan.bgm)return '';
    patch(job.id,{bgm_item_ids:ids,bgm_status:'pending',bgm_error:null});
    const root=join(dataDir,'capture-downloads');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'music-'));
    try{
      const file=await captureBgm({plan,dir,signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),progress:message=>patch(job.id,{message})});signal.throwIfAborted();
      await saveBgm(file,{...plan.bgm,source_url:plan.url},ids,job.input.collection_id);
      patch(job.id,{bgm_status:'saved',bgm_error:null});return '；配乐已保存';
    }catch(error){signal.throwIfAborted();const message=error.status?error.message:'配乐下载失败，可单独重试';patch(job.id,{bgm_status:'failed',bgm_error:message});return '；'+message;}
    finally{await rm(dir,{recursive:true,force:true});}
  }
  async function process(job, signal) {
    ehPolicy.check(job.source_url);
    validateCollection(job.input.collection_id);
    if(job.bgm_only){const result=await music(job,job.plan,job.bgm_item_ids,signal);patch(job.id,{status:'completed',message:'内容已入库'+result});return;}
    const id=stableId('capture:'+job.id), before=existing(id,job.input.collection_id);
    if(job.empty_group_note_id&&!before)throw fail(409,'此前的文字笔记已删除，未重新创建采集内容');
    if(before&&!(job.empty_group_note_id===before.id&&before.kind==='note')){patch(job.id,{status:'completed',message:'已入库',item_id:id});return;}
    let plan=job.plan;
    if(job.input.remote_image){
      const remote=job.input.remote_image;let last;
      for(const url of remote.urls){
        let buffer;try{buffer=await image(url,signal);}catch(error){if(signal.aborted)throw error;last=error;continue;}
        let item;try{item=await saveImage(buffer,{id,title:remote.title,...captureFields(job.input,'来源链接：'+remote.source_url+'\n\n原图链接：'+url),source_url:remote.source_url,collection_id:job.input.collection_id,tags:job.input.tags,image_size_mode:job.input.image_size_mode});}catch(error){if(error.status!==415)throw error;last=error;continue;}
        patch(job.id,{status:'completed',message:'图片已入库',item_id:item.id,title:item.title,media_progress:{expected:1,saved:1,images:1,video_segments:0,missing:[]}});return;
      }
      throw fail(422,'原图下载失败：'+(last?.message||'地址不可访问')+'；需要浏览器登录的图片无法仅凭地址远程读取');
    }
    if(!plan&&youtubeVideoUrl(job.source_url)) {
      plan={kind:'video',url:youtubeVideoUrl(job.source_url),title:'YouTube 视频',images:[]};
      patch(job.id,{plan,title:plan.title});
    }
    if(plan&&job.last_attempt_at&&ehSite(job.source_url)&&!plan.image_pages?.length&&hasSavedMembers(job)){
      // A legacy E-Hentai task can contain signed image URLs instead of page
      // URLs. Refresh their queries only when the gallery and ordered paths
      // still match. Modern plans refresh each missing page at download time.
      const resource=await readWork(job.source_url,signal,{deferImages:true},null);
      const fresh=resource.plan;
      const sameGallery=mediaPath(plan.url)&&mediaPath(plan.url)===mediaPath(fresh?.url);
      const samePages=plan.images?.length&&plan.images.length===fresh?.images?.length
        &&plan.images.every((url,index)=>mediaPath(url)&&mediaPath(url)===mediaPath(fresh.images[index]));
      if(!sameGallery||!samePages)throw fail(409,'作品页已变化，无法确认新地址对应原来的图片顺序；已入库的图片保留不变');
      plan={...plan,images:fresh.images,image_candidates:fresh.image_candidates,image_pages:fresh.image_pages};
      patch(job.id,{plan});
    }
    if(!plan){
      const resource=await readWork(job.source_url,signal,{deferImages:true,progress:message=>patch(job.id,{message})},job.input.browser_hint);
      if(resource.plan) plan=resource.plan;
      if(plan){
        if(plan.content?.length>450000)throw fail(413,'正文过长，未入库');
        patch(job.id,{plan,title:plan.title||job.title});
      }
      else if(resource.type.startsWith('image/')){
        const item=await saveImage(resource.buffer,{id,...captureFields(job.input),title:job.input.text===job.source_url?'分享图片':job.input.text.slice(0,200),source_url:resource.url,collection_id:job.input.collection_id,tags:job.input.tags,image_size_mode:job.input.image_size_mode});
        patch(job.id,{status:'completed',message:'图片已入库',item_id:item.id,title:item.title,media_progress:{expected:1,saved:1,images:1,video_segments:0,missing:[]}});return;
      }
      else {
        try{plan=extractCapturePage(resource.buffer.toString('utf8'),resource.url);}catch(e){if(!douyinWork(resource.url))throw e;}
        if(douyinWork(resource.url)&&!hasCaptureResources(plan)){patch(job.id,{message:'正在读取抖音作品页面'});plan=await renderDouyinCapture(resource.url,signal);}
        if(plan.content?.length>450000)throw fail(413,'正文过长，未入库');
        patch(job.id,{plan,title:plan.title||job.title});
      }
    }
    signal.throwIfAborted();
    if(plan.kind==='video'){
      const media_progress={expected:1,saved:0,images:0,video_segments:1,missing:[]};
      patch(job.id,{media_progress});
      const root=join(dataDir,'capture-downloads');await mkdir(root,{recursive:true});
      const dir=await mkdtemp(join(root,'job-'));
      try{
        const options={url:plan.url,plan,dir,signal,progress:message=>patch(job.id,{message})};
        const file=await (plan.video_urls?.length?captureVideo(options):video(options));signal.throwIfAborted();
        const details=videoDetails({...file,title:file.title||plan.title,author:plan.author||file.author},job.input.tags);
        const item=await saveVideo(file,{...details,...captureFields(job.input,[details.content,plan.content||'',file.description||''].filter(Boolean).join('\n\n')),source_url:plan.url,collection_id:job.input.collection_id});
        const result=await music(job,plan,[item.id],signal);
        patch(job.id,{status:'completed',message:'视频已入库'+result,item_id:item.id,title:item.title,media_progress:{...media_progress,saved:1}});
      }catch(error){
        signal.throwIfAborted();
        patch(job.id,{media_progress:{...media_progress,missing_count:1,missing:[{kind:'video',index:0,message:String(error.message||'视频无法读取').slice(0,240)}]}});
        throw error;
      }finally{await rm(dir,{recursive:true,force:true});}
      return;
    }
    const liveVideos=Array.isArray(plan.live_videos)?plan.live_videos.filter(v=>Number.isInteger(v.index)&&Array.isArray(v.urls)&&v.urls.length):[];
    const liveIndices=new Set(liveVideos.map(v=>v.index));
    // A motion-photo cover and its video contain the same moment. Store the
    // playable video directly and do not create a second still-image card.
    const galleryEntries=(plan.images||[]).map((url,sourceIndex)=>({url,sourceIndex})).filter(entry=>!liveIndices.has(entry.sourceIndex));
    // Generic articles keep images in Markdown rather than plan.images.
    // Count both sources so a group request keeps its mode and group key.
    const contentImages=new Set(markdownImages(plan.content||'').map(image=>image.url));
    const mediaCount=new Set([...galleryEntries.map(entry=>entry.url),...contentImages]).size+liveVideos.length;
    // Long articles retain their ordered body even when the mobile/extension
    // default is image groups; a text-only article must not become a video.
    const imageMode=plan.capture_format==='douyin-article'?'note':job.input.image_mode || plan.default_image_mode || (/(^|\.)(xiaohongshu|x|twitter)\.com$/.test(new URL(plan.url).hostname) ? 'group' : 'note');
    if(imageMode==='group'&&mediaCount===0&&(job.input.image_mode||/(^|\.)(x|twitter)\.com$/.test(new URL(plan.url).hostname)))throw fail(422,'未获取到这篇作品的图片或视频，未保存图片组；请显示原帖全部媒体后重试');
    const album=imageMode==='group'&&mediaCount>0;
    const liveOnly=liveVideos.length>0&&galleryEntries.length===0;
    const groupKey=liveOnly?(liveVideos.length>1?'capture:'+id:null):album?(mediaCount>1?'capture:'+id:null):'note:'+id;
    const tags=[...new Set([...job.input.tags, ...(plan.tags||[]).map(String), ...(plan.author?[String(plan.author).slice(0,40)]:[])])];
    if(tags.length>MAX_ITEM_TAGS)throw fail(422,`作品标签超过 ${MAX_ITEM_TAGS} 个，未截断保存，请整理标签后重试`);
    let content=plan.content||'';
    // Some platform parsers (notably Bilibili opus) already place every
    // picture in the Markdown body. Add gallery-only pictures without
    // duplicating references that are already present in the note.
    const missingGallery=galleryEntries.filter(({url})=>!contentImages.has(url));
    if(missingGallery.length)content += '\n\n'+missingGallery.map(({url,sourceIndex})=>`![配图 ${sourceIndex+1}](<${url}>)`).join('\n\n');
    const urls=[...new Set(markdownImages(content).map(v=>v.url))];
    if(urls.length>(album?MAX_CAPTURE_GROUP_IMAGES:MAX_CAPTURE_NOTE_IMAGES))throw fail(413,album?`单次图片组最多 ${MAX_CAPTURE_GROUP_IMAGES} 张`:`单次正文配图最多 ${MAX_CAPTURE_NOTE_IMAGES} 张`);
    const galleryIndex=new Map(galleryEntries.map(entry=>[entry.url,entry.sourceIndex]));
    const mapping=new Map(), imageErrors=[], videoErrors=[], savedIds=[];
    const alternateImages=new Set(job.image_fallback_indices||[]);
    let usedFallback=Boolean(job.image_fallback);
    const progress=(message, changes={})=>patch(job.id,{
      ...(message?{message}:{}),
      media_progress:{
        expected:urls.length+liveVideos.length,saved:savedIds.length,images:urls.length,video_segments:liveVideos.length,
        missing:[...imageErrors,...videoErrors].slice(0,100),missing_count:imageErrors.length+videoErrors.length,
        ...(usedFallback?{quality:'alternate',alternate_count:alternateImages.size||undefined}:{}),
      },
      ...changes,
    });
    progress();
    for(const [index,url] of urls.entries()){
      try {
      signal.throwIfAborted();progress(`正在保存配图 ${index+1}/${urls.length}`);
      const sourceIndex=galleryIndex.get(url)??index;
      const imageId=stableId(job.id+':image:'+sourceIndex);
      let item=existing(imageId,job.input.collection_id);
      if(item && item.group_key!==groupKey)throw fail(409,'已保存的配图被重新分组，请恢复后重试');
      if(!item){
        const ehPage=ehSite(plan.url)&&plan.image_pages?.[sourceIndex];
        let lastError;
        // Read signed addresses only when this member is about to download.
        // A retry never reads image pages for members already in the library.
        for(let refresh=0;refresh<(ehPage?2:1)&&!item;refresh++){
        const candidates=ehPage?await imagePage(ehPage,signal):plan.image_candidates?.find(values=>values[0]===url)||[url];
        for(const [attempt,candidate] of candidates.entries()){
          signal.throwIfAborted();
          let buffer;
          try { buffer=await image(candidate,signal); }
          catch(e){if(e.code==='EH_RATE_LIMIT')throw e;lastError=e;continue;}
          signal.throwIfAborted();
          try {
            item=await saveImage(buffer,{id:imageId,title:(plan.title||'网页配图').slice(0,180)+` · ${sourceIndex+1}`,source_url:plan.url,collection_id:job.input.collection_id,tags,...(album?captureFields(job.input,plan.content||''):{content:''}),image_size_mode:job.input.image_size_mode,group_key:groupKey,group_index:sourceIndex,group_title:(plan.title||'网页采集').slice(0,200)});
            if(attempt>0){usedFallback=true;alternateImages.add(sourceIndex);}
            break;
          } catch(e) {
            // A CDN may serve HEIC as its "original" even when the image
            // store only accepts browser-compatible formats. Try the web
            // display variant; other storage failures must surface directly.
            if(e.status!==415)throw e;
            lastError=e;
          }
        }
        }
        if(!item)throw lastError||fail(422,'配图无法下载');
      }
      mapping.set(url,`/media/${item.id}/original`);
      savedIds.push(item.id);
      progress(null,{item_id:savedIds[0],...(usedFallback?{image_fallback:true,image_fallback_indices:[...alternateImages]}:{})});
      } catch (error) {
        signal.throwIfAborted();
        if(error.code==='EH_RATE_LIMIT')throw error;
        imageErrors.push({kind:'image',index:galleryIndex.get(url)??index,message:String(error.message||'图片无法读取').slice(0,240)});
        progress();
      }
    }
    let firstLiveItem;
    for(const [liveIndex,live] of liveVideos.entries()){
      signal.throwIfAborted();progress(`正在保存${plan.video_gallery?'视频':'实况片段'} ${liveIndex+1}/${liveVideos.length}`);
      try{
        const memberId=stableId(job.id+':video:'+live.index);
        let saved=existing(job.video_item_ids?.[live.index]||memberId,job.input.collection_id);
        if(!saved&&groupKey){
          const legacy=findVideo(groupKey,live.index,job.input.collection_id);
          if(legacy)saved=existing(legacy.id,job.input.collection_id);
        }
        if(saved&&(saved.group_key||null)!==groupKey)throw fail(409,'已保存的视频被重新分组，请恢复后重试');
        if(!saved){
          const root=join(dataDir,'capture-downloads');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'live-'));
          try {
            const file=await captureVideo({plan:{url:plan.url,title:`${plan.title||'实况图'} · ${plan.video_gallery?'视频':'动态'} ${liveIndex+1}`,author:plan.author,description:plan.content||'',video_urls:live.urls},dir,signal,progress:message=>patch(job.id,{message})});
            signal.throwIfAborted();
            const details=videoDetails({...file,title:file.title,author:plan.author},tags);
            saved=await saveVideo(file,{...details,...captureFields(album||liveOnly?job.input:{},[details.content,album||liveOnly||plan.video_gallery?plan.content||'':'','原作品第 '+(Number(live.index)+1)+' 项'+(plan.video_gallery?'视频':'实况内容')].filter(Boolean).join('\n\n')),source_url:plan.url,collection_id:job.input.collection_id,group_key:groupKey||undefined,group_index:live.index,group_title:(plan.title||'实况图').slice(0,200)},groupKey?memberId:undefined);
          } finally {await rm(dir,{recursive:true,force:true});}
        }
        if(!firstLiveItem)firstLiveItem=saved;
        savedIds.push(saved.id);
        job.video_item_ids={...job.video_item_ids,[live.index]:saved.id};
        progress(null,{item_id:savedIds[0],video_item_ids:job.video_item_ids});
      } catch(error) {
        signal.throwIfAborted();
        videoErrors.push({kind:'video',index:live.index,message:String(error.message||'视频无法读取').slice(0,240)});
        progress();
      }
    }
    signal.throwIfAborted();validateCollection(job.input.collection_id);
    if(imageErrors.length||videoErrors.length){
      const errors=[...imageErrors,...videoErrors].map(failure=>`第 ${failure.index+1} 项${failure.kind==='image'?'图片':'视频'}：${failure.message}`).join('；').slice(0,1000);
      const missing=[imageErrors.length?`${imageErrors.length} 张图片`:'',videoErrors.length?`${videoErrors.length} 段视频`:''].filter(Boolean).join('、');
      throw fail(422,`已保存 ${savedIds.length}/${urls.length+liveVideos.length} 项。${missing}保存失败，${videoErrors.length?'其他媒体':'其他图片'}已继续处理；重试会跳过已保存项。${errors}`);
    }
    for(const [index,url] of urls.entries()){const sourceIndex=galleryIndex.get(url)??index;if(!existing(stableId(job.id+':image:'+sourceIndex),job.input.collection_id))throw fail(409,'配图已移除，请检查后重试');}
    if(album||liveOnly){const musicResult=await music(job,plan,savedIds,signal);const firstImage=urls.length?existing(stableId(job.id+':image:'+(galleryIndex.get(urls[0])??0)),job.input.collection_id):null;const first=firstImage||firstLiveItem;patch(job.id,{status:'completed',message:(liveVideos.length?`${liveVideos.length} ${plan.video_gallery?'个视频':'段实况视频'}已入库${galleryEntries.length?`，另有 ${galleryEntries.length} 张静态图片`:''}`:usedFallback?'图片组已入库，使用了备用图片版本':`${urls.length===1?'图片':'图片组'}已入库，正文已保存在备注`)+musicResult,item_id:first?.id,title:plan.title});return;}
    content=replaceMarkdownImages(content,markdownImages(content),mapping);
    const item=await saveNote({id,title:(plan.title||'网页采集').slice(0,200),...captureFields(job.input,content),source_url:plan.url,collection_id:job.input.collection_id,tags});
    const musicResult=await music(job,plan,[item.id,...savedIds],signal);
    patch(job.id,{status:'completed',message:(urls.length?(usedFallback?'图文已入库；部分首选图片不可用，已使用备用版本，可能含平台水印':`图文已入库，${urls.length} 张配图已保存到本地`):'文字笔记已入库（无配图）')+musicResult,item_id:item.id,title:item.title});
  }
  async function pump(){
    if(active||stopped)return;
    while(!stopped){
      const job=read().find(j=>j.status==='queued');if(!job)return;
      const controller=new AbortController();active={id:job.id,controller};patch(job.id,{status:'running',message:'正在读取分享内容'});
      try{await work(()=>process(job,controller.signal));}
      catch(e){
        if(stopped&&controller.signal.aborted){patch(job.id,{status:'queued',message:'等待服务恢复后继续采集'});continue;}
        const message=controller.signal.aborted?'采集已停止，可重试':e.status?e.message:'网络或存储处理失败，请检查连接后重试';
        // Runtime diagnostics already persist stderr with rotation. Keep the
        // task id and failure stack, but omit source/share URLs and user text.
        console.error('[capture_failed]',JSON.stringify({id:job.id,message:e?.message||String(e),code:e?.code||null,status:e?.status||null}),e?.stack||'');
        patch(job.id,{status:'failed',message});
      }
      finally{active=null;}
    }
  }
  const schedule=()=>{pending=pending.then(pump).catch(error=>console.error('[capture_queue]',error.code||error.name));};
  const manager={
    // Resolve only: local browser downloads must never create items or jobs.
    async resolve(raw, signal = AbortSignal.timeout(60000)) {
      const input=captureInput.parse(raw),urls=sharedUrls(input.text);
      if(urls.length!==1)throw fail(400,'每次分享请包含一个完整链接');
      if (raw.gallery_page === true) {
        const candidates = await imagePage(urls[0], signal);
        return { images: [candidates[0]], image_candidates: [candidates] };
      }
      if(raw.browser_post!==undefined){
        if(raw.browser_html!==undefined)throw fail(400,'每次只可提供一种浏览器作品数据');
        return extractBrowserXPost(raw.browser_post,urls[0]);
      }
      if(raw.browser_html!==undefined){
        if(typeof raw.browser_html!=='string'||Buffer.byteLength(raw.browser_html)>1500000)throw fail(413,'浏览器作品数据过大');
        const source=new URL(urls[0]);
        if(source.protocol!=='https:'||source.hostname!=='www.xiaohongshu.com'||!/^\/(?:explore|discovery\/item)\/[a-f\d]+\/?$/i.test(source.pathname))throw fail(400,'浏览器作品数据只支持小红书单帖');
        return extractCapturePage(raw.browser_html,source.href);
      }
      if(youtubeVideoUrl(urls[0]))return {kind:'video',url:youtubeVideoUrl(urls[0]),title:'YouTube 视频',images:[]};
      const resource=await readWork(urls[0],signal,{deferImages:raw.defer_images===true},getBrowserHint(raw,urls[0]));
      if(resource.plan)return resource.plan;
      if(resource.type.startsWith('image/'))return {kind:'note',url:resource.url,title:'网页图片',images:[resource.url]};
      let plan;
      try{plan=extractCapturePage(resource.buffer.toString('utf8'),resource.url);}catch(e){if(!douyinWork(resource.url))throw e;}
      if(douyinWork(resource.url)&&!hasCaptureResources(plan))plan=await renderDouyinCapture(resource.url,signal);
      if(plan.content?.length>450000)throw fail(413,'正文过长');
      return plan;
    },
    recover(){store.rebuild();const jobs=read();for(const j of jobs)if(['queued','running'].includes(j.status)){j.status='failed';j.message='恢复备份后任务已保留，请重试';}write(jobs);},
    list({history=false}={}){return store.recent(history).map(exposed);},
    page(cursor,after,limit){return store.page(cursor,after,limit,exposed);},
    get(id){const job=store.get(id);if(!job)throw fail(404,'采集记录不存在');return exposed(job);},
    findRepeat(raw){
      const {text,collection_id}=captureInput.parse(raw);
      const source=sharedUrls(text);
      if(source.length!==1)throw fail(400,'每次分享请包含一个完整链接');
      const job=matchingRepeat(store.matching(captureSourceKey(source[0])),captureSourceKey(source[0]),collection_id);
      return job?{...exposed(job),repeat_required:true}:null;
    },
    add(raw){
      const input={...captureInput.parse(raw),...captureOptions(raw)};validateCollection(input.collection_id);
      if(raw.remote_image!==undefined){try{input.remote_image=normalizeRemoteImage(raw.remote_image);}catch(error){throw fail(400,error.message);}if(raw.browser_post!==undefined||raw.browser_html!==undefined||raw.browser_pixiv!==undefined)throw fail(400,'图片采集不能混入网页作品数据');}
      const urls=sharedUrls(input.text);if(urls.length!==1)throw fail(400,'每次分享请包含一个完整链接');
      const browserHint=getBrowserHint(raw,urls[0]);if(browserHint)input.browser_hint=browserHint;
      if(input.remote_image&&urls[0]!==input.remote_image.urls[0])throw fail(400,'图片地址与采集请求不一致');
      let browserPlan=null;
      if(raw?.browser_pixiv!==undefined){
        if(raw.browser_post!==undefined||raw.browser_html!==undefined)throw fail(400,'每次只可提供一种作品数据');
        browserPlan=pixivCapturePlan(raw.browser_pixiv,urls[0]);
      }
      if(raw?.browser_post!==undefined){
        if(raw.browser_html!==undefined)throw fail(400,'每次只可提供一种浏览器作品数据');
        browserPlan=extractBrowserXPost(raw.browser_post,urls[0]);
      }
      if(raw?.browser_html!==undefined){
        if(typeof raw.browser_html!=='string'||Buffer.byteLength(raw.browser_html)>1500000)throw fail(413,'浏览器作品数据过大');
        const source=new URL(urls[0]);
        if(source.protocol!=='https:'||source.hostname!=='www.xiaohongshu.com'||!/^\/(?:explore|discovery\/item)\/[a-f\d]+\/?$/i.test(source.pathname))throw fail(400,'浏览器作品数据只支持小红书单帖');
        browserPlan=extractCapturePage(raw.browser_html,source.href);
      }
      const jobs=read();
      const repeat=raw.repeat;
      if(repeat!==undefined&&!['check','restart','resume'].includes(repeat))throw fail(400,'采集处理方式无效');
      const confirming=repeat==='restart'||repeat==='resume';
      if(confirming&&!z.uuid().safeParse(raw.previous_id).success)throw fail(400,'请先确认已有采集记录');
      const reuse=input.request_id?.startsWith('clipper-work-v3-');
      const sourceKey=captureSourceKey(urls[0]);
      const sameWork=job=>sameCaptureWork(job,sourceKey,input);
      const rank={running:0,queued:1,completed:2,failed:3};
      const original=input.request_id&&(jobs.find(j=>j.request_id===input.request_id)||store.get(stableId(input.request_id)));
      if(original&&!sameAnnotations(original.input,input))throw fail(409,'该分享编号已提交过不同的收藏或备注，请重新提交');
      const similar=reuse&&store.matching(sourceKey).filter(sameWork).sort((a,b)=>
        rank[a.status]-rank[b.status]||(b.media_progress?.saved||0)-(a.media_progress?.saved||0)||activity(b)-activity(a))[0];
      if(repeat==='check'&&!input.remote_image){
        const prior=matchingRepeat(store.matching(sourceKey),sourceKey,input.collection_id);
        if(prior)return {...exposed(prior),repeat_required:true};
      }
      const confirmed=confirming?(jobs.find(job=>job.id===raw.previous_id)||store.get(raw.previous_id)):null;
      if(confirming&&!confirmed)throw fail(409,'原采集记录已移除，请重新提交链接');
      if(confirmed&&(input.remote_image||!repeatMatches(confirmed,sourceKey,input.collection_id)))throw fail(409,'作品或目标知识库已改变，请重新确认');
      if(repeat==='resume'&&confirmed&&(input.favorite||input.remark)&&!sameAnnotations(confirmed.input,input))throw fail(409,'继续采集会沿用原收藏和备注，请在入库后修改');
      const activeMatch=confirming&&jobs.find(job=>['running','queued'].includes(job.status)&&repeatMatches(job,sourceKey,input.collection_id));
      if(repeat==='restart'){
        if(original){if(!sameWork(original))throw fail(409,'这次分享编号已用于其他内容');return exposed(original);}
        if(activeMatch||confirmed.status!=='completed')return {...exposed(activeMatch||confirmed),repeat_required:true};
      }
      if(repeat==='resume'&&(activeMatch||confirmed.status!=='failed'))return exposed(activeMatch||confirmed);
      const found=repeat==='restart'?null:confirmed||original||similar;
      if(found){
        if(!confirmed&&((found.source_url!==urls[0]&&!(reuse&&sameWork(found)))||found.input.collection_id!==input.collection_id||(found.input.image_mode||'auto')!==(input.image_mode||'auto')||((found.input.remote_image||input.remote_image)&&(JSON.stringify(found.input.remote_image)!==JSON.stringify(input.remote_image)||found.input.image_size_mode!==input.image_size_mode))))throw fail(409,'这次分享编号已用于其他内容');
        if(browserHint&&!found.plan&&found.status==='failed'){
          const previous=found.input.browser_hint;
          found.input.browser_hint={
            ...browserHint,
            expected_images:Math.max(previous?.expected_images||0,browserHint.expected_images||0),
            expected_videos:Math.max(previous?.expected_videos||0,browserHint.expected_videos||0),
          };
          store.save(found);
        }
        if(browserPlan&&found.status==='failed'){
          // This is a fresh plan from the logged-in browser. Queue it here so
          // retry() cannot discard video URLs as if they were stale cache.
          if(jobs.filter(j=>['queued','running'].includes(j.status)).length>=16)throw fail(429,'采集队列已满，请稍后重试');
          found.last_attempt_at=new Date().toISOString();found.finished_at=null;
          // Checkpoint ids follow the first manifest's order. A different
          // browser response must not replace already archived pages.
          if(!hasSavedMembers(found))found.plan=browserPlan;
          found.status='queued';
          found.message='等待服务器采集';
          store.save(found);
          schedule();
        }
        if(repeat==='resume'&&found.status==='failed')return this.retry(found.id);
        return exposed(found);
      }
      if(stopped)throw fail(503,'服务正在停止');
      if(jobs.filter(j=>['queued','running'].includes(j.status)).length>=16)throw fail(429,'采集队列已满，请稍后重试');
      const job={id:input.request_id?stableId(input.request_id):randomUUID(),request_id:input.request_id||null,input,source_url:urls[0],title:browserPlan?.title||input.text.slice(0,100),...(browserPlan?{plan:browserPlan}:{}),created_at:new Date().toISOString(),status:'queued',message:'等待服务器采集'};
      store.save(job);
      schedule();return exposed(job);
    },
    retry(id,options={}){const job=this.get(id);if(job.status!=='failed'&&!(job.status==='completed'&&job.bgm_status==='failed'))throw fail(409,'只有失败的采集或配乐可以重试');const rows=read(),previous=store.get(id),musicOnly=previous.bgm_item_ids?.length&&previous.plan?.bgm;validateCollection(job.collection_id);ehPolicy.check(job.source_url);const active=rows.filter(j=>['queued','running'].includes(j.status));if(active.length>=16)throw fail(429,'采集队列已满，请稍后重试');
      if(!musicOnly){
        const sourceKey=captureSourceKey(job.source_url);
        const running=active.find(row=>sameCaptureWork(row,sourceKey,previous.input));
        if(running)return exposed(running);
      }
      if(options?.browser_pixiv!==undefined){const plan=pixivCapturePlan(options.browser_pixiv,job.source_url);patch(id,{...(hasSavedMembers(previous)?{}:{plan}),status:'queued',last_attempt_at:new Date().toISOString(),finished_at:null,message:'等待使用手机 Pixiv 登录重新采集'});schedule();return this.get(id);}
      // Upgrade pre-parser tasks only before any media has been saved. Once
      // saving starts, retain the plan so retry cannot shuffle stable IDs.
      const oldGallery=jlijiSet(job.source_url)&&previous.plan?.parser!=='jliji-gallery-v1';
      const legacyGallery=oldGallery&&![...(previous.plan?.images||[]),...markdownImages(previous.plan?.content||'')].some((_,index)=>exists(stableId(job.id+':image:'+index)));
      const emptyPlan=previous.plan&&previous.plan.kind!=='video'&&!previous.plan.images?.length&&!previous.plan.live_videos?.length&&!markdownImages(previous.plan.content||'').length;
      patch(id,{status:'queued',last_attempt_at:new Date().toISOString(),finished_at:null,message:musicOnly?'等待重试配乐':'等待重新采集',bgm_only:Boolean(musicOnly),...(!musicOnly&&!hasSavedMembers(previous)&&(previous.plan?.kind==='video'||ehSite(job.source_url)||legacyGallery||emptyPlan)?{plan:null}:{})});schedule();return this.get(id);},
    remove(id){const job=this.get(id);if(!['completed','failed'].includes(job.status))throw fail(409,'请等待任务结束后再移除记录');store.remove(id);return {removed:true};},
    async wait(id,signal){while(true){signal.throwIfAborted();const job=this.get(id);if(job.status==='completed')return job;if(job.status==='failed')throw fail(422,job.message);await sleep(200,undefined,{signal});}},
    async cancelAll(){for(const job of read())if(job.status==='queued')patch(job.id,{status:'failed',message:'采集已停止，可重试'});active?.controller.abort();await pending;},
    async stop(){stopped=true;active?.controller.abort();await pending;},
  };
  if(prior.some(job=>job.status==='queued'))schedule();
  return manager;
}
