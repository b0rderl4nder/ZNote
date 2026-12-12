import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { installBrowseCursors } from '../server/browse-cursors.js';

test('install on existing rows is additive; moves, physical deletes and rollbacks update only affected scopes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE items(id TEXT PRIMARY KEY,collection_id TEXT); INSERT INTO items VALUES('before','a')");
    const rev = installBrowseCursors(db);
    assert.equal(rev('a'), 0);
    db.exec("UPDATE items SET collection_id=NULL WHERE id='before'");
    assert.deepEqual([rev('a'), rev('unfiled')], [1, 1]);
    db.exec("BEGIN; UPDATE items SET collection_id='b'; INSERT INTO items VALUES ('next','a'); ROLLBACK");
    assert.deepEqual([rev('a'), rev('b'), rev('unfiled')], [1, 0, 1]);
    db.exec("DELETE FROM items WHERE id='before'");
    assert.equal(installBrowseCursors(db)('unfiled'), 2);
    db.exec("INSERT INTO items VALUES('new','b')");
    assert.equal(rev('b'), 1); // reinstalling must not duplicate triggers
    assert.equal(rev(undefined), undefined);
  } finally { db.close(); }
});

test('other-library writes allow guarded continuation, same-library changes conflict, default and album guards still use global events', async t => {
  const dir = await mkdtemp(join(resolve(tmpdir()), 'znote-cursors-'));
  const runtime = createApp({ dataDir:dir });
  const server = runtime.app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const name of ['captures', 'imports', 'weixin', 'trash', 'backups', 'webhooks']) await runtime[name].stop();
    runtime.db.close();
    if (dirname(dir) === resolve(tmpdir()) && /^znote-cursors-[a-zA-Z0-9]+$/.test(basename(dir))) await rm(dir, { recursive:true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  const request = (path, body) => fetch(base + path, {
    method:body ? 'POST' : 'GET',
    headers: { ...(cookie && { Cookie:cookie }), ...(body && { 'Content-Type':'application/json' }) },
    body:body && JSON.stringify(body),
  });
  const json = async (...args) => { const r = await request(...args); assert.equal(r.ok, true, await r.clone().text()); return r.json(); };
  cookie = (await request('/api/auth/setup', { password:'0946' })).headers.get('set-cookie').split(';')[0];
  const { id:a } = await json('/api/collections', { name:'a' });
  const { id:b } = await json('/api/collections', { name:'b' });
  const { id:album } = await json('/api/albums', { collection_id:a, name:'album' });
  const list = '/api/items?collection=' + a;
  const first = await json(list);
  assert.equal(first.collection_cursor, 0);
  const both = '&cursor=' + first.event_cursor + '&collection_cursor=0';
  await json('/api/items', { collection_id:b, title:'other' });
  const other = await json('/api/events?latest=true&collection=' + a);
  assert.ok(other.cursor > first.event_cursor);
  assert.equal(other.collection_cursor, 0);
  assert.ok((await json('/api/events?latest=true&collection=' + b)).collection_cursor > 0);
  assert.equal((await json(list + both + '&grouped=true')).collection_cursor, 0);
  assert.equal((await request(list + '&cursor=' + first.event_cursor)).status, 409);
  assert.equal((await request('/api/items?limit=1' + both)).status, 409);
  assert.equal((await request(list + '&album=' + album + both)).status, 409);
  assert.equal((await json(list + '&album=' + album)).collection_cursor, undefined);
  assert.equal((await json('/api/events?latest=true')).collection_cursor, undefined);
  const item = await json('/api/items', { collection_id:a, title:'same' });
  assert.equal((await request(list + both)).status, 409);
  const local = (await json(list)).collection_cursor;
  assert.ok(local > 0);
  runtime.db.prepare('UPDATE items SET collection_id=NULL WHERE id=?').run(item.id);
  assert.ok((await json('/api/items?collection=unfiled')).collection_cursor > 0);
  assert.ok((await json(list)).collection_cursor > local);
  assert.equal((await request(list + '&collection_cursor=-1')).status, 400);
});
