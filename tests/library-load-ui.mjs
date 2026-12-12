import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';

// Compare separate, cold browser contexts against the same fixture and network profile.
const stage = process.argv[2] || 'candidate';
assert.ok(['baseline','candidate'].includes(stage));
const evidence = resolve('artifacts/load-speed');
await mkdir(evidence, {recursive:true});
const dataDir = await mkdtemp(resolve(evidence, 'startup-'));
const runtime = createApp({dataDir, staticDir:resolve(process.env.UI_DIST || 'dist')});
const server = runtime.app.listen(0, '127.0.0.1');
await new Promise(done => server.once('listening', done));
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  const write = async (path, data, cookie, method='POST') => {
    const r = await fetch(origin + path, {method, headers:{'Content-Type':'application/json', ...(cookie && {Cookie:cookie})}, body:JSON.stringify(data)});
    assert.ok(r.ok, await r.clone().text());
    return r;
  };
  const setup = await write('/api/auth/setup', {password:'local-fixture'});
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  const library = await (await write('/api/collections',{name:'加载测试'},cookie)).json();
  await write('/api/preferences',{default_collection_id:library.id},cookie,'PATCH');
  await write('/api/items',{title:'载入阅读器',collection_id:library.id,content:'# 载入阅读器\n\n## 第一节\n\n正文已载入'},cookie);
  browser = await chromium.launch({channel:'msedge', headless:true});
  const samples = [];
  for (let i=0;i<4;i++) {
    const touch = i===3;
    const ctx = await browser.newContext({viewport:touch?{width:390,height:844}:{width:1366,height:820},hasTouch:touch,serviceWorkers:'block'});
    try {
      await ctx.addCookies([{name:'znote_session',value:cookie.slice('znote_session='.length),url:origin}]);
      const page = await ctx.newPage(), requests=[], errors=[];
      page.on('pageerror', e=>errors.push(e.message));
      page.on('request', r=>requests.push(new URL(r.url()).pathname));
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:65,downloadThroughput:500000,uploadThroughput:250000});
      await page.goto(origin, {waitUntil:'commit'});
      const card = page.getByRole('button',{name:'打开 载入阅读器',exact:true});
      await card.waitFor();
      const measurement = await page.evaluate(()=>({
        cardMs: Math.round(performance.now()),
        scripts:performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.endsWith('.js')).map(e=>({file:new URL(e.name).pathname, bytes:e.encodedBodySize}))
      }));
      measurement.jsBytes=measurement.scripts.reduce((n,r)=>n+r.bytes,0);
      measurement.catalogue=requests.filter(p=>p==='/api/collections').length;
      measurement.auth=requests.filter(p=>p==='/api/auth/status'||p==='/api/me');
      if(stage==='candidate') {
        assert.equal(measurement.catalogue,1);
        assert.deepEqual(measurement.auth,['/api/me']);
        assert.ok(!requests.some(p=>/\/(ItemDetail|SettingsPanel)-/.test(p)));
      }
      if(touch)await card.tap();else await card.click();
      await page.getByText('正文已载入',{exact:true}).waitFor();
      await page.getByRole('button',{name:'关闭窗口',exact:true}).click();
      await card.waitFor();
      if(stage==='candidate') assert.ok(requests.some(p=>/\/ItemDetail-/.test(p)));
      if (!touch) {
        let releaseStorage;
        if (stage==='candidate') {
          const gate = new Promise(done => { releaseStorage = done; });
          await page.route('**/api/storage', async route => { await gate; await route.continue(); });
        }
        await page.getByRole('button',{name:'个人设置',exact:true}).click();
        try {
          await page.getByRole('dialog').getByText('局域网访问',{exact:true}).first().waitFor();
          if (stage==='candidate') await page.locator('.settings-footer').getByText(/无损压缩原图/).waitFor();
        } finally { releaseStorage?.(); }
        await page.keyboard.press('Escape');
        await card.waitFor();
        if(stage==='candidate') assert.ok(requests.some(p=>/\/SettingsPanel-/.test(p)));
      }
      assert.deepEqual(errors,[]);
      samples.push({...measurement,touch});
    } finally {await ctx.close();}
  }
  if (stage==='candidate') {
    const guest = await browser.newContext({serviceWorkers:'block'});
    try {
      const page = await guest.newPage();
      await page.goto(origin);
      await page.getByRole('heading',{name:'欢迎回到你的知识库'}).waitFor();
      await page.getByLabel('访问密码 / PIN').fill('local-fixture');
      await page.getByRole('button',{name:'进入知识库'}).click();
      const card = page.getByRole('button',{name:'打开 载入阅读器',exact:true});
      await card.waitFor();
      let release;
      const gate = new Promise(done => { release = done; });
      await page.route('**/assets/ItemDetail-*.js', async route => { await gate; await route.continue(); });
      try {
        await card.click();
        const pending = page.getByRole('dialog',{name:'内容详情',exact:true});
        await pending.getByRole('status').waitFor();
        await pending.getByRole('button',{name:'关闭窗口'}).click();
      } finally { release(); }
      await card.click(); await page.getByText('正文已载入',{exact:true}).waitFor();
      assert.equal(await page.getByRole('dialog').count(),1);
      await page.getByRole('button',{name:'关闭窗口',exact:true}).click();
      const settingsRoute = '**/assets/SettingsPanel-*.js';
      await page.route(settingsRoute, route => route.abort('failed'));
      await page.getByRole('button',{name:'个人设置',exact:true}).click();
      const retry = page.getByRole('alert').getByRole('button',{name:'重试加载'});
      await retry.waitFor();
      await page.unroute(settingsRoute);
      await retry.click();
      await page.locator('.settings-footer').getByText(/无损压缩原图/).waitFor({timeout:5000});
    } finally { await guest.close(); }
  }
  await writeFile(resolve(evidence,stage+'.json'),JSON.stringify(samples,null,2));
  console.log(stage, samples.map(({cardMs,jsBytes,catalogue,auth,touch})=>({cardMs,jsBytes,catalogue,auth,touch})));
} finally {
  await browser?.close();
  await Promise.all([runtime.captures.stop(),runtime.trash.stop(),runtime.imports.stop(),runtime.backups.stop(),runtime.webhooks.stop()]);
  await new Promise(done=>server.close(done));
  runtime.db.close();
}
