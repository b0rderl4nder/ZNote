import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCapturePage } from '../server/capture-page.js';
import { extractComicChapter } from '../server/capture-comic.js';

const source = 'https://mhjia.cc/novel46659/chapter34.html';
const imageUrl = index => `https://img1.du8.in/hmpic/book/chapter/page-${index}.webp?x=signed&page=${index}`;
const html = (count = 102) => `<ol class="breadcrumb"><li><h1>漫画示例</h1></li><li><h1>第 34 章</h1></li></ol>
  <img class="comic_img" id="ad" data-original="https://img1.du8.in/hmpic/ad.webp">
  <div class="chapter-content">${Array.from({ length: count }, (_, index) =>
    `<img class="comic_img lazy" id="img${index}" data-original="${imageUrl(index).replace('&', '&amp;')}" src="/novel/js/imgloading.gif">`).join('')}</div>`;

test('the MangaJia novel path saves the whole 102-page reading pane in source order as a group', () => {
  const result = extractCapturePage(html(), source);
  assert.equal(result.title, '漫画示例 · 第 34 章');
  assert.equal(result.url, source);
  assert.equal(result.default_image_mode, 'group');
  assert.match(result.content, /页数：102/);
  assert.deepEqual(result.images, Array.from({ length: 102 }, (_, index) => imageUrl(index)));
  assert.equal(extractComicChapter(html(), source.replace('mhjia.cc', 'mhjia.cc.example.com')), null);
  assert.equal(extractComicChapter(html(), 'https://mhjia.cc/novel46659/'), null);
  assert.equal(extractComicChapter('<div class="chapter-content"><p>这是文字章节。</p></div>', source), null);
});

test('the MangaJia reader rejects missing or duplicate pages and placeholder or foreign URLs', () => {
  assert.throws(() => extractCapturePage(html(0), source), /未提供章节图片/);
  assert.throws(() => extractCapturePage(html(2).replace('id="img1"', 'id="img2"'), source), /页码不连续/);
  assert.throws(() => extractCapturePage(html(2).replace('data-original="https://img1.du8.in/hmpic/book/chapter/page-1.webp?x=signed&amp;page=1"', ''), source), /原图地址无效/);
  assert.throws(() => extractCapturePage(html(2).replace('page-1.webp?x=signed&amp;page=1', 'page-0.webp?x=signed&amp;page=0'), source), /图片重复/);
  assert.throws(() => extractCapturePage(html(1).replace('https://img1.du8.in/hmpic/book/', 'https://img1.du8.in.example.com/hmpic/book/'), source), /原图地址无效/);
});
