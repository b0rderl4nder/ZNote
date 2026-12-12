import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { cardIdentity, catalogIndex, catalogStats, itemTextFilter } from '../server/catalog-sql.js';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE items(id PRIMARY KEY,title,content,tags,kind,collection_id,group_key,group_title,
    group_manual DEFAULT 0,group_order,group_index DEFAULT 0,updated_at,deleted_at,favorite DEFAULT 0,bytes);
    CREATE VIRTUAL TABLE items_search USING fts5(title,content,tags,content='items',content_rowid='rowid',tokenize='trigram');`);
  return db;
}

test('indexed text candidates keep LIKE semantics and respect grouped and manual titles', t => {
  const db = fixture(t);
  const add = db.prepare('INSERT INTO items(id,title,content,tags,group_title,group_key,group_manual) VALUES(?,?,?,?,?,?,?)');
  add.run(1,'来源链接，图像','ab"C 🌸🍀🎈','[]','标题相同','note:demo',1);
  add.run(2,'ABC','Quelle','["链接来源", "foo_bar"]','来源链接','user:demo',1);
  add.run(3,'été','ÉTÉ','[]','ABC','auto',0);
  add.run(4,'ab%c','quotes "a""c"','[]',null,null,0);
  add.run(5,'一二','not adjacent','三四',null,null,0);
  db.exec("INSERT INTO items_search(items_search) VALUES('rebuild')");
  for (const query of ['来源链接','标题相同','ABC','ab"c','a""c','"a"','🌸🍀🎈','图像','été','éTé','ÉTÉ',
      'not adjacent','一二三四','foo_bar','ab%c','ab_c','来源','无匹配','AND','* or -']) {
    for (const grouped of [false,true]) {
      const {sql,args} = itemTextFilter(query,grouped);
      const group = grouped ? 'group_title LIKE ?' : "group_manual=1 AND group_key NOT LIKE 'note:%' AND group_title LIKE ?";
      const direct = db.prepare(`SELECT id FROM items WHERE title LIKE ? OR content LIKE ? OR tags LIKE ? OR (${group}) ORDER BY id`).all(...Array(4).fill('%'+query+'%'));
      assert.deepEqual(db.prepare(`SELECT id FROM items WHERE ${sql} ORDER BY id`).all(...args), direct, query);
    }
  }
});

test('card index and totals follow edits, mixed media, empty scopes and trash', t => {
  const db = fixture(t);
  db.exec(catalogIndex);
  db.exec(`INSERT INTO items(id,kind,collection_id,group_key,group_order,updated_at,favorite,bytes) VALUES
    ('a','image','C','g',0,2,0,10),('b','image','C','g',1,3,1,20),
    ('v','video','C','g',0,1,0,40),('n','note','C',NULL,NULL,1,0,NULL),
    ('u','image',NULL,'g',0,2,1,12)`);
  const stats = id => ({...db.prepare(catalogStats(' AND collection_id IS ?')).get(id)});
  assert.deepEqual(stats('C'), {total:4,images:2,videos:1,notes:1,favorites:1,bytes:70,total_cards:3,favorite_cards:1,image_cards:1,video_cards:1});
  assert.ok(Object.values(stats('empty')).every(value=>value===0));
  assert.equal(stats(null).total_cards,1);
  const covers = () => db.prepare(`SELECT id,MIN(COALESCE(group_order,group_index)) AS pos FROM items WHERE collection_id='C' AND kind='image' AND deleted_at IS NULL GROUP BY collection_id,${cardIdentity}`).get().id;
  assert.equal(covers(),'a');
  db.exec("UPDATE items SET group_order=-1 WHERE id='b'");
  assert.equal(covers(),'b');
  db.exec("UPDATE items SET deleted_at='now' WHERE id='b'");
  assert.equal(covers(),'a');
  assert.equal(stats('C').favorite_cards,0);
  db.exec("UPDATE items SET group_key=NULL,collection_id='D' WHERE id='a'");
  assert.equal(stats('C').total_cards,2);
  assert.equal(stats('D').image_cards,1);
});

test('a tied first position retains the existing cover, including identical update times', t => {
  const db = fixture(t);
  db.exec(`CREATE INDEX items_library_updated ON items(collection_id,deleted_at,updated_at DESC,id);
    CREATE INDEX items_active_updated ON items(deleted_at,updated_at DESC,id);
    CREATE INDEX items_group ON items(collection_id,group_key,deleted_at,group_index);
    INSERT INTO items(id,kind,collection_id,group_key,group_order,group_index,updated_at,favorite) VALUES
    ('old','image','C','g',NULL,0,'2025-11-01',1),
    ('z','image','C','g',0,2,'2025-12-01',1),
    ('a','image','C','g',NULL,0,'2025-12-01',1),
    ('later','image','C','g',2,0,'2026-01-01',1),
    ('null-old','video',NULL,'g',NULL,0,'2025-11-01',0),
    ('null-new','video',NULL,'g',NULL,0,'2026-01-01',0)`);
  const queries = [
    "collection_id='C'", 'collection_id IS NULL', '1', "collection_id='C' AND favorite=1",
    "collection_id='C' AND group_key='g'",
  ];
  const selected = () => queries.map(scope => db.prepare(`SELECT id,MIN(COALESCE(group_order,group_index)) AS pos,count(*) AS members
    FROM items WHERE deleted_at IS NULL AND ${scope} GROUP BY collection_id,${cardIdentity} ORDER BY id`).all());
  const previous = selected();
  assert.equal(previous[0][0].id,'a');
  assert.equal(previous[1][0].id,'null-new');
  db.exec(catalogIndex);
  assert.deepEqual(selected(),previous);
});
