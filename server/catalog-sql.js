// Group identity is scoped by collection in all queries that use it.
// Keep the expression identical in the queries and the SQLite index.
export const cardIdentity = "CASE WHEN kind IN ('image','video') AND NULLIF(group_key,'') IS NOT NULL THEN kind||':group:'||group_key ELSE 'item:'||id END";

// Keep updated_at DESC, id ASC after the position so a tied cover has the
// same traversal order as the existing library and global browse indexes.
export const catalogIndex = `CREATE INDEX IF NOT EXISTS items_catalog_cards ON items(
  deleted_at, collection_id, ${cardIdentity}, COALESCE(group_order,group_index), updated_at DESC, id, kind, favorite, bytes, group_title
) WHERE deleted_at IS NULL`;

export function catalogStats(scopeSql) {
  return `SELECT coalesce(sum(n),0) total,
    coalesce(sum(n) FILTER (WHERE kind='image'),0) images,
    coalesce(sum(n) FILTER (WHERE kind='video'),0) videos,
    coalesce(sum(n) FILTER (WHERE kind='note'),0) notes,
    coalesce(sum(favorites),0) favorites, coalesce(sum(bytes),0) bytes,
    count(*) total_cards, count(*) FILTER (WHERE has_favorite) favorite_cards,
    count(*) FILTER (WHERE kind='image') image_cards,
    count(*) FILTER (WHERE kind='video') video_cards
    FROM (SELECT kind,count(*) n,sum(bytes) bytes,sum(favorite) favorites,max(favorite=1) has_favorite
      FROM items WHERE deleted_at IS NULL${scopeSql} GROUP BY collection_id,${cardIdentity})`;
}

export function itemTextFilter(query, grouped) {
  const like = `%${query}%`;
  const group = grouped ? 'group_title LIKE ?' : "group_manual=1 AND group_key NOT LIKE 'note:%' AND group_title LIKE ?";
  const columns = 'title LIKE ? OR content LIKE ? OR tags LIKE ?';
  const args = Array(4).fill(like);
  if ([...query].length < 3) return { sql: `${columns} OR (${group})`, args };
  // A quoted trigram phrase provides candidates from all three columns in one
  // index pass. Recheck LIKE to retain its exact Unicode case semantics.
  if (!/[%_\u0000]/.test(query)) return {
    // CASE guarantees the full text is read only for actual FTS hits. With
    // AND SQLite may evaluate the three LIKE expressions before the index.
    sql: `CASE WHEN rowid IN (SELECT rowid FROM items_search WHERE items_search MATCH ?) THEN (${columns}) ELSE 0 END OR (${group})`,
    args: ['"' + query.replaceAll('"','""') + '"', ...args],
  };
  return {
    sql: `rowid IN (SELECT rowid FROM items_search WHERE title LIKE ? UNION SELECT rowid FROM items_search WHERE content LIKE ? UNION SELECT rowid FROM items_search WHERE tags LIKE ?) OR (${group})`,
    args,
  };
}
