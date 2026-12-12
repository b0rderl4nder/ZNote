export const PAGE_SIZE = 60;
export const WINDOW_LIMIT = 300;

const changed = () => Object.assign(Error('内容分页已变化，请刷新后继续浏览'), { code: 'PAGE_WINDOW_CHANGED' });
export const isPageConflict = error => error?.status === 409 || error?.code === 'PAGE_WINDOW_CHANGED';
export const hasCollectionCursor = value => Number.isInteger(value) && value >= 0;

// Pages belong to one server event cursor. Never silently deduplicate a shifted
// offset: that would make later pages skip records.
export function extendPageWindow(items, offset, page, previous) {
  const expected = previous ? Math.max(0, offset - PAGE_SIZE) : offset + items.length;
  const known = new Set(items.map(row => row.id));
  if (page.offset !== expected || !page.items.length || page.items.some(row => known.has(row.id))) throw changed();
  const combined = previous ? [...page.items, ...items] : [...items, ...page.items];
  const remove = Math.max(0, Math.ceil((combined.length - WINDOW_LIMIT) / PAGE_SIZE) * PAGE_SIZE);
  return {
    items: previous ? combined.slice(0, combined.length - remove) : combined.slice(remove),
    offset: previous ? page.offset : offset + remove,
    trimmed: remove > 0,
  };
}

// Recover one interrupted turn. Fetch only the bounded window around the
// current card, under a fresh cursor. Commit nothing if it changes again.
export async function recoverPageWindow({ items, offset, previous, anchorId, read }) {
  const index = Math.max(0, items.findIndex(row => row.id === anchorId));
  const oldAnchor = items[index]?.id;
  const seed = await read(0, { anchor: oldAnchor });
  const cursor = seed.event_cursor, collectionCursor = seed.collection_cursor, total = seed.total;
  let latest = cursor;
  if (!total) return { items: [], offset: 0, total, cursor, collectionCursor };
  const position = seed.items.findIndex(row => row.id === oldAnchor);
  // When a card was deleted, stay near its former position. The server
  // returns the first page when it can't find an anchor; that may be far away.
  const shift = position < 0 ? 0 : seed.offset + position - (offset + index);
  const length = Math.min(WINDOW_LIMIT, (Math.ceil(items.length / PAGE_SIZE) + 1) * PAGE_SIZE);
  const nextStart = previous ? offset - PAGE_SIZE : offset + Math.max(0, items.length + PAGE_SIZE - length);
  const lastPage = Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE;
  const start = Math.max(0, Math.min(lastPage, Math.round((nextStart + shift) / PAGE_SIZE) * PAGE_SIZE));
  const rows = [], end = Math.min(total, start + length);
  for (let at = start; at < end; at += PAGE_SIZE) {
    const page = at === seed.offset ? seed : await read(at, { cursor, collectionCursor });
    const sameRevision = hasCollectionCursor(collectionCursor) && hasCollectionCursor(page.collection_cursor)
      ? page.collection_cursor === collectionCursor : page.event_cursor === cursor;
    if (!sameRevision || page.total !== total || page.offset !== at ||
        page.items.length !== Math.min(PAGE_SIZE, total - at)) throw changed();
    latest = Math.max(latest, page.event_cursor);
    rows.push(...page.items);
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw changed();
  return {items: rows, offset: start, total, cursor: latest, collectionCursor};
}

// A removed card should leave the reader with a surviving neighbour at the
// same screen position. Also covers large changes to sort order or grouping.
export function recoverScrollAnchor(anchor, before, after) {
  if (!anchor || !after.length) return null;
  const ids = new Set(after.map(row => row.id));
  if (ids.has(anchor.id)) return anchor;
  const index = before.findIndex(row => row.id === anchor.id);
  for (let distance = 1; index >= 0 && distance < before.length; distance++) {
    for (const row of [before[index + distance], before[index - distance]]) {
      if (row && ids.has(row.id)) return {...anchor, id: row.id};
    }
  }
  return {...anchor, id: after[0].id};
}
