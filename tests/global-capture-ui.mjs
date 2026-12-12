import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const directory = await mkdtemp(resolve('artifacts/global-capture-ui-'));
const extension = resolve(process.env.ZNOTE_CLIPPER_DIR || 'addons/browser/clipper');
const jobs = new Map();
let statusUnavailable = false;
let archive = [];
const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yZ1sAAAAASUVORK5CYII=', 'base64');
const savedItem = randomUUID();
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost'), path = url.pathname;
  const json = (data, status = 200) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(data));
  };
  if (path === '/api/health') return json({ status: 'ok' });
  if (path === '/api/me') return json({ scope: 'write' });
  if (path === '/api/collections') return json([]);
  if (path === '/api/items/'+savedItem) {
    return json({title:'窗边摄影参考 · 1',group_title:'窗边摄影参考',thumbnail_url:'/media/'+savedItem+'/thumbnail'});
  }
  if (path === '/api/captures' && request.method === 'POST') {
    let payload = '';
    for await (const chunk of request) payload += chunk;
    const { text } = JSON.parse(payload);
    const job = { id: randomUUID(), title: text, source_url: text, status: 'running',
      message: '正在保存配图', media_progress: { saved: 34, expected: 205 } };
    jobs.set(job.id, job);
    return json(job, 202);
  }
  if(path==='/api/captures'&&url.searchParams.has('source')){
    const source=url.searchParams.get('source');
    const job=[...jobs.values()].find(entry=>entry.source_url.split('?')[0]===source.split('?')[0]);
    return json({job:job?{...job,repeat_required:true}:null});
  }
  if (path === '/api/captures') return json({jobs:[...jobs.values(),...archive]});
  if (path === '/api/imports') return json({jobs:[]});
  const match = path.match(/^\/api\/captures\/([a-f0-9-]+)(\/retry)?$/);
  if (match && jobs.has(match[1])) {
    const job = jobs.get(match[1]);
    if (match[2]) Object.assign(job, { status: 'running', message: '正在补采失败页' });
    if (statusUnavailable && !match[2]) return json({ error: '暂时无法查询' }, 503);
    return json(job);
  }
  if (path.startsWith('/api/')) return json({ error: 'Not found' }, 404);
  if (path === '/cover.png'||path==='/media/'+savedItem+'/thumbnail') {
    response.writeHead(200, { 'Content-Type':'image/png' });
    return response.end(cover);
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  const title = path==='/first' ? '海边建筑图集' : '窗边摄影参考';
  response.end(`<!doctype html><title>${title}</title><meta property="og:image" content="/cover.png"><main>图库验收</main>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const site = 'http://localhost:' + server.address().port;
let context;
try {
  context = await chromium.launchPersistentContext(join(directory, 'edge'), {
    channel: 'msedge', headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--disable-gpu', '--renderer-process-limit=2'],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(server => chrome.storage.local.set({ server, token: 'test-write', saveAction: 'save' }), base);
  for (const name of ['first', 'second']) {
    const source = await context.newPage();
    source.setDefaultTimeout(8000);
    await source.goto(site + '/' + name);
    const tools = source.locator('[data-znote-page-tools]');
    const open = tools.getByRole('button', { name: /^展开 ZNote 采集工具/ });
    await tools.locator('.tools:not([hidden])').waitFor();
    if (await open.isVisible()) await open.click();
    await tools.getByRole('button', { name: '采集当前作品', exact: true }).click();
    await expectBadge(name === 'first' ? '1' : '2');
    await source.close();
  }
  const [first, second] = [...jobs.values()];
  archive=[{id:randomUUID(),source_url:first.source_url+'?utm_source=duplicate',title:'旧重复记录',status:'failed',
    created_at:new Date().toISOString(),message:'旧请求已失败'},
  {id:randomUUID(),source_url:site+'/removed',title:'较新的失效记录',status:'removed',
    created_at:new Date().toISOString()}];
  const other = context.pages()[0] || await context.newPage();
  await other.goto(site + '/another-page');
  const popup = await context.newPage();
  await popup.goto(new URL('popup.html', worker.url()).href);
  await popup.locator('body[data-ready=true]').waitFor();
  assert.equal(await popup.getByRole('tab', { name: /任务/ }).getAttribute('aria-selected'), 'true');
  const firstCard=popup.locator('#previous-capture-list .task-card').filter({hasText:'海边建筑图集'});
  await firstCard.getByText(/34 \/ 205/).waitFor();
  await popup.getByText('较新的失效记录',{exact:true}).waitFor();
  assert.equal(await popup.locator('.task-card').first().getAttribute('data-state'),'running');
  assert.equal(await popup.getByText('旧重复记录',{exact:true}).count(),0);
  const bar=firstCard.getByRole('progressbar');
  const fill=await bar.locator('div').evaluate(el=>{el.dataset.testTracked='yes';return el.getBoundingClientRect().width;});
  first.media_progress.saved=117;
  await firstCard.getByText(/117 \/ 205/).waitFor();
  assert.equal(await bar.getAttribute('aria-valuenow'),'117');
  await popup.waitForFunction(firstFill=>[...document.querySelectorAll('[data-test-tracked=yes]')]
    .some(el=>el.getBoundingClientRect().width>firstFill*1.8),fill);
  await firstCard.locator('img:not([hidden])').waitFor();
  assert.equal(await firstCard.locator('img').evaluate(img=>img.naturalWidth),1);
  await popup.close();
  const duplicate=await context.newPage();
  await duplicate.goto(site+'/first?utm_source=duplicate');
  await duplicate.getByRole('button',{name:/^展开 ZNote 采集工具/}).click();
  await duplicate.getByRole('button',{name:'采集当前作品',exact:true}).click();
  const confirmation=duplicate.getByRole('dialog',{name:'这个链接正在采集'});
  await confirmation.getByText(/117 \/ 205/).waitFor();
  await confirmation.getByRole('button',{name:'查看进度'}).click();
  await confirmation.waitFor({state:'hidden'});
  assert.equal(jobs.size,2,'same work requested in another tab reuses its active task');
  await duplicate.close();
  Object.assign(first, { status: 'failed', message: '第 35 页图片读取超时',finished_at:new Date().toISOString() });
  Object.assign(second, { status: 'completed', message: '图片组已入库', item_id:savedItem, media_progress: { saved: 205, expected: 205 },finished_at:new Date().toISOString() });
  assert.ok(await worker.evaluate(() => chrome.alarms.get('znote-capture-progress')));
  for (let attempt = 0; attempt < 40; attempt++) {
    const states = await worker.evaluate(async () =>
      (await chrome.storage.local.get('captureReceipts')).captureReceipts.map(row => row.state).sort());
    if (states.join(',') === 'completed,failed') break;
    assert.ok(attempt < 39, 'Background task status did not refresh');
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  await expectResultNotifications([first.id,second.id]);
  statusUnavailable = true;
  const reopened = await context.newPage();
  await reopened.goto(new URL('popup.html', worker.url()).href);
  await reopened.getByRole('tab', { name: /任务/ }).click();
  await reopened.getByText('第 35 页图片读取超时', { exact: false }).waitFor();
  await reopened.getByText('图片组已入库', { exact: false }).waitFor();
  await reopened.getByText('海边建筑图集',{exact:true}).waitFor();
  await reopened.getByText('窗边摄影参考',{exact:true}).waitFor();
  await reopened.waitForFunction(()=>document.querySelector('#gallery-task .task-cover img')?.src.startsWith('blob:'));
  await reopened.screenshot({ path: join(directory, 'tasks.png') });
  statusUnavailable = false;
  await reopened.getByRole('button', { name: '重试任务', exact: true }).click();
  assert.equal(first.status, 'running');
  await expectBadge('1');
  await worker.evaluate(({server,id})=>chrome.storage.local.set({lastImport:{id,server,kind:'imports',
    title:'https://www.bilibili.com/video/BV1taskfixture',source:'https://www.bilibili.com/video/BV1taskfixture'}}),
    {server:base,id:randomUUID()});
  const history=await context.newPage();
  await history.route('https://api.bilibili.com/x/web-interface/view?bvid=BV1taskfixture',route=>
    route.fulfill({json:{data:{bvid:'BV1taskfixture',title:'摄影灯光教程',pic:site+'/cover.png'}}}));
  await history.goto(new URL('popup.html',worker.url()).href);
  await history.locator('#video-task').getByText('记录已失效',{exact:true}).waitFor();
  await history.getByText('摄影灯光教程',{exact:true}).waitFor();
  await history.waitForFunction(()=>document.querySelector('#video-task img')?.naturalWidth===1);
  assert.equal(await history.locator('#video-task .task-source').getAttribute('href'),'https://www.bilibili.com/video/BV1taskfixture');
  await history.getByRole('tab',{name:'采集',exact:true}).click();
  await history.getByRole('heading',{name:'从链接采集'}).waitFor();
  assert.equal(await history.locator('.link-capture').evaluate(form=>form.open),true);
  assert.equal(await history.locator('#current-capture').isVisible(),false);
  archive=Array.from({length:49},(_,i)=>({id:randomUUID(),title:'服务器历史 '+i,status:'completed',
    created_at:new Date(2025,0,i+1).toISOString(),source_url:site+'/archive/'+i}));
  const archived=await context.newPage();
  await archived.goto(new URL('popup.html',worker.url()).href);
  await archived.getByRole('button',{name:'下一页',exact:true}).waitFor();
  await archived.getByRole('button',{name:'下一页',exact:true}).click();
  await archived.locator('#task-page-count').getByText(/第 2 \/ 4 页/).waitFor();

  const legacy = {id:randomUUID(),title:'旧版长图集',source_url:site+'/legacy',status:'failed',
    finished_at:new Date(Date.now()-3*60*60_000).toISOString(),message:'E-Hentai 图集超过 200 张，请分段采集'};
  jobs.set(legacy.id,legacy);
  await worker.evaluate(async ({job,server})=>{
    const {captureReceipts}=await chrome.storage.local.get('captureReceipts');
    await chrome.storage.local.set({captureReceipts:[...captureReceipts,{key:'legacy-pending',kind:'captures',
      jobId:job.id,server,source:job.source_url,state:'queued',created_at:Date.now(),checkedAt:Date.now()}]});
    await chrome.alarms.create('znote-capture-progress',{when:Date.now()+500});
  },{job:legacy,server:base});
  for (let attempt=0;attempt<40;attempt++){
    const receipt=await worker.evaluate(async id=>(await chrome.storage.local.get('captureReceipts')).captureReceipts.find(row=>row.jobId===id),legacy.id);
    if(receipt?.state==='failed')break;
    assert.ok(attempt<39,'historical failure was not reconciled with the cached task');
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  assert.equal(await worker.evaluate(async id=>Boolean((await chrome.notifications.getAll())['znote-task-'+id]),legacy.id),false);
  console.log('PASS independent Edge: close source tabs, monitor in background, preserve results during status outage and retry an older failed task');
  console.log('PASS stale 200-image failure is reconciled in history without an OS notification');

  async function expectBadge(text) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await worker.evaluate(() => chrome.action.getBadgeText({})) === text) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail('Expected toolbar badge ' + text);
  }
  async function expectResultNotifications(ids) {
    for(let attempt=0;attempt<20;attempt++){
      const keys=await worker.evaluate(()=>chrome.notifications.getAll());
      if(ids.every(id=>keys['znote-task-'+id]))return;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    assert.fail('Completion and failure notifications were not created in background');
  }
} finally {
  await context?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
