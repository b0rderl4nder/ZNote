import {createHash} from 'node:crypto';
import {z} from 'zod';

const targets = z.array(z.object({id:z.string(), version:z.number().int().positive()})).min(1).max(10000);
const previewInput = z.object({items:targets, collection_id:z.string().nullable()});
const applyInput = z.object({
  items:targets,
  collection_id:z.string().nullable().optional(),
  favorite:z.boolean().optional(),
  skip_conflicts:z.boolean().default(false),
  merge_conflicts:z.boolean().default(false),
  preview_revision:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).refine(value => value.collection_id !== undefined || value.favorite !== undefined);

export function registerBatchOrganize({app, db, fail, getItem, validateCollection, mediaCollision, runUndo, now, event, serialize, maxTags}) {
  const readGroup = db.prepare(`SELECT id,version,title FROM items WHERE group_key=? AND collection_id IS ?
    AND deleted_at IS NULL ORDER BY group_index,id`);
  const readNote = db.prepare(`SELECT * FROM items WHERE id=? AND kind='note'
    AND collection_id IS ? AND deleted_at IS NULL`);
  const noteReferences = db.prepare("SELECT content FROM items WHERE kind='note' AND instr(content,'/media/')>0");
  const albumReference = db.prepare('SELECT 1 FROM album_items WHERE item_id=? LIMIT 1');
  const pluginReference = db.prepare(`SELECT 1 FROM settings WHERE (key GLOB 'plugin.state:*' OR key GLOB 'plugin.library:*')
    AND instr(value,?)>0 LIMIT 1`);
  const update = db.prepare(`UPDATE items SET collection_id=?, favorite=COALESCE(?,favorite),
    updated_at=?, version=version+1 WHERE id=?`);
  const mergeMetadata = db.prepare(`UPDATE items SET content=?, tags=?, favorite=?,
    updated_at=?, version=version+1 WHERE id=?`);
  const trashDuplicate = db.prepare('UPDATE items SET deleted_at=?,updated_at=?,version=version+1 WHERE id=?');
  const updateItem = (row, target, favorite) => {
    update.run(target, favorite === undefined ? null : +favorite, now(), row.id);
    event('item.updated', row.id);
  };
  function readSelection(items) {
    if (new Set(items.map(row => row.id)).size !== items.length) throw fail(400,'内容 ID 不可重复');
    return items.map(({id,version}) => {
      const row = getItem(id);
      if (row.deleted_at || row.version !== version) throw fail(409,'部分内容已被修改或删除，请刷新后重试');
      return row;
    });
  }
  function mergeDetails(row, duplicate, usedInNote) {
    if (row.kind !== 'image' || duplicate.kind !== 'image') return {reason:'仅支持合并重复图片'};
    if (row.bgm) return {reason:'来源条目有配乐'};
    if (usedInNote(row.id)) return {reason:'来源图片被笔记引用'};
    if (albumReference.get(row.id)) return {reason:'来源图片已加入相册'};
    if (pluginReference.get(JSON.stringify(row.id))) return {reason:'来源图片被知识库插件引用'};
    const tags = [...new Set([...JSON.parse(duplicate.tags), ...JSON.parse(row.tags)])];
    const title = row.title !== duplicate.title ? '合并来源条目：'+row.title : '';
    const source = row.source_url && row.source_url !== duplicate.source_url ? '来源链接：'+row.source_url : '';
    const content = [duplicate.content, title, source, row.content !== duplicate.content ? row.content : ''].filter(Boolean).join('\n\n');
    if (tags.length > maxTags || content.length > 500000) return {reason:'合并后的标签或备注超过上限'};
    return {tags:JSON.stringify(tags), content, favorite:+(row.favorite || duplicate.favorite)};
  }
  function sameIdentity(row, other) {
    if (row.group_key?.startsWith('note:')) return row.group_key === other.group_key && row.group_index === other.group_index;
    const indexed = row.group_key || /^https:\/\/www\.pixiv\.net\/artworks\/\d+$/.test(row.source_url || '');
    return !indexed || (row.source_url === other.source_url && row.group_index === other.group_index);
  }
  function planMove(originals, target) {
    const units = new Map();
    const selectedIds = new Set(originals.map(row => row.id));
    for (const row of originals) {
      const group = row.kind === 'note' ? 'note:'+row.id : row.group_key;
      const key = JSON.stringify([row.collection_id,group ? 'group' : 'item',group || row.id]);
      if (!units.has(key)) units.set(key, []);
      units.get(key).push(row);
    }
    const movable = [], alreadyThere = [], linked = [], merges = [], conflicts = [];
    const reserved = new Map();
    const projected = new Map();
    const revisions = originals.map(row => [row.id,row.version]);
    let referenced;
    function usedInNote(id) {
      if (!referenced) {
        referenced = new Set();
        for (const {content} of noteReferences.iterate()) {
          for (const match of content.matchAll(/\/media\/([^/\s]+)\//g)) referenced.add(match[1]);
        }
      }
      return referenced.has(id);
    }
    let conflictItems = 0, mergeGroups = 0;
    for (const rows of units.values()) {
      const first = rows[0];
      if (first.collection_id === target) { alreadyThere.push(...rows); continue; }
      const selectedNote = rows.find(row => row.kind === 'note');
      const sourceGroup = selectedNote ? 'note:'+selectedNote.id : first.group_key;
      const members = sourceGroup ? readGroup.all(sourceGroup, first.collection_id) : [];
      const autoNote = !selectedNote && sourceGroup?.startsWith('note:') && members.every(row => selectedIds.has(row.id))
        ? readNote.get(sourceGroup.slice(5), first.collection_id) : null;
      const note = selectedNote || autoNote;
      const extra = note ? [...members, note].filter(row => !selectedIds.has(row.id)).map(row=>getItem(row.id)) : [];
      revisions.push(...extra.map(row => [row.id,row.version]));
      const candidates = [...rows, ...extra].filter(row => row.hash);
      const matches = [];
      for (const row of candidates) {
        const destination = mediaCollision(row,target);
        if (destination) {
          revisions.push([destination.id,destination.version]);
          const duplicate = projected.get(destination.id) || destination;
          matches.push({row, duplicate, ...mergeDetails(row,duplicate,usedInNote)});
        } else {
          const pending = reserved.get(row.hash)?.find(other => sameIdentity(row,other));
          if (pending) matches.push({row,duplicate:pending,reason:'本次选择已有另一项将移入目标库'});
        }
      }
      if (note && !matches.length && members.length) {
        const destination = readGroup.all(sourceGroup,target)[0];
        if (destination) {
          revisions.push([destination.id,destination.version]);
          matches.push({row:note,duplicate:destination,reason:'目标库已有此笔记的配图组'});
        }
      }
      if (!matches.length) {
        movable.push(...rows);
        linked.push(...extra);
        for (const row of candidates) {
          if (!reserved.has(row.hash)) reserved.set(row.hash, []);
          reserved.get(row.hash).push(row);
        }
        continue;
      }
      const targetGroup = matches[0].duplicate.group_key;
      let wholeGroup = false;
      if (!note && sourceGroup && !sourceGroup.startsWith('note:') && targetGroup && !targetGroup.startsWith('note:')
          && members.length === rows.length && matches.length === rows.length && matches.every(match => !match.reason && match.duplicate.group_key === targetGroup)) {
        const destinations = readGroup.all(targetGroup,target);
        const matchingIds = new Map(matches.map(match => [match.row.id,match.duplicate.id]));
        wholeGroup = destinations.length === members.length && members.every((row,index) => matchingIds.get(row.id) === destinations[index].id);
      }
      if (wholeGroup) mergeGroups++;
      conflictItems += rows.length;
      for (const match of matches) {
        const {row,duplicate} = match;
        const mergeable = wholeGroup || (!match.reason && rows.length === 1 && !row.group_key && !duplicate.group_key);
        conflicts.push({
          id:row.id, title:row.title, target_title:duplicate.title,
          ...(row.hash ? {thumbnail_url:`/media/${row.id}/thumbnail`} : {}),
          mergeable,
          ...(mergeable ? {} : {reason:match.reason || '需为两组相同且选完整的图片组'}),
        });
        if (mergeable) {
          merges.push(match);
          projected.set(duplicate.id,{...duplicate,tags:match.tags,content:match.content,favorite:match.favorite});
        }
      }
    }
    // Moving metadata and retaining duplicates for undo never unlinks a file.
    const preview = {
      movable_count:movable.length,
      already_count:alreadyThere.length,
      linked_count:linked.length,
      mergeable_count:merges.length,
      mergeable_group_count:mergeGroups,
      skipped_count:conflictItems,
      blocked_count:conflictItems-merges.length,
      conflict_count:conflicts.length,
      reclaimable_bytes:0,
      items:conflicts.slice(0,100),
    };
    const disposition = [movable.map(row=>row.id), alreadyThere.map(row=>row.id), linked.map(row=>row.id),
      merges.map(({row,duplicate})=>[row.id,duplicate.id]), conflicts.map(({id,mergeable,reason})=>[id,mergeable,reason])];
    preview.revision = createHash('sha256').update(JSON.stringify([target,revisions,disposition])).digest('hex');
    return {preview,movable,alreadyThere,linked,merges};
  }
  function moveConflict(preview, message) {
    return Object.assign(fail(409,message),{moveConflicts:preview});
  }
  app.post('/api/items/batch-organize/preview',(req,res) => {
    const input = previewInput.parse(req.body);
    validateCollection(input.collection_id);
    res.json(planMove(readSelection(input.items),input.collection_id).preview);
  });
  app.post('/api/items/batch-organize',(req,res) => {
    const input = applyInput.parse(req.body);
    const moving = input.collection_id !== undefined;
    if (moving) validateCollection(input.collection_id);
    if (input.merge_conflicts && (!moving || req.body.undo !== true || input.skip_conflicts))
      throw fail(400,'合并重复项需要指定目标知识库并启用撤销');
    const {result, undo:receipt} = runUndo(req,'批量整理',() => {
      const originals = readSelection(input.items);
      if (!moving) {
        for (const row of originals) updateItem(row,row.collection_id,input.favorite);
        return {items:originals.map(row=>serialize(getItem(row.id))),skipped_count:0,merged_count:0,moved_count:originals.length};
      }
      const {preview,movable,alreadyThere,linked,merges} = planMove(originals,input.collection_id);
      if (input.preview_revision && input.preview_revision !== preview.revision)
        throw moveConflict(preview,'目标库内容已变化，请确认更新后的预检结果');
      if (preview.skipped_count && !input.skip_conflicts && !input.merge_conflicts)
        throw moveConflict(preview,'目标知识库存在重复内容');
      for (const row of linked) updateItem(row,input.collection_id);
      const changed = [...movable];
      if (input.favorite !== undefined) changed.push(...alreadyThere.filter(row => row.favorite !== +input.favorite));
      for (const row of changed) updateItem(row,input.collection_id,input.favorite);
      const appliedMerges = input.merge_conflicts ? merges : [];
      for (const {row,duplicate,tags,content,favorite} of appliedMerges) {
        const date = now();
        mergeMetadata.run(content,tags,input.favorite === undefined ? favorite : +input.favorite,date,duplicate.id);
        trashDuplicate.run(date,date,row.id);
        event('item.updated',duplicate.id);
        event('item.deleted',row.id);
      }
      const items = [...changed,...appliedMerges.map(merge=>merge.row)].map(row=>serialize(getItem(row.id)));
      return {items,skipped_count:preview.skipped_count-appliedMerges.length,
        merged_count:appliedMerges.length,moved_count:changed.length};
    });
    res.json({...result,undo:receipt});
  });
}
