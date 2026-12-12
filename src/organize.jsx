import React, { useEffect, useState } from 'react';
import { Dialog } from './ui.jsx';
import { api, bytes, send } from './api.js';
import { HelpHint } from './HelpHint.jsx';
import './organize.css';

export function OrganizeDialog({ items, collections, onClose, onDone, copy = false }) {
  const [collection, setCollection] = useState('');
  const [favorite, setFavorite] = useState('keep');
  const [move, setMove] = useState(copy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const selection = items.map(({id,version}) => ({id,version}));
  const previewBody = move && !copy ? JSON.stringify({items:selection,collection_id:collection || null}) : '';
  const currentReview = review?.key === previewBody ? review : null;
  const preview = currentReview?.result;
  useEffect(() => {
    if (!previewBody) return;
    const controller = new AbortController();
    api('/api/items/batch-organize/preview',{method:'POST',body:previewBody,signal:controller.signal}).then(result => {
      if (!controller.signal.aborted) setReview({key:previewBody,result});
    }).catch(error => {
      if (!controller.signal.aborted) setReview({key:previewBody,error:error.message});
    });
    return () => controller.abort();
  },[previewBody,attempt]);
  function resetReview() {
    setReview(null);
    setError('');
  }
  async function save(conflictAction) {
    setBusy(true); setError('');
    try {
      let result;
      if (copy) {
        await send(`/api/items/${items[0].id}/copy`, { collection_id: collection || null });
      } else {
        result = await send('/api/items/batch-organize', {
          undo: true,
          items: selection,
          ...(move ? { collection_id: collection || null, preview_revision:preview?.revision } : {}),
          ...(conflictAction === 'skip' ? { skip_conflicts: true } : {}),
          ...(conflictAction === 'merge' ? { merge_conflicts: true } : {}),
          ...(favorite !== 'keep' ? { favorite: favorite === 'yes' } : {}),
        });
      }
      if (result && !result.items.length) {
        setError('没有可移动的内容，当前选择已保留。');
        return;
      }
      onDone(result); onClose();
    } catch (e) {
      if (e.moveConflicts?.revision) setReview({key:previewBody,result:e.moveConflicts});
      setError(e.message);
    }
    finally { setBusy(false); }
  }
  const hasConflicts = Boolean(preview?.skipped_count);
  const canMerge = Boolean(preview?.mergeable_count);
  const canSave = copy || (move ? preview && (preview.movable_count > 0 || (preview.already_count > 0 && favorite !== 'keep')) : favorite !== 'keep');
  return <Dialog className="small-dialog organize-dialog" title={copy ? '复用到其他知识库' : `批量整理 ${items.length} 项内容`} onClose={() => !busy && onClose()}>
    <div className="organize-body">
      <div className="organize-section">
      {copy ? <div className="organize-heading">目标知识库 <HelpHint label="复用内容">原图只保存一份。新条目拥有独立标题、说明、标签与收藏状态。</HelpHint></div> :
        <label className="organize-toggle"><input type="checkbox" disabled={busy} checked={move} onChange={e => {setMove(e.target.checked);resetReview();}} /><span>移动到知识库</span></label>}
      <select aria-label="整理目标知识库" disabled={!move || busy} value={collection} onChange={e => {setCollection(e.target.value);resetReview();}}>
        <option value="">未分类</option>{collections.map(c => <option key={c.id} value={c.id}>{c.display_name || c.name}</option>)}
      </select>
      </div>
      {!copy && <label className="organize-section">收藏状态<select aria-label="批量收藏状态" value={favorite} onChange={e => setFavorite(e.target.value)} disabled={busy}>
        <option value="keep">保持原状态</option><option value="yes">全部收藏</option><option value="no">全部取消收藏</option>
      </select></label>}
      {error && <p role="alert" className="error">{error}</p>}
      {previewBody && !currentReview && <p role="status" className="organize-check">正在检查目标知识库…</p>}
      {currentReview?.error && <div className="organize-preview-error">
        <p role="alert" className="error">{currentReview.error}</p>
        <button onClick={() => {resetReview();setAttempt(value => value+1);}}>重新检查</button>
      </div>}
      {preview && <MovePreview preview={preview} />}
      <div className="organize-actions">
        <button onClick={onClose} disabled={busy}>取消</button>
        {(!hasConflicts || canSave) && <button className={canMerge?'':'primary'} disabled={busy || !canSave} onClick={() => save(hasConflicts?'skip':undefined)}>
          {busy ? '正在整理…' : hasConflicts ? `跳过 ${preview.skipped_count} 项，继续整理` : '确认整理'}
        </button>}
        {canMerge && <button className="primary" disabled={busy} onClick={() => save('merge')}>
          {busy ? '正在整理…' : '合并重复项并继续'}
        </button>}
      </div>
    </div>
  </Dialog>;
}

function MovePreview({preview}) {
  return <div className="organize-preview">
    <div className="organize-heading">迁移预检 <HelpHint label="迁移与占用说明">
      移动沿用原文件。合并保留目标条目和标签、备注，来源条目先进入回收站，可撤销。
      原文件仍有引用时，就算清空回收站也不会释放该文件的空间。
    </HelpHint></div>
    <div className="organize-totals" role="status">
      <span>可移动 <b>{preview.movable_count}</b> 项</span>
      <span>可合并 <b>{preview.mergeable_count}</b> 项{preview.mergeable_group_count > 0 && `（${preview.mergeable_group_count} 组）`}</span>
      <span>仍留原库 <b>{preview.blocked_count}</b> 项</span>
      <span>立即释放 <b>{bytes(preview.reclaimable_bytes)}</b></span>
      {preview.already_count > 0 && <span>已在目标库 <b>{preview.already_count}</b> 项</span>}
      {preview.linked_count > 0 && <span>关联笔记或配图随行 <b>{preview.linked_count}</b> 项</span>}
    </div>
    {preview.conflict_count > 0 && <details>
      <summary>查看 {preview.conflict_count} 项冲突</summary>
      <ul className="organize-conflicts" tabIndex={0} aria-label="冲突内容">
        {preview.items.map(row => <li key={row.id}>
          {row.thumbnail_url && <img src={row.thumbnail_url} alt="" loading="lazy" />}
          <span>{row.title}（目标库已有「{row.target_title}」）
            <small>{row.mergeable ? '可合并' : row.reason || '保留原条目'}</small>
          </span>
        </li>)}
      </ul>
      {preview.conflict_count > preview.items.length && <small>仅列出前 {preview.items.length} 项，以上统计包含全部冲突。</small>}
    </details>}
  </div>;
}
