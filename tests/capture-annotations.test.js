import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {copyFile, mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import sharp from 'sharp';
import {createApp} from '../server/app.js';

const source = 'https://example.com/album';
const original = '作品原文\n保留第二行';
const remark = '我的拍摄参考 🎞\nhttps://example.org/other';
const photos = ['https://cdn.example.com/1.png', 'https://cdn.example.com/2.png'];
const png = color => sharp({create:{width:32,height:24,channels:3,background:color}}).png().toBuffer();
const video = 'tests/fixtures/sample.mp4';
async function captureVideo({dir}) {
  const path = join(dir,'capture.mp4');
  await copyFile(video,path);
  return {path,originalname:'capture.mp4',description:'视频简介'};
}

async function library(t, options = {}) {
  const root = resolve('artifacts');
  await mkdir(root,{recursive:true});
  const dataDir = await mkdtemp(join(root,'capture-annotations-'));
  const runtime = createApp({dataDir,pluginsDir:join(dataDir,'plugins'),staticDir:join(dataDir,'web'),captureOptions:{
    page:async url=>({plan:{url,kind:'note',title:'构图',content:original,images:photos}}),
    image:async url=>png(url === photos[0] ? 'red' : 'blue'),
    ...options,
  }});
  const server = runtime.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    for(const name of ['captures','imports','backups','trash','webhooks','weixin'])await runtime[name].stop();
    runtime.db.close();
    await rm(dataDir,{recursive:true,maxRetries:3});
  });
  const base = 'http://127.0.0.1:'+server.address().port;
  const post = (path,input,headers={})=>fetch(base+path,input instanceof FormData
    ? {method:'POST',headers,body:input}
    : {method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
  const setup = await post('/api/auth/setup',{password:'fixture-pass'});
  assert.equal(setup.status,201);
  const session = {Cookie:setup.headers.get('set-cookie').split(';')[0]};
  const token = await (await post('/api/tokens',{name:'Android',scope:'write'},session)).json();
  const writer = {Authorization:'Bearer '+token.token};
  const submit = async (path,input,status=202)=>{
    const response = await post(path,input,writer);
    const result = await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  };
  return {
    submit,
    capture:(data,status)=>submit('/api/captures/annotated',{text:source,image_mode:'group',...data},status),
    wait:id=>runtime.captures.wait(id,AbortSignal.timeout(10000)),
    item:async id=>(await fetch(base+'/api/items/'+id,{headers:writer})).json(),
    items:()=>runtime.db.prepare('SELECT * FROM items ORDER BY group_index,kind').all(),
    jobs:()=>runtime.captures.list({history:true}),
  };
}

test('mobile album retains source, favorites and one personal remark through partial retry and POST replay',async t=>{
  const calls = [];
  const app = await library(t,{image:async url=>{
    calls.push(url);
    if(calls.length===2)throw Error('missing picture');
    return png(url===photos[0]?'red':'blue');
  }});
  const input = {request_id:'android:album',favorite:true,remark:'  '+remark+'  '};
  const job = await app.capture(input);
  await assert.rejects(app.wait(job.id),/1\/2/);
  const [first] = app.items();
  assert.equal(first.favorite,1);
  assert.equal(first.content,original+'\n\n采集备注：'+remark+'\n\n来源链接：'+source);
  assert.equal((await app.capture(input)).id,job.id);
  await app.capture({...input,remark:'不同的备注'},409);
  await app.capture({...input,favorite:false},409);
  const retry = await app.submit('/api/captures/'+job.id+'/retry',{});
  assert.equal(retry.id,job.id);
  const done = await app.wait(retry.id);
  assert.equal(done.status,'completed');
  assert.equal((await app.capture({...input,remark})).id,job.id);
  assert.deepEqual(calls,[...photos,photos[1]]);
  const rows = app.items();
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0],first);
  assert.ok(rows[0].group_key);
  assert.equal(rows[1].group_key,first.group_key);
  for(const row of rows){
    assert.equal(row.source_url,source);
    assert.equal(row.favorite,1);
    assert.equal(row.content,first.content);
  }
  const history = app.jobs();
  assert.equal(history.length,1);
  assert.ok(!JSON.stringify(history).includes('我的拍摄参考'),'Private remarks must not leak into task history');
});

test('note mode applies capture options to the note only and keeps the original local image references',async t=>{
  const app = await library(t);
  const result = await app.wait((await app.capture({image_mode:'note',favorite:true,remark})).id);
  const rows = app.items();
  const note = rows.find(item=>item.id===result.item_id);
  assert.equal(note.kind,'note');
  assert.equal(note.favorite,1);
  assert.ok(note.content.startsWith(original));
  assert.ok(note.content.endsWith('\n\n采集备注：'+remark+'\n\n来源链接：'+source));
  const images = rows.filter(item=>item.kind==='image');
  assert.equal(images.length,2);
  for(const image of images){
    assert.equal(image.favorite,0);
    assert.ok(!image.content.includes(remark));
    assert.ok(note.content.includes('/media/'+image.id+'/original'));
  }
});

test('invalid options are rejected before work starts and plain captures keep legacy defaults',async t=>{
  const app = await library(t);
  for(const invalid of [{favorite:'true'},{favorite:1},{remark:null},{remark:{}},{remark:'文'.repeat(2001)}]){
    await app.capture(invalid,400);
  }
  assert.equal(app.jobs().length,0);
  const legacy = await app.submit('/api/captures',{text:source,image_mode:'group',request_id:'android:plain'});
  await app.wait(legacy.id);
  const replay = await app.capture({request_id:'android:plain',remark:'\n ',favorite:false});
  assert.equal(replay.id,legacy.id);
  assert.equal(app.items().length,2);
  for(const item of app.items()){
    assert.equal(item.favorite,0);
    assert.equal(item.content,original+'\n\n来源链接：'+source);
  }
});

test('captured video keeps its author, original description, favorite and personal remark',async t=>{
  const app = await library(t,{
    page:async url=>({plan:{url,kind:'video',author:'拍摄者',title:'剪辑',content:original,video_urls:['https://cdn.example.com/video.mp4']}}),
    captureVideo,
  });
  await app.wait((await app.capture({favorite:true,remark})).id);
  const [item] = app.items();
  assert.equal(item.kind,'video');
  assert.equal(item.favorite,1);
  assert.equal(item.source_url,source);
  for(const text of ['拍摄者',original,'视频简介','采集备注：'+remark,'来源链接：'+source]){
    assert.ok(item.content.includes(text),text);
  }
});

for(const mixed of [true,false]){
  test((mixed?'mixed photo album':'single motion photo')+' preserves the live marker and post text alongside the remark',async t=>{
    const text = 'https://www.xiaohongshu.com/explore/6a9fb5d900000000270087d7';
    const index = mixed?1:0;
    const fetched = [];
    const app = await library(t,{
      page:async url=>({plan:{
        url,kind:'note',author:'摄影师',title:'实况摄影',content:original,
        images:mixed?photos:[photos[0]],
        live_videos:[{index,urls:['https://cdn.example.com/motion.mp4']}],
      }}),
      image:async url=>{fetched.push(url);return png('red');},
      captureVideo,
    });
    await app.wait((await app.capture({text,favorite:true,remark})).id);
    assert.deepEqual(fetched,mixed?[photos[0]]:[],'Motion covers must not become extra entries');
    const rows = app.items();
    assert.deepEqual(rows.map(row=>row.kind),mixed?['image','video']:['video']);
    if(mixed){
      assert.ok(rows[0].group_key);
      assert.equal(rows[1].group_key,rows[0].group_key);
    }
    for(const row of rows){
      assert.equal(row.favorite,1);
      assert.equal(row.source_url,text);
      assert.ok(row.content.includes(original));
      assert.equal(row.content.split('采集备注：'+remark).length,2);
    }
    const live = await app.item(rows[index].id);
    assert.ok(live.content.split('\n').includes('原作品第 '+(index+1)+' 项实况内容'));
  });
}

test('a favorite-only reupload of a captured image retains its original source and personal remark',async t=>{
  const bytes = await png('orange');
  const app = await library(t,{page:async url=>({url,type:'image/png',buffer:bytes})});
  const boundary = '图'.repeat(2000);
  await app.wait((await app.capture({remark:boundary})).id);
  const [first] = app.items();
  assert.equal(first.favorite,0);
  assert.equal(first.content,'采集备注：'+boundary+'\n\n来源链接：'+source);
  const form = new FormData();
  form.set('file',new Blob([bytes],{type:'image/png'}),'shared.png');
  form.set('favorite','true');
  const item = await app.submit('/api/assets/annotated',form,200);
  assert.equal(item.id,first.id);
  assert.equal(item.favorite,true);
  assert.equal(item.source_url,source);
  assert.equal(item.content,first.content);
  assert.equal(app.items().length,1);
});

for(const kind of ['image','video']){
  test('multipart '+kind+' imports merge personal remarks without overwriting existing content or favorites',async t=>{
    const app = await library(t);
    const isVideo = kind==='video';
    const path = isVideo?'/api/videos':'/api/assets';
    const bytes = isVideo?await readFile(video):await png('green');
    function upload(fields,status,endpoint=path+'/annotated'){
      const form = new FormData();
      for(const [key,value] of Object.entries(fields))form.set(key,value);
      form.set('file',new Blob([bytes],{type:isVideo?'video/mp4':'image/png'}),isVideo?'sample.mp4':'sample.png');
      return app.submit(endpoint,form,status);
    }
    await upload({favorite:'yes'},400);
    await upload({remark:'x'.repeat(2001)},400);
    assert.equal(app.items().length,0);
    const initial = {favorite:'true',remark:'  构图参考  ',content:'原分享文案'};
    const saved = await upload(initial,201);
    assert.equal(saved.kind,kind);
    assert.equal(saved.favorite,true);
    assert.equal(saved.content,'原分享文案\n\n采集备注：构图参考');
    const duplicate = await upload(initial,200);
    assert.equal(duplicate.id,saved.id);
    assert.equal(duplicate.duplicate,true);
    assert.equal(duplicate.content,saved.content);
    const changed = await upload({remark:'新备注',content:'不能覆盖旧正文'},200);
    assert.equal(changed.content,saved.content+'\n\n采集备注：新备注');
    const again = await upload(initial,200);
    assert.equal(again.content,changed.content);
    const plain = await upload({},200,path);
    assert.equal(plain.favorite,true);
    assert.equal(plain.content,changed.content);
    assert.equal(app.items().length,1);
  });
}
