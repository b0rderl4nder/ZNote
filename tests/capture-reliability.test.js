import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {captureStore} from '../server/capture-store.js';
import {captureHistoryReader} from '../shared/capture-history.js';
import {createCatalogPages} from '../server/catalog-pages.js';
import {inboxFixture} from './helpers/cloudflare-inbox-fixture.js';
import {createCollector} from '../addons/connectors/cloudflare/collector.js';
import {waitForDownload} from '../addons/browser/clipper/gallery-download.js';

test('a paused download can complete after two minutes, only explicit stop cancels',async t=>{
  const original=globalThis.chrome;
  t.after(()=>{if(original===undefined)delete globalThis.chrome;else globalThis.chrome=original;});
  t.mock.timers.enable({apis:['setTimeout']});
  const listeners=new Set(),cancelled=[];
  const onChanged={addListener:f=>listeners.add(f),removeListener:f=>listeners.delete(f)};
  globalThis.chrome={downloads:{onChanged,search:async()=>[{state:'in_progress',paused:true}],cancel:async id=>cancelled.push(id)}};
  const pending=waitForDownload(10);
  for(let i=0;i<6;i++){await Promise.resolve();t.mock.timers.tick(30000);}
  assert.deepEqual(cancelled,[]);
  for(const listener of listeners)listener({id:10,state:{current:'complete'}});
  assert.deepEqual(await pending,{id:10});
  const controller=new AbortController(),stopped=waitForDownload(11,controller.signal);
  controller.abort();
  await assert.rejects(stopped,/已停止/);
  assert.deepEqual(cancelled,[11]);
  assert.equal(listeners.size,0);
});

test('collector backs off busy local queue and keeps renewing the pending entry',async()=>{
  let attempts=0;
  const collector=createCollector({state:{jobs:[{id:crypto.randomUUID(),input:{}}]},local:async path=>{
    if(path==='/api/collections')return [];
    attempts++;throw Object.assign(Error('busy'),{status:429});
  },relay:async(path,method,data)=>{
    assert.equal(data.can_claim,false);
    assert.equal(data.updates[0].status,'queued');
    return {};
  }});
  await collector.step();await collector.step();
  assert.equal(attempts,1);
});

function fixture(t, jobs) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)');
  db.prepare("INSERT INTO settings VALUES('mobile_captures_v1',?)").run(JSON.stringify(jobs));
  return db;
}
const record=id=>({id,input:{text:'https://example.org/'+id},status:'failed'});
test('migration rollback retains the legacy queue if two IDs conflict',t=>{
  const db=fixture(t,[record('a'),{...record('a'),title:'different'}]);
  assert.throws(()=>captureStore(db),/同编号/);
  assert.deepEqual(db.prepare('SELECT key FROM settings').all().map(row=>row.key),['mobile_captures_v1']);
});
test('legacy recovery, checkpoints, history pagination, deletion and restore epoch',async t=>{
  const db=fixture(t,[record('a'),record('b'),record('c')]);
  const store=captureStore(db),read=captureHistoryReader(),pages=[];
  const request=async path=>{
    const q=new URL(path,'http://localhost').searchParams;
    const page=store.page(q.get('since'),q.get('after')||'',2,j=>j);
    pages.push(page);return page;
  };
  assert.equal((await read(request)).jobs.length,3);
  assert.equal(pages.length,2);
  store.save({...record('a'),status:'running',plan:{title:'keep'}});
  store.checkpoint('a',{media_progress:{saved:7}});
  store.remove('b');
  const result=await read(request);
  assert.equal(result.jobs.length,2);
  assert.equal(result.jobs[0].media_progress.saved,7);
  assert.equal(pages.at(-1).jobs.length,1);
  assert.deepEqual(pages.at(-1).removed,['b']);
  assert.equal((await read(request)).jobs,result.jobs);
  store.rebuild();
  assert.equal((await read(request)).jobs[0].plan.title,'keep');
  assert.ok(!pages.at(-1).delta);
  db.exec('DELETE FROM settings');
  db.prepare("INSERT INTO settings VALUES('mobile_captures_v1',?)").run(JSON.stringify([record('old')]));
  store.rebuild();
  assert.deepEqual((await read(request)).jobs.map(j=>j.id),['old']);
});
test('cache reuses ordering across pages and invalidates on edits, deletions and rollbacks',t=>{
  const db=fixture(t,[]);
  db.exec("CREATE TABLE items(id TEXT PRIMARY KEY,title TEXT); INSERT INTO items VALUES('a','A'),('b','B'),('c','C')");
  let scans=0;
  db.function('scan',()=>++scans);
  const page=createCatalogPages(db);
  const query=opts=>page({clause:'scan()>0',args:[],sort:'title',projection:'items.*',limit:1,offset:0,...opts}).rows[0].id;
  assert.equal(query({}),'a');
  assert.equal(query({anchor:'c'}),'c');
  assert.equal(scans,3);
  db.exec("UPDATE items SET title='Z' WHERE id='a'");
  assert.equal(query({}),'b');
  db.exec("BEGIN; DELETE FROM items WHERE id='b'");
  assert.equal(query({}),'c');
  db.exec('ROLLBACK');
  assert.equal(query({}),'b');
});
test('failed cloud history does not fill queue, active jobs come first and retry respects capacity',async t=>{
  const f=await inboxFixture();
  t.after(()=>f.sql.close());
  const headers={Cookie:await f.pair()},ids=[];
  const seed=f.sql.prepare("INSERT INTO relay_jobs(id,owner,request_id,input,source_url,title,status,message,created,updated) VALUES(?,'library',?,'{}','https://example.org','work','failed','error',1,?)");
  for(let i=0;i<201;i++){ids.push(crypto.randomUUID());seed.run(ids[i],String(i),Date.now()+1000);}
  const post=()=>f.call('/api/captures','POST',{text:'https://example.org/work',request_id:crypto.randomUUID()},headers);
  assert.equal((await post()).status,202);
  const result=await (await f.call('/api/captures','GET',undefined,headers)).json();
  assert.equal(result.jobs[0].status,'queued');
  assert.equal(result.next,50);
  f.sql.exec("UPDATE relay_jobs SET status='running' WHERE rowid<=199");
  assert.equal((await post()).status,429);
  assert.equal((await f.call('/api/captures/'+ids[200]+'/retry','POST',{},headers)).status,429);
});
test('collector tracks actual job returned by a retry',async()=>{
  const entry={id:crypto.randomUUID(),local_id:'old',input:{},needs_retry:true};
  const collector=createCollector({state:{jobs:[entry]},local:async path=>{
    if(path==='/api/collections')return [];
    if(path.endsWith('/old'))return {id:'old',status:'failed'};
    assert.ok(path.endsWith('/old/retry'));
    return {id:'new',status:'running'};
  },relay:async(path,method,data)=>{assert.equal(data.updates[0].local_id,'new');return {};}});
  await collector.step();
  assert.equal(collector.snapshot().jobs[0].local_id,'new');
});
