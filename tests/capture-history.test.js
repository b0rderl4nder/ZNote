import {captureRecords,seedCaptures} from './helpers/capture-records.js';
import test from 'node:test';import assert from 'node:assert/strict';import{mkdtemp}from'node:fs/promises';import{tmpdir}from'node:os';import{join}from'node:path';import sharp from'sharp';import{createApp}from'../server/app.js';
const input={text:'https://example.test/work',collection_id:null,tags:[],image_mode:'group'};
const stop=async r=>{for(const k of['captures','imports','trash','backups','webhooks','weixin'])await r[k].stop();r.db.close()};
test('recent successful retries stay within bounded history instead of losing to original creation order',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'znote-recent-history-')),r=createApp({dataDir:dir,captureOptions:{page:async()=>{throw Object.assign(Error('fixture'),{status:422})}}});
 try{const records=Array.from({length:100},(_,i)=>({id:'history-'+i,input,source_url:input.text,status:i<2?'completed':'failed',title:'history',created_at:i===0?'2020-01-01':'2021-01-01',...(i===0?{finished_at:new Date().toISOString()}:{})}));r.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('mobile_captures_v1',JSON.stringify(records));const added=r.captures.add(input);const current=r.captures.list();assert.equal(current.length,100);assert.ok(current.some(j=>j.id==='history-0'));assert.ok(!current.some(j=>j.id==='history-1'));assert.ok(current.some(j=>j.id===added.id));assert.equal(r.captures.list({history:true}).length,101);assert.equal(r.captures.get('history-1').status,'completed');r.captures.remove('history-1');assert.equal(r.captures.list({history:true}).length,100);}finally{await stop(r)}
});
test('retry capacity rejects additional writes while preserving the failed original record',async()=>{
 const r=createApp({dataDir:await mkdtemp(join(tmpdir(),'znote-retry-cap-'))});try{const rows=Array.from({length:16},(_,i)=>({id:'busy-'+i,input,source_url:input.text,status:'running',created_at:new Date().toISOString()}));const failed={id:'failed',input,source_url:input.text,status:'failed',created_at:'2020-01-01'};rows.push(failed);r.db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run('mobile_captures_v1',JSON.stringify(rows));assert.throws(()=>r.captures.retry('failed'),e=>e.status===429);assert.equal(r.captures.get('failed').status,'failed');}finally{await stop(r)}
});
test('retry retains original identity/creation time and records the actual new attempt and finish',async()=>{
 let enabled=false;const png=await sharp({create:{width:20,height:20,channels:3,background:'#557799'}}).png().toBuffer(),r=createApp({dataDir:await mkdtemp(join(tmpdir(),'znote-retry-dates-')),captureOptions:{page:async url=>{if(!enabled)throw Object.assign(Error('fixture'),{status:422});return{plan:{kind:'note',url,title:'retry',content:'',images:['https://images.example.test/one.png'],default_image_mode:'group'}}},image:async()=>png}});
 try{const original=r.captures.add(input);await assert.rejects(r.captures.wait(original.id,AbortSignal.timeout(3000)));const rows=captureRecords(r.db);rows[0].created_at='2020-01-01T00:00:00.000Z';rows[0].finished_at='2020-01-02T00:00:00.000Z';seedCaptures(r.db,rows);enabled=true;const started=Date.now(),queued=r.captures.retry(original.id);assert.equal(queued.id,original.id);assert.equal(queued.finished_at,null);assert.ok(Date.parse(queued.last_attempt_at)>=started);const done=await r.captures.wait(original.id,AbortSignal.timeout(3000));assert.equal(done.created_at,rows[0].created_at);assert.ok(Date.parse(done.finished_at)>=Date.parse(done.last_attempt_at));assert.ok(done.item_id);}finally{await stop(r)}
});
test('video download history and original retry identity survive restarting the app',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'znote-video-history-'));
 const create=()=>createApp({dataDir:dir,importOptions:{downloader:async()=>{throw Object.assign(Error('fixture timeout'),{status:422});}}});
 let r=create();
 try{
   const job=r.imports.add({url:'https://www.bilibili.com/video/BV1History',tags:[],collection_id:null});
   while(r.imports.get(job.id).status!=='failed')await new Promise(resolve=>setTimeout(resolve,20));
   await stop(r);
   r=create();
   assert.equal(r.imports.get(job.id).message,'fixture timeout');
   const retry=r.imports.retry(job.id);
   assert.equal(r.imports.get(job.id).retried_as,retry.id);
   assert.equal(r.imports.list().length,2);
 }finally{await stop(r)}
});
test('equivalent gallery links reuse the processing task within the same library',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'znote-same-gallery-'));
 const r=createApp({dataDir:dir,captureOptions:{page:async()=>{throw Object.assign(Error('fixture'),{status:422})}}});
 try{
   const first=r.captures.add({...input,text:'https://ex.moonchan.xyz/g/123/a/?p=2',request_id:'clipper-gallery-old'});
   const again=r.captures.add({...input,text:'https://e-hentai.org/g/123/a',request_id:'clipper-work-v3-new'});
   assert.equal(again.id,first.id);
   const other=r.captures.add({...input,image_mode:'note',text:'https://e-hentai.org/g/123/a',request_id:'clipper-work-v3-note'});
   assert.notEqual(other.id,first.id);
   assert.equal(r.captures.list().length,2);
 }finally{await stop(r)}
});
test('a persisted in-progress capture resumes with its original ID when the service starts',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'znote-resume-capture-'));
 const first=createApp({dataDir:dir});
 const job={id:crypto.randomUUID(),input,source_url:input.text,status:'running',created_at:new Date().toISOString()};
 first.db.prepare("INSERT INTO settings(key,value) VALUES('mobile_captures_v1',?)").run(JSON.stringify([job]));
 await stop(first);
 const png=await sharp({create:{width:20,height:20,channels:3,background:'#557799'}}).png().toBuffer();
 const second=createApp({dataDir:dir,captureOptions:{
   page:async url=>({plan:{kind:'note',url,title:'继续保存',images:['https://cdn.example/1.png']}}),
   image:async()=>png,
 }});
 try{
   const done=await second.captures.wait(job.id,AbortSignal.timeout(5000));
   assert.equal(done.id,job.id);
   assert.equal(done.media_progress.saved,1);
 }finally{await stop(second)}
});

test('repeated links require confirmation and resume only the missing media',async()=>{
 const files=['https://cdn.example.test/1.png','https://cdn.example.test/2.png'];
 const png=await sharp({create:{width:20,height:20,channels:3,background:'#557799'}}).png().toBuffer();
 const downloads=[];
 let failSecond=true;
 const r=createApp({dataDir:await mkdtemp(join(tmpdir(),'znote-repeat-capture-')),captureOptions:{
   page:async url=>({plan:{kind:'note',url,title:'图集原名',images:files}}),
   image:async url=>{downloads.push(url);if(failSecond&&url===files[1])throw Object.assign(Error('fixture timeout'),{status:422});return png;},
 }});
 const repeat={...input,text:input.text+'?utm_source=second',request_id:'clipper-work-v3-repeat',repeat:'check'};
 try{
   assert.equal(r.captures.findRepeat(repeat),null);
   const initial=r.captures.add({...repeat,image_mode:'group'});
   const active=r.captures.add(repeat);
   assert.equal(active.id,initial.id);
   assert.equal(active.repeat_required,true);
   await assert.rejects(r.captures.wait(initial.id,AbortSignal.timeout(5000)));
   const failed=r.captures.findRepeat(repeat);
   assert.equal(failed.id,initial.id);
   assert.equal(failed.status,'failed');
   assert.equal(failed.media_progress.saved,1);
   assert.equal(r.captures.list().length,1,'checking or cancelling does not create another task');
   assert.equal(r.captures.findRepeat({...repeat,collection_id:'another-library'}),null);
   assert.throws(()=>r.captures.add({...repeat,text:'https://example.test/other',repeat:'resume',previous_id:initial.id}),e=>e.status===409);
   failSecond=false;downloads.length=0;
   const resumed=r.captures.add({...repeat,repeat:'resume',previous_id:initial.id});
   assert.equal(resumed.id,initial.id);
   const completed=await r.captures.wait(initial.id,AbortSignal.timeout(5000));
   assert.equal(completed.media_progress.saved,2);
   assert.deepEqual(downloads,[files[1]],'the saved member is reused');
   assert.equal(r.captures.add(repeat).status,'completed');
   const confirmed={...repeat,repeat:'restart',previous_id:initial.id,request_id:'clipper-repeat-fixture'};
   const again=r.captures.add(confirmed);
   assert.notEqual(again.id,initial.id);
   assert.equal(r.captures.add(confirmed).id,again.id,'the same confirmation is idempotent');
   assert.equal(r.captures.add(repeat).id,again.id,'running repeat wins over completed history');
   await r.captures.wait(again.id,AbortSignal.timeout(5000));
   assert.equal(r.captures.get(initial.id).item_id,completed.item_id);
   const archived={id:crypto.randomUUID(),input:{...input,text:'https://example.test/archived'},source_url:'https://example.test/archived',status:'completed',title:'历史内容',created_at:new Date().toISOString()};
   r.db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('capture-history:'+archived.id,JSON.stringify(archived));
   assert.equal(r.captures.findRepeat({text:archived.source_url}).id,archived.id);
 }finally{await stop(r);}
});
