import {captureRecords} from './helpers/capture-records.js';
// Real action-popup acceptance, including Chromium's intrinsic auto sizing.
// A normal tab with a preset viewport cannot reproduce the collapsed popup.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
const live=process.argv.includes('--live');
const extension=resolve(process.env.ZNOTE_CLIPPER_DIR||'addons/browser/clipper');
const dir=await mkdtemp(resolve('artifacts/popup-layout-'));
const runtime=live?null:(await import('../server/app.js')).createApp({dataDir:join(dir,'fixture')});
const server=runtime?.app.listen(0,'127.0.0.1');
if(server)await new Promise(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+(server?.address().port||3741);
if(server)assert.ok((await fetch(base+'/api/auth/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'fixture-pin'})})).ok);
const db=runtime?.db||new DatabaseSync('data/znote.sqlite');
const authorizedRepeat=process.argv.includes('--repeat');
const liveRepeat=authorizedRepeat&&captureRecords(db)
 .filter(job=>job.status==='completed'&&!job.input.remote_image&&job.media_progress?.saved===401)
 .sort((a,b)=>Date.parse(b.finished_at)-Date.parse(a.finished_at))[0];
if(authorizedRepeat)assert.ok(liveRepeat,'completed 401-image capture is available for read-only repeat check');
const tokenId=randomUUID(),token='zn_'+randomBytes(32).toString('hex');
const preview=db.prepare("SELECT id FROM items WHERE kind='image' AND deleted_at IS NULL AND file_key IS NOT NULL ORDER BY updated_at DESC LIMIT 1").get();
const pin=()=>db.prepare("SELECT value FROM settings WHERE key='password'").get()?.value,pinBefore=pin();
db.prepare('INSERT INTO tokens(id,name,hash,scope,kind,created_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(tokenId,'临时扩展弹窗尺寸验收',createHash('sha256').update(token).digest('hex'),'write','api',new Date().toISOString(),new Date(Date.now()+600000).toISOString());
let context;const result={extension,ui:[]};
try{
 const health=await fetch(base+'/api/health');assert.ok(health.ok);result.health=await health.json();
 for(const touch of [false,true]){
  const label=touch?'touch':'desktop';
  context=await chromium.launchPersistentContext(join(dir,label),{channel:'msedge',headless:true,hasTouch:touch,viewport:{width:1200,height:900},args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--disable-gpu','--renderer-process-limit=2']});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await worker.evaluate(config=>chrome.storage.local.set(config),{server:base,token,saveAction:'save',
    captureReceipts:[{key:'interrupted',kind:'captures',state:'submitting',source:'https://x.com/fixture/status/123',created_at:Date.now()}],
    ...(preview?{lastResult:{ok:true,message:'已保存到知识库',itemId:preview.id,time:Date.now()}}:{})});
  const page=context.pages()[0],source='https://example.test/work';
  const longTitle='[图集] 建筑摄影参考 · '+('Dirty Order Dlc 01 &amp; Extra 长标题 '.repeat(14));
  await context.route(source,route=>route.fulfill({contentType:'text/html; charset=utf-8',
    body:'<!doctype html><title>'+longTitle+'</title><main>作品页面</main>'}));
  await page.goto(source);const cdp=await context.newCDPSession(page);
  async function open(){
   await page.bringToFront();await worker.evaluate(()=>chrome.action.openPopup());let target;
   for(let i=0;i<50&&!target;i++){target=(await cdp.send('Target.getTargets')).targetInfos.find(t=>t.url===new URL('popup.html',worker.url()).href);if(!target)await new Promise(r=>setTimeout(r,50));}assert.ok(target,'native popup target');
   const {sessionId}=await cdp.send('Target.attachToTarget',{targetId:target.targetId,flatten:false});let seq=0;const pending=new Map();
   const listener=event=>{if(event.sessionId!==sessionId)return;const reply=JSON.parse(event.message),p=pending.get(reply.id);if(!p)return;pending.delete(reply.id);clearTimeout(p.timer);reply.error?p.reject(Error(reply.error.message)):p.resolve(reply.result);};
   cdp.on('Target.receivedMessageFromTarget',listener);
   const send=async(method,params={})=>{const id=++seq;const response=new Promise((resolve,reject)=>pending.set(id,{resolve,reject,timer:setTimeout(()=>reject(Error('Popup CDP timeout: '+method)),10000)}));await cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method,params})});return response;};
   const evaluate=async expression=>{const reply=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(reply.exceptionDetails)throw Error(reply.exceptionDetails.text);return reply.result.value;};
   for(let i=0;i<100;i++){if(await evaluate('document.body?.dataset.ready === "true"'))break;await new Promise(r=>setTimeout(r,50));}assert.equal(await evaluate('document.body.dataset.ready'),'true');
   if(touch)await send('Emulation.setTouchEmulationEnabled',{enabled:true});
   async function click(selector){const rect=await evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);if(touch){await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[rect]});await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}else{await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...rect});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...rect});}}
   async function size(){const value=await evaluate('({body:document.body.offsetWidth,viewport:innerWidth,scroll:document.documentElement.scrollWidth,main:document.querySelector("main").clientWidth,mainScroll:document.querySelector("main").scrollWidth})');assert.equal(value.body,384);assert.ok(value.viewport>=384&&value.viewport<430,JSON.stringify(value));assert.ok(value.scroll<=value.viewport);assert.equal(value.mainScroll,value.main);return value;}
   const close=async()=>{await evaluate('setTimeout(()=>window.close(),0);true');for(let i=0;i<50;i++){if(!(await cdp.send('Target.getTargets')).targetInfos.some(t=>t.targetId===target.targetId))break;await new Promise(r=>setTimeout(r,50));}cdp.off('Target.receivedMessageFromTarget',listener);};
   const wait=async expression=>{for(let i=0;i<180;i++){if(await evaluate(expression).catch(()=>false))return;await new Promise(r=>setTimeout(r,50));}throw Error('Popup condition timed out: '+expression);};
   return {send,evaluate,click,size,close,wait};
  }
  let popup=await open();const sizes=[await popup.size()];
  await popup.wait('!document.querySelector("#destination").disabled');
  await popup.evaluate(`(()=>{const select=document.querySelector('#destination');select.add(new Option('🎨 建模学习 / '+ '长知识库名称'.repeat(35),'fixture'));select.value='fixture';return true;})()`);
  sizes.push(await popup.size());
  assert.deepEqual(await popup.evaluate(`['#page-title','#capture-help','#destination','#current-capture','#capture-region','#capture','.link-capture','.more-tools'].filter(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return r.width<=0||r.left<0||r.right>document.querySelector('main').clientWidth+0.5;})`),[],
    'long page title and selected library must keep buttons and links fully in view');
  assert.equal(await popup.evaluate('document.querySelector("main").scrollHeight<=document.querySelector("main").clientHeight'),true,
    'closed home should fit in the native action popup without a vertical scrollbar');
  assert.equal(await popup.evaluate('document.querySelector(".more-tools").getBoundingClientRect().bottom<=innerHeight'),true);
  assert.equal(await popup.evaluate('document.querySelector(".link-capture").getBoundingClientRect().height<40'),true);
  assert.equal(await popup.evaluate('document.querySelector("#destination").disabled'),false);
  await popup.click('[data-panel="tasks-panel"]');assert.equal(await popup.evaluate('document.querySelector("#tasks-panel").hidden'),false);sizes.push(await popup.size());
  await popup.wait('document.querySelector("#previous-capture-list").textContent.includes("尚未确认提交结果")');
  assert.equal(await popup.evaluate('document.querySelector("#previous-capture-list a").href'),'https://x.com/fixture/status/123');
  if(preview){
    await popup.wait('document.querySelector("#last-task .task-preview img")?.naturalWidth > 0');
    assert.notEqual(await popup.evaluate('document.querySelector("#last-task .task-preview strong").textContent'),'已保存的内容');
    const taskShot=await popup.send('Page.captureScreenshot');await writeFile(join(dir,label+'-tasks.png'),Buffer.from(taskShot.data,'base64'));
  }
  await popup.click('[data-panel="plugins-panel"]');assert.equal(await popup.evaluate('document.querySelector("#plugins-panel").hidden'),false);sizes.push(await popup.size());
  if(!touch){await popup.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Home',code:'Home'});await popup.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Home',code:'Home'});}else await popup.click('[data-panel="collect-panel"]');
  assert.equal(await popup.evaluate('document.querySelector("#collect-panel").hidden'),false);
  await popup.click('[aria-label="当前页面采集说明"]');assert.equal(await popup.evaluate('document.querySelector(".help-tooltip").hidden'),false);
  await popup.click('[aria-label="当前页面采集说明"]');assert.equal(await popup.evaluate('document.querySelector(".help-tooltip").hidden'),true);
  await popup.click('.link-capture summary');assert.equal(await popup.evaluate('document.querySelector(".link-capture").open'),true);sizes.push(await popup.size());
  await popup.click('.link-capture summary');await popup.evaluate('document.querySelector("main").scrollTo(0,0);window.scrollTo(0,0)');
  const shot=await popup.send('Page.captureScreenshot');await writeFile(join(dir,label+'.png'),Buffer.from(shot.data,'base64'));
  await popup.close();
  // A failed connection and long error task must not change the next popup's width.
  await worker.evaluate(()=>chrome.storage.local.set({lastResult:{ok:false,message:'采集失败，请检查连接后重试。'.repeat(30)}}));
  popup=await open();await popup.wait('!document.querySelector("#destination").disabled');
  await popup.send('Network.enable');await popup.send('Network.setBlockedURLs',{urls:[base+'/api/collections']});await popup.send('Page.reload');await popup.wait('document.querySelector("#connection-retry")?.hidden === false');sizes.push(await popup.size());
  await popup.click('[data-panel="tasks-panel"]');assert.equal(await popup.evaluate('document.querySelector("#last-task").dataset.state'),'failed');sizes.push(await popup.size());
  await popup.click('[data-panel="collect-panel"]');await popup.send('Network.setBlockedURLs',{urls:[]});await popup.click('#connection-retry');
  for(let i=0;i<100;i++){if(await popup.evaluate('!document.querySelector("#destination").disabled'))break;await new Promise(r=>setTimeout(r,50));}assert.equal(await popup.evaluate('document.querySelector("#destination").disabled'),false);sizes.push(await popup.size());
  await popup.close();popup=await open();sizes.push(await popup.size());await popup.close();
  let repeatCheck;
  if(liveRepeat){
    await context.route(liveRepeat.source_url,route=>route.fulfill({contentType:'text/html; charset=utf-8',
      body:'<!doctype html><title>已完成采集验收</title><main>本地测试页</main>'}));
    await page.goto(liveRepeat.source_url);
    await worker.evaluate(collection_id=>chrome.storage.local.set({collection_id}),liveRepeat.input.collection_id||'');
    popup=await open();
    await popup.click('[data-panel="collect-panel"]');
    await popup.wait('!document.querySelector("#destination").disabled');
    await popup.click('#current-capture');
    await popup.wait('document.querySelector("dialog[open]")?.textContent.includes("已保存 401 / 401")');
    sizes.push(await popup.size());
    assert.equal(await popup.evaluate('document.querySelector("dialog[open] button[value=confirm]").textContent'),'再次采集');
    await popup.click('dialog[open] button[value=cancel]');
    await popup.wait('!document.querySelector("dialog") && !document.querySelector("#current-capture").disabled');
    assert.equal(await popup.evaluate('document.querySelector("#collect-panel").hidden'),false);
    await popup.close();
    repeatCheck='existing 401/401 capture detected; cancelled in native popup';
  }
  result.ui.push({label,sizes,nativeAction:true,tabs:true,helpCloses:true,expandedLinks:true,errorAndReconnect:true,closeAndReopen:true,repeatCheck});
  await context.close();context=null;console.log('PASS native popup '+label);
 }
}finally{await context?.close();assert.equal(pin(),pinBefore);db.prepare('DELETE FROM tokens WHERE id=?').run(tokenId);if(runtime){server.close();for(const k of ["captures","imports","trash","backups","webhooks","weixin"])await runtime[k].stop();}db.close();result.authCleaned=true;await writeFile(join(dir,'result.json'),JSON.stringify(result,null,2));console.log('Evidence '+dir);}
