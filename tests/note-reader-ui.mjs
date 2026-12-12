import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { writeMessageBlocks } from '../shared/message-blocks.js';

const dir = await mkdtemp(resolve('artifacts/note-reader-ui-'));
const runtime = createApp({ dataDir: dir, staticDir: resolve(process.env.UI_DIST || 'dist') });
const server = runtime.app.listen(0, '127.0.0.1');
await new Promise(ready => server.once('listening', ready));
const origin = 'http://127.0.0.1:' + server.address().port;
const title = '从街角到屋顶：城市建筑摄影笔记';
const sourceUrl = 'https://www.douyin.com/article/1234567890123456789';
const paragraphs = [
  '沿着南边的几条街慢慢走，会发现冷暖光线在不同时段照亮不同的结构。旧墙的表面、门厅的阴影和两座楼之间露出的天空都能作为参照。',
  '把机位向后移几步，再观察玻璃和墙面的边缘。决定画面重点之后，等行人走过明暗交界，记录下拍摄时间和站立的位置。',
  '回看当天的照片，把宽景与近景相邻排列，看看建筑入口、墙面纹理和街道本身是怎样连在一起的。下一次可以从同一个位置拍一张对照。',
];
const sections = ['先找一块好光', '观察建筑线条', '在路人经过时按快门', '沿步行路线组图', '回到同一个街角'];

async function request(context, method, path, payload = {}) {
  const response = await context.request.fetch(origin + path, { method, ...payload });
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function scrollArticle(page, reader, touch) {
  const box = await reader.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.75;
  if (touch) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 6; step += 1) {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ x, y: y - step * 26 }],
        });
        await page.waitForTimeout(28);
      }
      await page.waitForTimeout(140);
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await session.detach();
    }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 450);
  }
  await page.waitForFunction(() => document.querySelector('.note-reader-scroll')?.scrollTop > 70);
}

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const desktop = await browser.newContext({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
  const post = (path, data) => request(desktop, 'POST', path, { data });
  await post('/api/auth/setup', { password: 'reader-acceptance' });
  const library = await post('/api/collections', { name: '摄影参考' });
  await request(desktop, 'PATCH', '/api/preferences', { data: { default_collection_id: library.id } });
  const buffer = await readFile(resolve('public/themes/glitch/architecture-clean.webp'));
  const image = await request(desktop, 'POST', '/api/assets', {
    multipart: { file: { name: 'architecture.webp', mimeType: 'image/webp', buffer }, title: '建筑配图', collection_id: library.id },
  });
  const chapters = sections.map((heading, index) => [
    index === 1 ? heading + '\n---------------' : '## ' + heading,
    paragraphs[index % paragraphs.length],
    index === 1 ? '![阳光中的建筑](' + image.url + ')' : paragraphs[(index + 1) % paragraphs.length],
    index === 3 ? '~~~md\n## 围栏代码里的伪标题\n~~~' : paragraphs[(index + 2) % paragraphs.length],
  ].join('\n\n'));
  const note = await post('/api/items', {
    title, collection_id: library.id, tags: ['建筑观察'], source_url: sourceUrl,
    content: ['# **' + title + '**', paragraphs[0], ...chapters, '全文结尾：回家后补上日期和观察位置。'].join('\n\n'),
  });
  await post('/api/items', { title: '无章节短记', content: '这一条短记没有目录。', collection_id: library.id });
  await post('/api/items', { title: '空白笔记', collection_id: library.id });
  await post('/api/items', {
    title: '微信消息笔记', collection_id: library.id, tags: ['微信'],
    content: writeMessageBlocks([{ id: 'wx-1', content: '第一条消息正文' }, { id: 'wx-2', content: '第二条消息正文' }]),
  });

  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    storageState: await desktop.storageState(), reducedMotion: 'reduce',
  });
  const results = [];
  const readerSelector = '.note-detail.note-reading .note-reader-scroll';

  for (const [context, touch] of [[desktop, false], [phone, true]]) {
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const press = locator => touch ? locator.tap() : locator.click();
    const detail = page.getByRole('dialog', { name: '图文笔记', exact: true });
    const reader = detail.locator('.note-reader-scroll');
    const sidebar = detail.locator('.note-reader-sidebar');
    const open = label => press(page.getByRole('button', { name: '打开 ' + label, exact: true }));
    const close = dialog => press(dialog.getByRole('button', { name: '关闭窗口', exact: true }));
    const getTop = () => reader.evaluate(el => el.scrollTop);
    const staysAt = async position => assert.ok(Math.abs(await getTop() - position) <= 4, 'Reader should preserve its position');
    await page.goto(origin);
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.dataset.style = 'minimal';
      document.documentElement.dataset.palette = 'slate';
    });
    await open(title);
    await reader.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await reader.getByRole('heading', { name: title, exact: true }).count(), 1);
    assert.equal(await sidebar.isVisible(), !touch);
    assert.equal(await detail.locator('.detail-bottom').isVisible(), false);
    assert.equal(await detail.getByRole('textbox', { name: '标题', exact: true }).isVisible(), false);
    assert.equal(await detail.locator('.bgm-control').isVisible(), false);
    const layout = await reader.evaluate(el => ({
      height: el.clientHeight,
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
      readerOverflow: el.scrollWidth - el.clientWidth,
      maxScroll: el.scrollHeight - el.clientHeight,
    }));
    assert.ok(layout.height >= (touch ? 844 : 900) * 0.7);
    assert.ok(layout.pageOverflow <= 1 && layout.readerOverflow <= 1);
    assert.ok(layout.maxScroll > 350);
    await page.screenshot({ path: resolve(dir, touch ? 'mobile.png' : 'desktop.png') });
    await scrollArticle(page, reader, touch);
    const outline = touch ? page.locator('.note-reader-outline-dialog') : sidebar;
    if (touch) {
      await press(detail.getByRole('button', { name: '目录', exact: true }));
      await outline.waitFor();
      await page.screenshot({ path: resolve(dir, 'mobile-outline.png') });
    }
    const chapterLinks = outline.locator('.note-reader-toc a');
    assert.equal(await chapterLinks.count(), sections.length);
    assert.equal(await chapterLinks.filter({ hasText: '伪标题' }).count(), 0);
    const target = chapterLinks.filter({ hasText: sections[1] });
    await press(target);
    if (touch) await outline.waitFor({ state: 'hidden' });
    await page.waitForFunction(({ heading, selector }) => {
      const scroller = document.querySelector(selector);
      const section = [...scroller.querySelectorAll('h2')].find(node => node.textContent === heading);
      const distance = (section?.getBoundingClientRect().top ?? -Infinity) - scroller.getBoundingClientRect().top;
      return distance >= -2 && distance < scroller.clientHeight / 3;
    }, { heading: sections[1], selector: readerSelector });
    if (!touch) {
      await target.locator('xpath=self::*[@aria-current and @aria-current!="false"]').waitFor();
      await page.screenshot({ path: resolve(dir, 'desktop-active-chapter.png') });
    }

    const inlineImage = reader.getByRole('button', { name: '阳光中的建筑', exact: true });
    await inlineImage.scrollIntoViewIfNeeded();
    await inlineImage.evaluate(image => image.decode());
    const before = await getTop();
    await press(inlineImage);
    const gallery = page.getByRole('dialog', { name: '笔记配图', exact: true });
    await gallery.locator('.note-gallery-image').evaluate(image => image.decode());
    await close(gallery);
    await gallery.waitFor({ state: 'hidden' });
    await staysAt(before);

    await press(detail.getByRole('button', { name: '笔记信息', exact: true }));
    const info = page.locator('.note-reader-info');
    await info.waitFor();
    await info.getByText('建筑观察', { exact: true }).waitFor();
    await info.locator('dl dd').filter({ hasText: '摄影参考' }).waitFor();
    assert.ok(await info.locator('a[href="' + sourceUrl + '"]').count());
    const downloadEvent = page.waitForEvent('download');
    await press(info.getByRole('button', { name: '导出 Markdown', exact: true }));
    const download = await downloadEvent;
    const saved = await request(context, 'GET', '/api/items/' + note.id);
    assert.equal(await readFile(await download.path(), 'utf8'), saved.content);
    await close(info);
    await staysAt(before);

    await press(detail.getByRole('button', { name: '编辑', exact: true }));
    const editor = detail.getByRole('textbox', { name: '笔记正文', exact: true });
    assert.equal(await editor.inputValue(), saved.content);
    await press(detail.getByRole('button', { name: '预览', exact: true }));
    await reader.waitFor();
    await staysAt(before);
    if (touch) {
      await press(detail.getByRole('button', { name: '编辑', exact: true }));
      const edited = saved.content + '\n\n编辑验收：补充一段新记录。';
      await editor.fill(edited);
      const write = page.waitForResponse(response => response.url() === origin + '/api/items/' + note.id && response.request().method() === 'PATCH');
      await press(detail.getByRole('button', { name: '保存', exact: true }));
      assert.equal((await write).status(), 200);
      await press(detail.getByRole('button', { name: '预览', exact: true }));
      await reader.getByText('编辑验收：补充一段新记录。', { exact: true }).waitFor();
      assert.equal((await request(context, 'GET', '/api/items/' + note.id)).content, edited);
    }
    await reader.evaluate(el => { el.scrollTop = el.scrollHeight; });
    assert.ok(await reader.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 2));
    await reader.getByText('全文结尾：回家后补上日期和观察位置。', { exact: true }).waitFor();
    await close(detail);

    for (const label of ['无章节短记', '空白笔记']) {
      await open(label);
      await reader.getByRole('heading', { name: label, exact: true }).waitFor();
      assert.equal(await sidebar.isVisible(), false);
      assert.equal(await detail.getByRole('button', { name: '目录', exact: true }).isVisible(), false);
      await close(detail);
    }
    await open('微信消息笔记');
    await detail.getByText('第一条消息正文', { exact: true }).waitFor();
    assert.equal(await detail.locator('.message-block').count(), 2);
    assert.ok(await detail.getByRole('button', { name: '编辑消息', exact: true }).first().isVisible());
    await close(detail);
    assert.deepEqual(errors, []);
    results.push({ input: touch ? 'touch' : 'desktop', ...layout, exportOriginal: true, reachedEnd: true });
    await page.close();
  }
  await writeFile(resolve(dir, 'result.json'), JSON.stringify(results, null, 2) + '\n');
  console.log('PASS reader from real library cards: desktop and touch, long scroll, active outline, image return, source metadata, original Markdown export, edit/save/return, short/empty/WeChat notes. Evidence:', dir);
} finally {
  await browser?.close();
  await runtime.weixin.stop();
  await runtime.trash.stop();
  await runtime.imports.stop();
  await runtime.backups.stop();
  await runtime.webhooks.stop();
  await new Promise(done => server.close(done));
  runtime.db.close();
}
