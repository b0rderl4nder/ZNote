// Isolated fixture for the 60 / 100 auto-load interruption.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';

const dir=await mkdtemp(resolve('artifacts/paging-updates-'));
const runtime=createApp({dataDir:dir,staticDir:resolve(process.env.UI_DIST||'dist')});
const server=runtime.app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({channel:'msedge',headless:true});
  const setup=await browser.newContext();
  const post=async(path,data)=>{
    const response=await setup.request.post(base+path,{data});assert.ok(response.ok(),await response.text());return response.json();
  };
  await post('/api/auth/setup',{password:'6210'});
  const a=await post('/api/collections',{name:'分页测试'}),b=await post('/api/collections',{name:'后台采集'});
  const prefs=await setup.request.patch(base+'/api/preferences',{data:{default_collection_id:a.id}});assert.equal(prefs.status(),200);
  const insert=runtime.db.prepare("INSERT INTO items(id,kind,title,content,collection_id,created_at,updated_at) VALUES(?,'note',?,'测试',?,?,?)");
  const date=new Date(1000).toISOString();
  runtime.db.exec('BEGIN');for(let i=0;i<100;i++)insert.run(randomUUID(),'分页笔记 '+i,a.id,date,date);runtime.db.exec('COMMIT');
  const storageState=await setup.storageState();await setup.close();const report=[];
  for(const {touch,legacy,same} of [
    {touch:false,legacy:false,same:false},
    {touch:true,legacy:true,same:false},
    {touch:true,legacy:false,same:true},
  ]) {
    const ctx=await browser.newContext({storageState,viewport:touch?{width:390,height:844}:{width:1366,height:768},hasTouch:touch});
    try{
      await ctx.addInitScript(()=>localStorage.setItem('znote:auto-pages','false'));
      const page=await ctx.newPage(),requests=[],responses=[],errors=[];
      let jobStatus='running';const job={id:'fixture-task',title:'测试后台采集',collection_id:same?a.id:b.id};
      await page.route('**/api/captures',route=>route.fulfill({json:{jobs:[{...job,status:jobStatus}]}}));
      if(legacy){
        // A previously running service returns only event_cursor, including on
        // the first page. The API's existing global-cursor check then emits the real 409.
        const oldProtocol=async route=>{
          assert.ok(!new URL(route.request().url()).searchParams.has('collection_cursor'));
          const response=await route.fetch();
          const value=await response.json();delete value.collection_cursor;
          await route.fulfill({response,json:value});
        };
        await page.route('**/api/items?**',oldProtocol);await page.route('**/api/events?**',oldProtocol);
      }
      const list=url=>new URL(url).pathname==='/api/items';
      page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(list(r.url()))requests.push(new URL(r.url()));});
      page.on('response',r=>{if(list(r.url()))responses.push(r.status());});
      await page.goto(base);await page.waitForSelector('.browse-pagination[data-window-size="60"]');
      await page.locator('.task-button b').waitFor({state:'attached'});
      const card=page.locator('.card-main').first(),id=await card.locator('..').getAttribute('data-item-id');
      await card.click({modifiers:['Control']});await page.getByText('已选 1 项',{exact:true}).waitFor();
      const writer=await ctx.request.post(base+'/api/items',{data:{collection_id:same?a.id:b.id,title:'并发添加',content:'测试'}});assert.equal(writer.status(),201);
      const beforeFocus=requests.length;jobStatus='completed';
      const check=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/events');
      await page.evaluate(()=>dispatchEvent(new Event('focus')));await check;
      await page.locator('.task-button b').waitFor({state:'detached'});await page.waitForTimeout(650);
      assert.equal(requests.length,beforeFocus,'a remote completion must not reload this selection');
      if(same || legacy)await page.locator('.browse-update').waitFor();
      else assert.equal(await page.locator('.browse-update').count(),0);
      const from=requests.length,fromResponses=responses.length,start=performance.now();
      const automatic=page.getByRole('checkbox',{name:'滚动自动加载',exact:true});
      if(touch)await automatic.tap();else await automatic.check();
      const expected=same?101:100;
      await page.waitForSelector(`.browse-pagination[data-window-size="${expected}"]`);
      assert.equal(await page.locator('.browse-page-error').count(),0);
      assert.equal(await page.locator('.browse-update').count(),0);
      await page.getByText('已选 1 项',{exact:true}).waitFor();
      const loads=requests.slice(from),statuses=responses.slice(fromResponses);
      assert.equal(loads.length,same||legacy?3:1);assert.deepEqual(statuses,same||legacy?[409,200,200]:[200]);
      await page.evaluate(()=>scrollTo(0,0));
      await page.locator(`.item-card[data-item-id="${id}"].is-selected`).waitFor();
      assert.deepEqual(errors,[]);
      report.push({view:touch?'390px touch':'desktop',protocol:legacy?'global cursor':'collection cursor',write:same?'current library':'other library',items:expected,requests:loads.length,statuses,elapsedMs:Math.round(performance.now()-start)});
    }finally{await ctx.close();}
  }
  await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2));
  console.log('PASS',JSON.stringify(report),dir);
}finally{
  await browser?.close();await runtime.trash.stop();await runtime.imports.stop();await runtime.backups.stop();await runtime.webhooks.stop();
  await new Promise(r=>server.close(r));runtime.db.close();
}
