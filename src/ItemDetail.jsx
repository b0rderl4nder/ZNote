import { BgmControls } from './Bgm.jsx';
import { isImageGroup, isMediaGroup, isVideoGroup } from './media-group.js';
import React, { useState, useEffect, useRef, useCallback } from "react";
import { sourceLinks } from '../shared/provenance.js';
import { markdownImages } from '../shared/markdown-images.js';
import { mediaDescription } from '../shared/media-description.js';
import { remarkMessageSpacing } from '../shared/message-blocks.js';
import { MessageBlocks } from './MessageBlocks.jsx';
import { GroupOrderDialog } from './GroupOrderDialog.jsx';
import { groupOrderPath } from './group-order.js';
import { useNoteDraft } from './useNoteDraft.js';
import { DraftConflict } from './NoteDrafts.jsx';
import { NoteReader } from './NoteReader.jsx';
import { linkWikiReferences, noteOutline } from './note-headings.js';
import { GalleryStrip } from './GalleryStrip.jsx';
import { ZoomViewer } from './ZoomViewer.jsx';
import { PsdLayerDialog } from './PsdLayerDialog.jsx';
import { useImageSwipe } from './useImageSwipe.js';
import { VideoPlayer } from './VideoProgress.jsx';
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import { Image, FileText, Layers, Star, Trash2, ArrowUpRight, X, Check, List, Hash, Download, Copy, BookOpen, ArrowLeft, Pencil, RefreshCw, Link, Loader2, Eye, Undo2, Unlink, History, Info, Music2, Play, Pause } from "lucide-react";
import { api, send, bytes } from "./api.js";
import { HelpHint } from './HelpHint.jsx';
import { IconButton, Dialog } from "./ui.jsx";
import { TagInput } from "./features.jsx";
import { OrganizeDialog } from './organize.jsx';
import { date, copyText } from './display-utils.js';

const NoteVersions = React.lazy(() => import('./NoteVersions.jsx'));
const MarkdownImagesContext = React.createContext(null);
function MarkdownImage({ src, alt }) {
  const onImage = React.useContext(MarkdownImagesContext);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setFailed(false); setAttempt(0); }, [src]);
  if (!src?.startsWith('/media/')) return <span className="external-image">外部图片：<a href={src} target="_blank" rel="noreferrer">{alt || '在新窗口打开'}</a></span>;
  if (failed) return <span className="note-image-error" role="status">{alt || '笔记图片'} · 加载失败 <button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>重试图片</button></span>;
  const url = attempt ? `${src}${src.includes('?') ? '&' : '?'}retry=${attempt}` : src;
  return <img src={url} alt={alt || '笔记图片'} loading="lazy" decoding="async" onError={() => setFailed(true)} role={onImage?'button':undefined} tabIndex={onImage?0:undefined} onClick={onImage?e=>{e.preventDefault();e.stopPropagation();onImage(src)}:undefined} onKeyDown={onImage?e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();onImage(src)}}:undefined} />;
}
const Markdown = React.memo(function Markdown({ content, onLink, onImage, preserveSpacing = false, outline }) {
  const markdown = linkWikiReferences(content);
  const headingComponents = React.useMemo(() => {
    if (!outline) return {};
    const byOffset = new Map(outline.headings.map(heading => [heading.offset, heading]));
    return Object.fromEntries(Array.from({ length: 6 }, (_, index) => {
      const tag = `h${index + 1}`;
      return [tag, ({ node, children }) => {
        const offset = node?.position?.start.offset;
        if (offset === outline.duplicateTitleOffset) return null;
        const heading = byOffset.get(offset);
        return React.createElement(tag, { id: heading?.id, tabIndex: heading ? -1 : undefined }, children);
      }];
    }));
  }, [outline]);
  return (
    <MarkdownImagesContext.Provider value={onImage}><ReactMarkdown
      remarkPlugins={preserveSpacing?[remarkGfm, remarkBreaks, remarkMessageSpacing]:[remarkGfm, remarkBreaks]}
      components={{
        a: ({ href, children }) => (
          <a
            href={href}
            onClick={(event) => {
              if (href?.startsWith("#wiki/")) {
                event.preventDefault();
                onLink?.(decodeURIComponent(href.slice(6)));
              }
            }}
            target={href?.startsWith("http") ? "_blank" : undefined}
            rel="noreferrer"
          >
            {children}
          </a>
        ),
        img: MarkdownImage,
        ...headingComponents,
      }}
    >
      {markdown}
    </ReactMarkdown></MarkdownImagesContext.Provider>
  );
});
export default function ItemDetail({
  item: initial,
  bgmPlayback,onBgmChanged,
  expandedImage = false,
  onExpandedImageChange,
  collections,
  suggestions,
  onClose,
  onSaved,
  onFavorite,
  onGroupOrdered,
  onDetachGroup,
  onDelete,
  onRestore,
  onPurge,
  uploadFiles,
  notify,
  onSearch,
  onTagSearch,
  onOpen,
  onStep,
  onImageViewed,
  videoProgress,
  onBeforeItemChange,
  previousAvailable,
  nextAvailable,
  galleryBusy,
  galleryError,
  galleryPosition,
  galleryItems = [],
  galleryIndex = -1,
}) {
  const [item, setItem] = useState(initial);
  const groupMediaKind = item.kind === 'video' ? 'video' : 'image';
  useEffect(()=>{if(initial.version)setItem(previous=>({...previous,favorite:initial.favorite,version:initial.version}));},[initial.favorite,initial.version]);
  const [videoError, setVideoError] = useState(false);
  const [title, setTitle] = useState(initial.title);
  const [content, setContent] = useState(initial.content);
  const messageNote=initial.kind==='note'&&(initial.tags?.includes('微信')||initial.content.includes('<!-- znote-message:'));
  const [tags, setTags] = useState(initial.tags);
  const [collection, setCollection] = useState(initial.collection_id || "");
  const [noteIndex,setNoteIndex] = useState(null);
  const allImages = React.useMemo(()=>markdownImages(content,true),[content]);
  const noteImages = React.useMemo(()=>allImages.filter(i=>i.url.startsWith('/media/')).map((i,index)=>({...i,id:String(index),thumbnail_url:i.url.replace(/\/(original|thumbnail)(\?|$)/,'/thumbnail$2')})),[allImages]);
  useEffect(()=>{const id=noteImages[noteIndex]?.url.match(/^\/media\/([a-f0-9-]{36})\//i)?.[1];if(id&&!item.deleted_at)onImageViewed?.(id);},[noteImages[noteIndex]?.url,item.deleted_at]);
  const [editing, setEditing] = useState(
    initial.kind === "note" && !initial.id,
  );
  const reading = item.kind === 'note' && !messageNote && !item.deleted_at && !editing;
  const outline = React.useMemo(() => reading ? noteOutline(content, title) : null, [reading, content, title]);
  const readerPosition = useRef(0);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [noteInfoOpen, setNoteInfoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backlinks, setBacklinks] = useState([]);
  const [error, setError] = useState("");
  const [lightbox, setLightboxValue] = useState(initial.kind==='image'&&expandedImage?(initial.preview_url||initial.url):false);
  const setLightbox=value=>{setLightboxValue(value);if(initial.kind==='image')onExpandedImageChange?.(!!value);};
  const [copying, setCopying] = useState(false);
  const [sorting,setSorting] = useState(false);
  const [psdLayersOpen,setPsdLayersOpen] = useState(false);
  const [orderUndo,setOrderUndo] = useState(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const openSorting=async()=>{if(!dirty||await save())setSorting(true)};
  const externalImages = React.useMemo(()=>item.kind==='note'?allImages.filter(image=>!image.url.startsWith('/media/')):[],[item.kind,allImages]);
  const input = useRef();
  const imageArea = useRef(), noteArea = useRef(), lastWheel = useRef(0);
  const textarea = useRef();
  const dirty =
    title !== item.title ||
    content !== item.content ||
    JSON.stringify(tags) !== JSON.stringify(item.tags) ||
    collection !== (item.collection_id || "");
  const fields = { title, content, tags, collection_id: collection || null };
  const latestFields = useRef(fields); latestFields.current = fields;
  const applyDraft = value => { setTitle(value.title); setContent(value.content); setTags(value.tags); setCollection(value.collection_id || ''); setNoteInfoOpen(false); setEditing(true); };
  const exportCurrent = () => {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = (title || '未命名笔记').replace(/[\\/:*?"<>|]/g, '-') + '.md'; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const draft = useNoteDraft({ initial, item, fields, dirty, textarea, apply: applyDraft });
  useEffect(() => {
    if (item.id)
      api(`/api/items/${item.id}/backlinks`)
        .then(setBacklinks)
        .catch((e) => setError(e.message));
  }, [item.id]);
  useEffect(() => {
    const warn = (e) => {
      if (dirty && (item.kind !== 'note' || !draft.isPersisted())) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const close = async () => {
    if (busy) return;
    if (item.kind === 'note' && dirty && await draft.flush()) { onClose(); return; }
    if (!dirty || confirm("有尚未保存的修改，确定关闭吗？")) onClose();
  };
  const insertImages = (images) => {
    const text = images
      .map((i) => `![${i.title.replace(/[\[\]]/g, "")}](${i.preview_url||i.url})`)
      .join("\n\n");
    const pos = textarea.current?.selectionStart ?? content.length;
    setContent(
      (previous) =>
        `${previous.slice(0, pos)}\n\n${text}\n\n${previous.slice(pos)}`,
    );
    setEditing(true);
  };
  async function save() {
    setBusy(true);
    setError("");
    try {
      const value = { title, content, tags, collection_id: collection || null };
      if (item.id) { value.version = item.version; value.undo = true; }
      if (item.id && value.collection_id !== item.collection_id) onBeforeItemChange?.(item.kind==='note' ? [item.id,...noteImages.map(image=>image.url.match(/^\/media\/([^/]+)\//)?.[1])] : item.group_key ? [item.id,...galleryItems.map(image=>image.id)] : [item.id]);
      const movingGroup=isMediaGroup(item)&&value.collection_id!==item.collection_id;
      const result = movingGroup
        ? await send('/api/item-groups/move',{...value,id:item.id,move_note:true})
        : await send(`/api/items${item.id ? `/${item.id}` : ""}`,value,item.id?'PATCH':'POST');
      setItem(result);
      // Keep anything typed while a save or remote-image archive was pending.
      const pending = latestFields.current;
      if (pending.title === value.title) setTitle(result.title);
      if (pending.content === value.content) setContent(result.content);
      if (JSON.stringify(pending.tags) === JSON.stringify(value.tags)) setTags(result.tags);
      if (pending.collection_id === value.collection_id) setCollection(result.collection_id || "");
      onSaved(result);
      const failures=result.image_archive?.failures||[];
      if(failures.length)setError(`${failures.length} 张配图暂未归档：${failures[0].error}。可再次点击归档重试。`);
      notify(result.moved_count?`已移动整组 ${result.moved_count} ${item.kind==='video'?'个视频':'张图片'}${item.group_key?.startsWith('note:')?'及所属笔记':''}`:failures.length?'笔记已保存，部分配图尚未归档':result.image_archive?.archived?`已保存，${result.image_archive.archived} 张配图已归档`:'已保存',failures.length?null:result.undo);
      return result;
    } catch (e) {
      videoProgress?.allowItem(item.id);
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function step(delta) {
    if (busy || galleryBusy || copying || sorting) return;
    if (dirty && !(await save())) return;
    return onStep?.(delta);
  }
  async function detachCurrent(){
    if(busy||!onDetachGroup)return;
    const current=dirty?await save():item;if(!current)return;
    setBusy(true);setError('');
    try{const result=await onDetachGroup(current);if(result.item)setItem(result.item)}
    catch(e){setError(e.status?e.message:'尚未确认移出结果，请再次点击“移出图片组”；不会重复操作。')}
    finally{setBusy(false)}
  }
  const swipeDisabled=busy||galleryBusy||copying||sorting||!!lightbox;
  const imageSwipe=useImageSwipe({identity:item.id,disabled:swipeDisabled,onTap:()=>setLightbox(item.preview_url||item.url),onSwipe:delta=>{if(delta<0?previousAvailable:nextAvailable)void step(delta);}});
  const noteSwipe=useImageSwipe({identity:noteImages[noteIndex]?.url,disabled:swipeDisabled,onTap:()=>setLightbox(noteImages[noteIndex].url),onSwipe:delta=>setNoteIndex(i=>Math.max(0,Math.min(noteImages.length-1,i+delta)))});
  async function undoOrder() {
    if (busy || dirty || !orderUndo) return;
    const submitted = latestFields.current;
    setBusy(true); setError('');
    try {
      await send('/api/undo/' + orderUndo.id, {});
      const [fresh, order] = await Promise.all([api('/api/items/' + item.id), api(groupOrderPath({id:item.id,kind:groupMediaKind,groupKey:item.group_key,collectionId:item.collection_id}))]);
      setItem(fresh);
      const pending = latestFields.current;
      if (pending.title === submitted.title) setTitle(fresh.title);
      if (pending.content === submitted.content) setContent(fresh.content);
      if (JSON.stringify(pending.tags) === JSON.stringify(submitted.tags)) setTags(fresh.tags);
      if (pending.collection_id === submitted.collection_id) setCollection(fresh.collection_id || '');
      setNoteIndex(null); setOrderUndo(null);
      onGroupOrdered?.({...order,item:fresh}); onSaved(); notify('已恢复排序和封面');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function toggleFavorite() {
    if (busy || item.deleted_at) return;
    if(onFavorite){
      const current=dirty?await save():item;
      if(!current)return;
      setBusy(true);try{await onFavorite(current);}finally{setBusy(false);}return;
    }
    setBusy(true);
    try {
      const result = await send(`/api/items/${item.id}`, { version: item.version, favorite: !item.favorite, undo: true }, 'PATCH');
      setItem(result); onSaved(result);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(()=>{
    const el=noteIndex!==null?noteArea.current:imageArea.current;if(!el)return;
    const wheel=e=>{if(e.ctrlKey||e.metaKey||!e.deltaY||lightbox)return;e.preventDefault();if(busy||galleryBusy||Date.now()-lastWheel.current<220)return;lastWheel.current=Date.now();const delta=Math.sign(e.deltaY);if(noteIndex!==null)setNoteIndex(i=>Math.max(0,Math.min(noteImages.length-1,i+delta)));else if(delta<0?previousAvailable:nextAvailable)step(delta)};
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);
  });
  useEffect(() => {
    const key = e => {
      if (item.kind === 'note' && !item.deleted_at && e.target.closest?.('[role="dialog"]')?.classList.contains('note-detail') && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.isComposing && !copying && !sorting && !versionsOpen) { e.preventDefault(); if (!busy && !e.repeat && (!reading || dirty)) void save(); return; }
      if (lightbox || copying || sorting || busy || galleryBusy || e.repeat || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      const delta=['ArrowLeft','a','A'].includes(e.key)?-1:['ArrowRight','d','D'].includes(e.key)?1:0;
      if(noteIndex!==null){if(e.key==='Escape')setNoteIndex(null);if(delta){e.preventDefault();setNoteIndex(i=>Math.max(0,Math.min(noteImages.length-1,i+delta)))}return;}
      if(!['image','video'].includes(item.kind))return;
      if (delta && (delta<0?previousAvailable:nextAvailable)) { e.preventDefault(); step(delta); }
      if (e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFavorite(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const showNoteImage = useCallback(src => {
    setNoteIndex(Math.max(0, noteImages.findIndex(image => image.url === src)));
  }, [noteImages]);
  const followNoteLink = useCallback(query => {
    if (!dirty || confirm('尚未保存，确定离开吗？')) onSearch(query);
  }, [dirty, onSearch]);
  const sources = sourceLinks(item);
  const selectedCollection = noteInfoOpen ? collections.find(entry => entry.id === collection) : null;
  const tagsSearch = async tag => {
    if (!busy && (!dirty || await save())) onTagSearch?.(tag);
  };
  const bgmControls = <BgmControls item={item} playback={bgmPlayback} disabled={busy || dirty}
    onChanged={result => { setItem(result.item); onBgmChanged(result); }} />;
  const draftConflict = <DraftConflict draft={draft.candidate} current={item} onUse={draft.useCandidate}
    onDiscard={draft.discardCandidate} />;
  const relatedNoteButtons = backlinks.map(note => (
    <button key={note.id} onClick={() => {
      if (!dirty || confirm('尚未保存，确定离开吗？')) onOpen(note);
    }}><FileText size={14} />{note.title}<ArrowUpRight size={14} /></button>
  ));
  const readerActions = reading && (
    <div className="note-reader-actions">
      {outline.headings.length > 0 && (
        <button className="note-reader-outline-toggle" type="button" aria-haspopup="dialog" onClick={() => setOutlineOpen(true)}><List size={16} />目录</button>
      )}
      {item.id && (
        <IconButton label={item.favorite ? '取消收藏' : '收藏'} aria-pressed={!!item.favorite} disabled={busy} onClick={toggleFavorite}>
          <Star size={17} fill={item.favorite ? 'currentColor' : 'none'} />
        </IconButton>
      )}
      <button className="note-reader-icon-action" type="button" aria-label="笔记信息" aria-haspopup="dialog" title="笔记信息" onClick={() => setNoteInfoOpen(true)}>
        <Info size={17} /><span>资料</span>
      </button>
      <button className="note-reader-edit" type="button" onClick={() => setEditing(true)}><Pencil size={15} />编辑</button>
      {dirty && (
        <button className="primary" type="button" disabled={busy || !title.trim()} onClick={save}><Check size={15} />保存</button>
      )}
    </div>
  );
  return (
    <Dialog
      title={item.kind === 'video' ? '视频详情' : item.kind === "image" ? "图片详情" : "图文笔记"}
      onClose={close}
      className={`detail-dialog ${item.kind !== 'note' ? 'image-detail' : reading ? 'note-detail note-reading' : 'note-detail'}`}
      headerActions={readerActions}
      backButton={reading}
    >
      {reading ? (
        <NoteReader title={title} headings={outline.headings} position={readerPosition} outlineOpen={outlineOpen}
          onCloseOutline={() => setOutlineOpen(false)} byline={
            <div className="note-reader-byline">
              {(item.captured_at || item.updated_at) && <time dateTime={item.captured_at || item.updated_at}>{date(item.captured_at || item.updated_at)}</time>}
              {sources[0] && <a href={sources[0].url} target="_blank" rel="noreferrer">来源 · {sources[0].site}<ArrowUpRight size={13} /></a>}
              {item.bgm && (
                <button type="button" className="note-reader-play" onClick={() => {
                  if (bgmPlayback.playing) bgmPlayback.audio.current?.pause();
                  else void bgmPlayback.play();
                }}>{bgmPlayback.playing ? <Pause size={15} /> : <Play size={15} />}{bgmPlayback.playing ? '暂停配乐' : '播放配乐'}</button>
              )}
              {(draft.status || dirty) && <span role="status">{draft.status || '未保存'}</span>}
            </div>
          }>
          {draftConflict}
          {error && <div className="error" role="alert">{error}</div>}
          {bgmPlayback?.playbackError && <div className="error" role="alert"><Music2 size={15} /> {bgmPlayback.playbackError}</div>}
          {orderUndo && <button className="order-undo" disabled={busy || dirty} onClick={undoOrder}><Undo2 size={15} />撤销排序</button>}
          <div className="markdown-preview note-markdown-preview">
            {content ? <Markdown content={content} outline={outline} onImage={showNoteImage} onLink={followNoteLink} /> :
              <p className="muted">这里还是空白，点击「编辑」写下第一句话。</p>}
          </div>
        </NoteReader>
      ) : <div className="detail-content">
        {item.kind === 'video' && <div className="video-stage">
          <VideoPlayer suppressAudio={bgmPlayback?.playing} key={item.id} item={item} title={title} progress={videoProgress} onError={() => setVideoError(true)}/>
          <p>{item.width} × {item.height} · {bytes(item.bytes)} · {item.video_codec}{item.duration ? ` · ${Math.round(item.duration)} 秒` : ''}</p>
          {videoError && <p role="alert">浏览器无法播放此编码或文件。原视频已保存，可下载后使用本地播放器打开。</p>}
          <a href={item.url} download={title}>下载原视频</a>
          {isVideoGroup(item) && <>
            <div className="gallery-controls">
              <button disabled={!previousAvailable || busy || galleryBusy} onClick={() => step(-1)}>← 上一个</button>
              {galleryPosition && <span className="gallery-position" aria-live="polite">{galleryPosition}</span>}
              <button disabled={!nextAvailable || busy || galleryBusy} onClick={() => step(1)}>下一个 →</button>
            </div>
            <GalleryStrip items={galleryItems} index={galleryIndex} kind={item.kind} busy={busy||galleryBusy} required expectedCount={item.group_size ?? item.group_count} error={galleryError} onSelect={index=>step(index-galleryIndex)}/>
          </>}
        </div>}
        {item.kind === "image" && (
          <div className="image-stage">
            <button ref={imageArea} {...imageSwipe} onClick={() => setLightbox(item.preview_url||item.url)} aria-label="全屏查看图片" title="左右滑动或滚轮翻图 · 点击展开缩放">
              <img src={item.preview_url||item.url} alt={title} />
            </button>
            <span>
              {item.width} × {item.height} · {bytes(item.bytes)}{item.preview_url && ' · PSD 合成预览'}
              <a href={item.url} download={item.preview_url ? `${title.replace(/\.psd$/i,'')}.psd` : title}>
                <Download size={16} />
                {item.preview_url ? '下载 PSD 原文件' : '原图'}
              </a>
              {item.preview_url && <button type="button" onClick={() => setPsdLayersOpen(true)}><Layers size={15}/>查看图层</button>}
            </span>
            <div className="gallery-controls">
              <button disabled={!previousAvailable || busy || galleryBusy} onClick={() => step(-1)}>← 上一张</button>
              {galleryPosition && <span className="gallery-position" aria-live="polite">{galleryPosition}</span>}
              <button disabled={!nextAvailable || busy || galleryBusy} onClick={() => step(1)}>下一张 →</button>
              <HelpHint label="翻图快捷键">手机左右滑动翻图，点击展开后双指缩放；电脑用滚轮、A / D 或 ← / → 翻图，F 收藏。输入文字时不触发。</HelpHint>
            </div>
            <GalleryStrip items={galleryItems} index={galleryIndex} busy={busy||galleryBusy} onSelect={index=>step(index-galleryIndex)}/>
          </div>
        )}
        <div className="detail-editor">
          <div className="detail-editor-content">
          <div className={item.kind==='note'?'note-properties':'media-properties'}>
          {externalImages.length>0 && !item.deleted_at && <div className="note-archive-status" role="status">
            <span>{new Set(externalImages.map(i=>i.url)).size} 张配图尚未归档到本地</span>
            <button disabled={busy} onClick={save}><Download size={15}/>{busy?'正在归档…':'归档外部配图'}</button>
          </div>}
          {bgmControls}
          <div className="detail-title-row">
            <span className="eyebrow">
              {item.kind === "image"
                ? "VISUAL COLLECTION"
                : "A PLACE FOR YOUR THOUGHTS"}
            </span>
            {dirty && <span className="unsaved">未保存</span>}
          </div>
          {item.kind !== 'note' && !item.deleted_at && <div className="gallery-controls">
            {isMediaGroup(item)&&<button onClick={openSorting} disabled={busy}>调整顺序</button>}
            {isImageGroup(item)&&!item.group_key?.startsWith('note:')&&onDetachGroup&&<button onClick={detachCurrent} disabled={busy}><Unlink size={14}/>移出图片组</button>}
            <button onClick={toggleFavorite} disabled={busy}>{item.favorite?'取消收藏':'收藏'}</button>
            <button onClick={async () => { if (!dirty || await save()) setCopying(true); }} disabled={busy}>复用到其他知识库</button>
          </div>}
          {sources.length > 0 && <div className="source-info">{sources.map(({url, site}, index) => <p key={url}><a href={url} target="_blank" rel="noreferrer" title={url}>查看采集来源 · {site}{index > 0 ? `（${index + 1}）` : ''}</a>{index === 0 && item.captured_at && ` · ${new Date(item.captured_at).toLocaleString()}`}</p>)}</div>}
          {item.kind==='note'&&item.id&&!item.deleted_at&&<div className="gallery-controls"><button onClick={toggleFavorite} disabled={busy}><Star size={14}/>{item.favorite?'取消收藏':'收藏'}</button></div>}
          <label className="sr-only" htmlFor="item-title">
            标题
          </label>
          <input
            id="item-title"
            className="title-input"
            placeholder="给这个想法起个名字"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            disabled={!!item.deleted_at}
          />
          <div className="metadata-fields">
            <label>
              <span className="metadata-label"><BookOpen size={15} />{isMediaGroup(item)?'知识库 · 整组':'知识库'}</span>
              <select
                aria-label="所属知识库"
                value={collection}
                onChange={(e) => setCollection(e.target.value)}
                disabled={!!item.deleted_at}
              >
                <option value="">未分类</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_name || c.name}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="metadata-label"><Hash size={15} />标签<HelpHint label="标签操作">点击标签检索当前知识库的同标签资源；点击 X 移除标签，保存后生效。</HelpHint></span>
              <TagInput
                value={tags}
                onChange={setTags}
                onTagClick={tagsSearch}
                collection={collection||null}
                disabled={!!item.deleted_at}
              />
            </div>
          </div>
          </div>
          {item.kind === "note" ? (
            <>
              {draftConflict}
              <div className="editor-toolbar note-editor-toolbar" aria-label="笔记工具栏">
                <div className="note-editor-modes" role="group" aria-label="笔记显示方式">
                  <button
                    className={editing ? "selected" : ""}
                    aria-pressed={editing}
                    onClick={() => setEditing(true)}
                  >
                    <Pencil size={14} />
                    编辑
                  </button>
                  <button
                    className={!editing ? "selected" : ""}
                    aria-pressed={!editing}
                    onClick={() => setEditing(false)}
                  >
                    <Eye size={14} />
                    预览
                  </button>
                </div>
                <div className="note-editor-actions">
                {item.id && !item.deleted_at && <button title="版本记录" aria-label="版本记录" disabled={busy} onClick={() => setVersionsOpen(true)}><History size={16}/><span>版本记录</span></button>}
                <IconButton label="导出当前正文为 Markdown" onClick={exportCurrent}><Download size={15}/></IconButton>
                {noteImages.length>1&&!item.deleted_at&&<button title="调整配图顺序" onClick={openSorting} disabled={busy}><Layers size={16}/><span>调整配图顺序</span></button>}
                <button
                  onClick={() => input.current.click()}
                  disabled={busy || !!item.deleted_at}
                  title="插入图片"
                  aria-label="插入图片"
                >
                  <Image size={15} />
                  <span>插入图片</span>
                </button>
                </div>
              </div>
              {editing ? (
                <textarea
                  ref={draft.restorePosition}
                  className="markdown-editor"
                  aria-label="笔记正文"
                  placeholder={
                    "在这里写下想法…\n\n支持 Markdown、粘贴图片和 [[双向链接]]。"
                  }
                  value={content}
                  disabled={!!item.deleted_at || !draft.ready}
                  onSelect={draft.rememberPosition}
                  onScroll={draft.rememberPosition}
                  onChange={(e) => setContent(e.target.value)}
                  onPaste={async (e) => {
                    const files = [...e.clipboardData.files].filter((f) =>
                      f.type.startsWith("image/"),
                    );
                    if (files.length) {
                      e.preventDefault();
                      setBusy(true);
                      await uploadFiles(files, insertImages, collection || null);
                      setBusy(false);
                    }
                  }}
                />
              ) : messageNote ? (
                <MessageBlocks content={content} onChange={setContent} disabled={busy||!!item.deleted_at||!draft.ready} copyText={copyText} notify={notify}
                  render={text=><Markdown content={text} preserveSpacing onImage={showNoteImage} onLink={followNoteLink}/>}/>
              ) : (
                <div className="markdown-preview note-markdown-preview">
                  {content ? <Markdown content={content} onImage={showNoteImage} onLink={followNoteLink} /> :
                    <p className="muted">这里还是空白，点击「编辑」写下第一句话。</p>}
                </div>
              )}
            </>
          ) : (
            <section className="description-label">
              <div className="editor-toolbar"><strong>{item.kind === 'video' ? '关于这个视频' : '关于这张图片'}</strong><button onClick={()=>setEditing(!editing)}>{editing?'预览说明':'编辑说明'}</button></div>
              {editing ? <textarea
                aria-label={item.kind === 'video' ? '视频说明' : '图片说明'}
                placeholder="记录来源、用途，或者让你想到的事情…"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                disabled={!!item.deleted_at}
              /> : <div className="markdown-preview media-description"><Markdown content={mediaDescription(content)||'暂无说明'} onLink={onSearch}/></div>}
            </section>
          )}
          {item.id && (
            <div className="backlinks">
              <span>
                <Link size={14} />
                关联笔记 <b>{backlinks.length}</b>
              </span>
              {backlinks.length ? relatedNoteButtons : (
                <small>
                  {item.kind === "image"
                    ? "把图片插入笔记后，引用会出现在这里。"
                    : "在其他笔记中使用 [[笔记标题]] 建立连接。"}
                </small>
              )}
            </div>
          )}
          {item.kind !== 'note' && (
            <button
              className="copy-reference"
              onClick={async () => {
                try {
                  await copyText(`${item.kind === 'image' ? '!' : ''}[${title}](${item.url})`);
                  notify("Markdown 引用已复制，可粘贴到笔记中");
                } catch {
                  notify("复制失败，请在原图链接中手动复制地址");
                }
              }}
            >
              <Copy size={14} />
              复制 Markdown 引用
            </button>
          )}
          </div>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <div className="detail-bottom">
            <span>
              {orderUndo ? <button className="order-undo" disabled={busy||dirty} title={dirty?'请先保存当前修改，再撤销排序':'恢复本次排序前的顺序和封面'} onClick={undoOrder}><Undo2 size={15}/>撤销排序</button> : item.kind === 'note' && draft.status ? <span role="status">{draft.status}</span> :
              (item.id
                ? `更新于 ${date(item.updated_at)}`
                : "新的灵感，即将入库")}
            </span>
            <div>
              {item.id && !item.deleted_at && (
                <IconButton label="移至回收站" onClick={() => { onBeforeItemChange?.(item.kind==='note' ? [item.id,...noteImages.map(image=>image.url.match(/^\/media\/([^/]+)\//)?.[1])] : [item.id]); onDelete(item); }}>
                  <Trash2 size={17} />
                </IconButton>
              )}
              {item.deleted_at&&onPurge&&<button className="danger" onClick={()=>onPurge(item)}><Trash2 size={16}/>永久删除</button>}
              {item.deleted_at ? (
                <button className="primary" onClick={() => onRestore(item)}>
                  <RefreshCw size={16} />
                  恢复内容
                </button>
              ) : (
                <button
                  className="primary"
                  onClick={save}
                  disabled={busy || !title.trim()}
                >
                  {busy ? (
                    <Loader2 className="spin" size={16} />
                  ) : (
                    <Check size={16} />
                  )}
                  保存
                </button>
              )}
            </div>
          </div>
        </div>
      </div>}
      {reading && noteInfoOpen && (
        <Dialog title="笔记信息" className="note-reader-info" onClose={() => setNoteInfoOpen(false)}>
          <div className="note-reader-info-content">
            <dl>
              <div><dt>知识库</dt><dd>{selectedCollection?.display_name || selectedCollection?.name || '未分类'}</dd></div>
              {tags?.length > 0 && <div><dt>标签</dt><dd className="note-reader-info-tags">{tags.map(tag => <button key={tag} type="button" onClick={() => tagsSearch(tag)}>{tag}</button>)}</dd></div>}
              {sources.length > 0 && <div><dt>采集来源</dt><dd>{sources.map(({ url, site }) => <p key={url}><a href={url} target="_blank" rel="noreferrer" title={url}>{site}<ArrowUpRight size={13} /></a></p>)}</dd></div>}
              {item.captured_at && <div><dt>采集时间</dt><dd>{new Date(item.captured_at).toLocaleString()}</dd></div>}
              {item.updated_at && <div><dt>更新时间</dt><dd>{new Date(item.updated_at).toLocaleString()}</dd></div>}
            </dl>
            {relatedNoteButtons.length > 0 && <div className="backlinks"><span><Link size={14} />关联笔记</span>{relatedNoteButtons}</div>}
            {bgmControls}
            {externalImages.length > 0 && (
              <div className="note-archive-status" role="status">
                <span>{new Set(externalImages.map(image => image.url)).size} 张配图尚未归档到本地</span>
                <button disabled={busy} onClick={save}><Download size={15} />{busy ? '正在归档…' : '归档外部配图'}</button>
              </div>
            )}
            {error && <div className="error" role="alert">{error}</div>}
            <div className="note-reader-info-actions">
              {item.id && <button title="版本记录" disabled={busy} onClick={() => setVersionsOpen(true)}><History size={16} />版本记录</button>}
              <button type="button" onClick={exportCurrent}><Download size={15} />导出 Markdown</button>
              {noteImages.length > 1 && <button disabled={busy} onClick={openSorting}><Layers size={16} />调整配图顺序</button>}
            </div>
          </div>
        </Dialog>
      )}
      <input
        type="file"
        ref={input}
        accept="image/*"
        multiple
        hidden
        onChange={async (e) => {
          const files = [...e.target.files];
          e.target.value = "";
          setBusy(true);
          await uploadFiles(files, insertImages, collection || null);
          setBusy(false);
        }}
      />
      {psdLayersOpen && item.preview_url && <PsdLayerDialog item={item} onClose={() => setPsdLayersOpen(false)}/>}
      {lightbox && <ZoomViewer src={lightbox} alt={noteIndex!==null?noteImages[noteIndex]?.alt:title} onClose={()=>setLightbox(false)} busy={busy||galleryBusy}
        previousAvailable={noteIndex!==null?noteIndex>0:previousAvailable} nextAvailable={noteIndex!==null?noteIndex<noteImages.length-1:nextAvailable}
        position={noteIndex!==null?`第 ${noteIndex+1} / ${noteImages.length} 张`:galleryPosition}
        onStep={delta=>{if(noteIndex!==null){const index=noteIndex+delta;if(noteImages[index]){setNoteIndex(index);setLightbox(noteImages[index].url);}}else return step(delta);}}/>}
      {noteIndex!==null && noteImages[noteIndex] && <Dialog title="笔记配图" className="note-gallery-dialog" onClose={()=>setNoteIndex(null)}><button className="note-gallery-stage" ref={noteArea} {...noteSwipe} aria-label="展开笔记配图" onClick={()=>setLightbox(noteImages[noteIndex].url)}><img className="note-gallery-image" src={noteImages[noteIndex].url} alt={noteImages[noteIndex].alt}/></button><div className="gallery-controls">{!item.deleted_at&&<button disabled={busy} onClick={openSorting}>调整顺序</button>}<button disabled={!noteIndex} onClick={()=>setNoteIndex(i=>i-1)}>← 上一张</button><span>第 {noteIndex+1} / {noteImages.length} 张</span><button disabled={noteIndex===noteImages.length-1} onClick={()=>setNoteIndex(i=>i+1)}>下一张 →</button></div><GalleryStrip items={noteImages} index={noteIndex} onSelect={setNoteIndex}/></Dialog>}
      {versionsOpen && <React.Suspense fallback={null}><NoteVersions item={{...item,title,content}} onClose={() => setVersionsOpen(false)} onUse={async value => { if (!(await draft.keepCurrent())) return false; applyDraft({...value,collection_id:collection||null}); return true; }}/></React.Suspense>}
      {sorting && <GroupOrderDialog id={item.id} kind={groupMediaKind} groupKey={item.group_key} collectionId={item.collection_id} onClose={()=>setSorting(false)} onDone={result=>{setItem(result.item);setContent(result.item.content);setNoteIndex(null);setOrderUndo(result.undo);onGroupOrdered?.(result);onSaved(result);notify(`顺序已保存，首个${item.kind==='video'?'视频':'图片'}为封面`,result.undo);}}/>}
      {copying && <OrganizeDialog copy items={[item]} collections={collections} onClose={() => setCopying(false)} onDone={() => { onSaved(); notify('已复用原图到目标知识库'); }} />}
    </Dialog>
  );
}
