// Only retain membership/order and cover counts. Always read the current
// summary or full item for the requested page, never cache content or media.
export function createCatalogPages(db) {
  db.exec('CREATE TEMP TABLE catalog_generation(n INTEGER); INSERT INTO catalog_generation VALUES(0)');
  for (const event of ['insert','update','delete']) {
    db.exec(`CREATE TEMP TRIGGER catalog_${event} AFTER ${event} ON main.items
      BEGIN UPDATE catalog_generation SET n=n+1; END`);
  }
  const local=db.prepare('SELECT n FROM catalog_generation');
  const external=db.prepare('PRAGMA data_version');
  const cache=new Map();
  let generation, size=0;
  return function page({clause,args,sort,cardRows,projection,limit,offset,anchor}) {
    const current=local.get().n+':'+external.get().data_version;
    if (current!==generation) {
      cache.clear();size=0;generation=current;
    }
    const key=JSON.stringify([clause,args,sort,!!cardRows]);
    let ids=cache.get(key);
    if(ids===null)return null;
    if (!ids) {
      const sql=cardRows
        ? `SELECT items.id,cards.first_group_index,cards.group_count FROM (${cardRows}) cards
           JOIN items ON items.rowid=cards.representative ORDER BY ${sort}`
        : `SELECT id FROM items WHERE ${clause} ORDER BY ${sort}`;
      // Avoid allocating thousands of SQLite result objects on the first page.
      const record=cardRows?'json_array(id,first_group_index,group_count)':'json_array(id)';
      ids=JSON.parse(db.prepare(`SELECT json_group_array(${record}) AS list FROM (${sql} LIMIT 50001)`).get(...args).list);
      const oversized=ids.length>50000;
      if(oversized)ids=[];
      while (cache.size>=8 || size+ids.length>100000) {
        const oldest=cache.keys().next().value;
        size-=cache.get(oldest)?.length||0;
        cache.delete(oldest);
      }
      if(oversized){cache.set(key,null);return null;}
      size+=ids.length;
    } else cache.delete(key);
    cache.set(key,ids);
    if(anchor) offset=Math.floor(Math.max(0,ids.findIndex(row=>row[0]===anchor))/limit)*limit;
    const part=ids.slice(offset,offset+limit);
    const result=db.prepare(`SELECT ${projection} FROM items WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(part.map(row=>row[0])));
    const byId=new Map(result.map(row=>[row.id,row]));
    if(byId.size!==part.length)return null;
    const rows=part.map(([id,first_group_index,group_count])=>cardRows
      ? {...byId.get(id),first_group_index,group_count}:byId.get(id));
    return {rows,offset,total:ids.length};
  };
}
