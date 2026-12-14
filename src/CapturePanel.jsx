import React,{useRef,useState} from 'react';
import {Star,StickyNote} from 'lucide-react';
import {captureOptions} from '../shared/capture-options.js';
import {send} from './api.js';
import {HelpHint} from './HelpHint.jsx';
export function CapturePanel({collections,currentCollection,jobs,onRefresh,onOpen}){
  const [text,setText]=useState(''),[collection,setCollection]=useState(()=>localStorage.getItem('znote.capture.collection')??currentCollection??''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [favorite,setFavorite]=useState(false),[remark,setRemark]=useState(''),[expanded,setExpanded]=useState(false);
  const request=useRef(null);
  const valid=!collection||collections.some(c=>c.id===collection);
  async function submit(e){e.preventDefault();setBusy(true);setError('');try{
    const options=captureOptions({favorite,remark});
    const key=JSON.stringify([text,collection,options]);
    // LAN pages served over HTTP may not expose crypto.randomUUID.
    if(request.current?.key!==key)request.current={key,id:crypto.randomUUID?.()||crypto.getRandomValues(new Uint32Array(4)).join('-')};
    await send(options.favorite||options.remark?'/api/captures/annotated':'/api/captures',{text,collection_id:collection||null,request_id:'web:'+request.current.id,...options});
    localStorage.setItem('znote.capture.collection',collection);
    setText('');setFavorite(false);setRemark('');setExpanded(false);request.current=null;
    await onRefresh();
  }catch(e){setError(e.message);}finally{setBusy(false);}}
  return <section className="capture-panel">
    <div className="inline-heading"><h3>分享链接入库</h3><HelpHint label="手机与网页采集">粘贴 App 分享文字或网页链接，由服务器保存正文、配图或视频。配图会下载到本地并成组，作者作为标签保存。平台要求登录或验证时可能无法取得完整内容。任务保留在服务器；重启中断的任务可手动重试。移除记录仅清理任务，不会删除已入库内容。</HelpHint></div>
    <form className="import-form" onSubmit={submit}>
      <label>分享内容<textarea aria-label="分享内容" rows={3} maxLength={16000} value={text} onChange={e=>setText(e.target.value)} placeholder="粘贴小红书、抖音分享文字，或浏览器网页链接" required/></label>
      <label>目标知识库<select value={collection} onChange={e=>setCollection(e.target.value)}><option value="">未分类</option>{!valid&&<option value={collection}>原知识库已不存在，请重新选择</option>}{collections.map(c=><option key={c.id} value={c.id}>{c.display_name || c.name}</option>)}</select></label>
      <div className="capture-options">
        <button type="button" aria-pressed={favorite} disabled={busy} onClick={()=>setFavorite(!favorite)}><Star size={16} fill={favorite?'currentColor':'none'}/>加入收藏</button>
        <button type="button" aria-expanded={expanded} disabled={busy} onClick={()=>setExpanded(!expanded)}><StickyNote size={16}/>{expanded?'收起备注':remark.trim()?'已添加备注':'添加备注'}</button>
      </div>
      {expanded&&<textarea aria-label="采集备注" autoFocus rows={2} maxLength={2000} disabled={busy} placeholder="写下想记住的内容，原文会保留" value={remark} onChange={e=>setRemark(e.target.value)}/>}
      <button className="primary" disabled={busy||!valid||!text.trim()}>{busy?'正在提交…':'采集到知识库'}</button>
    </form>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="import-jobs">{jobs.map(job=><article className="import-job" key={job.id}><strong>{job.title}</strong><p role="status">{job.message}</p><a href={job.source_url} target="_blank" rel="noreferrer">来源</a>{job.status==='completed'&&<button onClick={()=>onOpen(job.item_id)}>查看内容</button>}{job.status==='failed'&&<button onClick={async()=>{try{await send('/api/captures/'+job.id+'/retry',{});await onRefresh();}catch(e){setError(e.message);}}}>重试采集</button>}{['completed','failed'].includes(job.status)&&<button onClick={async()=>{try{await send('/api/captures/'+job.id,{},'DELETE');await onRefresh();}catch(e){setError(e.message);}}}>移除记录</button>}</article>)}</div>
  </section>;
}
