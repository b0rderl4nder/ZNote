export {jsonClient} from '../../../server/connector-client.js';
import {normalizePixivPost} from '../../../shared/pixiv-capture.js';
import {normalizeRemoteImage} from '../../../shared/remote-image.js';
import {captureOptions} from '../../../shared/capture-options.js';

export function createCollector({local,relay,state={jobs:[]},save=async()=>{}}){
 const jobs=new Map((state.jobs||[]).map(j=>[j.id,j]));
 let history=state.history||null,lastHistoryRequest=0;
 const persist=()=>save({jobs:[...jobs.values()],...(history?{history}:{})});
 async function observe(entry){
  if(entry.retryAfter>Date.now())return;
  try{
   if(!entry.local_id){
    const annotated=entry.input.favorite||entry.input.remark;
    const result=await local(annotated?'/api/captures/annotated':'/api/captures','POST',{...entry.input,request_id:'cf:'+entry.id});
    entry.local_id=result.id;entry.needs_retry=false;await persist();
   }
   let job=await local('/api/captures/'+encodeURIComponent(entry.local_id));
   if(entry.needs_retry&&job.status==='failed')job=await local('/api/captures/'+encodeURIComponent(entry.local_id)+'/retry','POST',entry.input.browser_pixiv?{browser_pixiv:entry.input.browser_pixiv}:{});
   if(job.id && job.id!==entry.local_id){entry.local_id=job.id;entry.needs_retry=false;await persist();}
   delete entry.retryAfter;delete entry.backoff;
   entry.needs_retry=false;
   if(!['queued','running','failed','completed'].includes(job.status))throw Error('开发机任务状态无效');
   entry.status=job.status;entry.message=String(job.message||'等待开发机处理').slice(0,1800);entry.title=String(job.title||'作品采集').slice(0,200);
  }catch(error){
   if(error.status===429){
    entry.backoff=Math.min(60000,(entry.backoff||2500)*2);
    entry.retryAfter=Date.now()+entry.backoff;
    entry.status='queued';entry.message='开发机队列繁忙，稍后自动重试';
   }else if(error.status&&![401,403,429,500,502,503,504].includes(error.status)){
    entry.status='failed';
    if(error.status===404&&!entry.local_id&&(entry.input.favorite||entry.input.remark))entry.message='请更新开发机的 ZNote 服务后重试，收藏和备注已保留';
    else entry.message=error.status===404?'开发机中的采集记录已移除，请重新提交分享链接':String(error.message).slice(0,1800);
   }else{entry.status=entry.local_id?'running':'queued';entry.message=error.status===401||error.status===403?'开发机采集授权已失效，请在开发机修复连接器':'开发机暂时无法处理，任务已保留等待恢复';}
  }
 }
 return {
  async step(){
   const collections=await local('/api/collections');if(!Array.isArray(collections))throw Error('开发机知识库目录无效');
   for(const entry of jobs.values())await observe(entry);
   await persist();
   const updates=[...jobs.values()].map(({id,lease,status,message,local_id,title})=>({id,lease,status,message,...(local_id?{local_id}:{}),...(title?{title}:{})}));
   const now=Date.now(),includeHistory=now-lastHistoryRequest>=60000;
   const result=await relay('/connector/sync','POST',{collections:collections.map(({id,name,display_name})=>({id,name:display_name||name})),updates,annotated_captures:true,can_claim:jobs.size<8&&![...jobs.values()].some(j=>j.retryAfter>now),...(includeHistory?{include_history:true,history_limit:200}:{})});
   if(includeHistory){
    lastHistoryRequest=now;
    if(Array.isArray(result.history?.jobs)&&result.history.jobs.length<=200&&Number.isFinite(Date.parse(result.history.synced_at)))history=result.history;
   }
   for(const entry of [...jobs.values()])if(['completed','failed'].includes(entry.status))jobs.delete(entry.id);
   if(result.job){
    const job=result.job;
    if(!/^[a-f0-9-]{36}$/.test(job.id)||typeof job.lease!=='string'||!job.input||typeof job.input.text!=='string'||job.input.text.length>16000)throw Error('收件箱任务格式无效');
    const entry={id:job.id,lease:job.lease,input:{
     text:job.input.text,collection_id:job.input.collection_id||null,image_mode:job.input.image_mode||'group',tags:job.input.tags||[],
     ...captureOptions(job.input),
     ...(job.input.remote_image?{remote_image:normalizeRemoteImage(job.input.remote_image)}:{}),
     ...(['original','compress'].includes(job.input.image_size_mode)?{image_size_mode:job.input.image_size_mode}:{}),
     ...(job.input.browser_pixiv?{browser_pixiv:normalizePixivPost(job.input.browser_pixiv,job.source_url)}:{})
    },...(job.local_id?{local_id:job.local_id}:{}),needs_retry:job.attempt>0,status:'queued',message:'等待开发机采集'};
    jobs.set(entry.id,entry);await persist();await observe(entry);
   }
   await persist();return {active:jobs.size};
  },
  snapshot:()=>({jobs:[...jobs.values()].map(j=>({...j}))}),
 };
}
