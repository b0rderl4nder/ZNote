import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createApp} from '../server/app.js';

const dir=await mkdtemp(resolve('artifacts/region-reload-'));
const extension=resolve(process.env.ZNOTE_CLIPPER_DIR||'addons/browser/clipper');
const runtime=createApp({dataDir:join(dir,'data')});
const server=runtime.app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const base='http://127.0.0.1:'+server.address().port;
const source='https://example.test/section';
let context;
try {
 for(const touch of [false,true]) {
  context=await chromium.launchPersistentContext(join(dir,touch?'touch':'desktop'),{
   channel:'msedge',headless:true,hasTouch:touch,viewport:{width:900,height:720},
   args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--disable-gpu','--renderer-process-limit=2'],
  });
  let worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  await context.request.post(base+(touch?'/api/auth/login':'/api/auth/setup'),{data:{password:'0123'}});
  const token=await (await context.request.post(base+'/api/tokens',{data:{name:'region reload test',scope:'write'}})).json();
  await worker.evaluate(config=>chrome.storage.local.set(config),{server:base,token:token.token});
  await context.route(source,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body style="height:100vh;background:#123456"><h1>页面未刷新</h1></body>'}));
  const page=context.pages()[0];await page.goto(source);
  await page.locator('[data-znote-page-tools]').waitFor();
  const next=context.waitForEvent('serviceworker',{timeout:12000});
  await worker.evaluate(()=>chrome.runtime.reload()).catch(()=>{});
  worker=await next;
  const id=await worker.evaluate(source=>chrome.tabs.query({}).then(tabs=>tabs.find(tab=>tab.url===source).id),source);
  // Prove the already open tab lost its old receiver. The real action button
  // must recover it on the same document before closing the popup.
  const noListener=await worker.evaluate(async id=> {
   try{await chrome.tabs.sendMessage(id,{type:'select-capture-region-start'},{frameId:0});return false;}
   catch{return true;}
  },id);
  assert.equal(noListener,true);
  const popup=await context.newPage();
  await popup.addInitScript(()=>{window.close=()=>{globalThis.__popupClosed=true;};});
  await popup.goto(new URL('popup.html',worker.url()).href);
  await page.bringToFront();await popup.reload();
  await popup.waitForFunction(()=>document.body.dataset.ready==='true');
  const press=locator=>touch?locator.tap():locator.click();
  await press(popup.locator('#capture-region'));
  const overlay=page.locator('#znote-region-capture');
  await overlay.waitFor({timeout:8000});
  await popup.waitForFunction(()=>globalThis.__popupClosed===true);
  assert.equal(await popup.locator('[data-panel=collect-panel]').getAttribute('aria-selected'),'true');
  await popup.close();await page.bringToFront();
  await page.mouse.move(100,180);await page.mouse.down();await page.mouse.move(280,325);await page.mouse.up();
  await press(overlay.getByRole('button',{name:'保存截图',exact:true}));
  await overlay.waitFor({state:'hidden'});
  await page.getByRole('status').filter({hasText:'区域截图已保存'}).waitFor();
  const row=runtime.db.prepare("SELECT width,height FROM items WHERE source_url=? AND title LIKE '%区域截图%'").get(source);
  assert.deepEqual([row.width,row.height],[180,145]);
  assert.equal(page.url(),source);
  console.log('PASS ' + (touch?'touch':'desktop') + ' screenshot from pre-reload tab through popup and real upload');
  await context.close();context=null;
 }
}finally{
 await context?.close();
 for(const key of ['captures','imports','trash','backups','webhooks','weixin'])await runtime[key].stop();
 await new Promise(resolve=>server.close(resolve));runtime.db.close();
}
