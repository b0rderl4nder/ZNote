import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../server/app.js';
import { digest } from '../server/storage.js';

test('authenticated thumbnail revalidation after server cache eviction skips the decoder', async t => {
  const dataDir = await mkdtemp(join(resolve(tmpdir()), 'znote-thumb-'));
  const token = randomUUID();
  const id = randomUUID();
  const path = '/media/' + id + '/thumbnail';
  let runtime, server;
  async function start() {
    runtime = createApp({ dataDir });
    server = runtime.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
  }
  async function stop() {
    await new Promise(resolve => server.close(resolve));
    for (const name of ['captures', 'imports', 'weixin', 'trash', 'backups', 'webhooks']) await runtime[name].stop();
    runtime.db.close();
    runtime = null;
  }
  function request(headers = {}, target = path) {
    return new Promise((resolve, reject) => {
      get({ host: '127.0.0.1', port: server.address().port, path: target, headers: { Authorization: 'Bearer ' + token, ...headers } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      }).on('error', reject);
    });
  }
  t.after(async () => {
    if (runtime) await stop();
    if (dirname(dataDir) === resolve(tmpdir()) && /^znote-thumb-[a-zA-Z0-9]+$/.test(basename(dataDir))) await rm(dataDir, { recursive: true });
  });
  await start();
  runtime.db.prepare("INSERT INTO tokens(id,name,hash,scope,kind,created_at) VALUES(?,'test',?,'read','api',?)")
    .run(randomUUID(), digest(Buffer.from(token)), new Date().toISOString());
  const original = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#4577ac' } }).jpeg().toBuffer();
  await writeFile(join(dataDir, 'media', 'photo.jpg'), original);
  runtime.db.prepare("INSERT INTO items(id,kind,title,mime,file_key,hash,created_at,updated_at) VALUES(?,'image','photo','image/jpeg','photo.jpg',?,?,?)")
    .run(id, digest(original), '2026-01-01', '2026-01-01');
  const initial = await request();
  assert.equal(initial.status, 200);
  assert.equal(initial.headers['cache-control'], 'private, no-cache');
  assert.equal((await sharp(initial.body).metadata()).width, 800);
  const validator = initial.headers.etag;
  assert.ok(validator);

  await stop(); await start(); // Actual empty worker/cache, existing browser copy.
  const condition = { 'If-None-Match': '"other", ' + validator };
  assert.equal(runtime.diagnostics().preview_cache_bytes, 0);
  const startTime = performance.now();
  const hit = await request(condition);
  t.diagnostic('conditional GET with cold server cache: ' + (performance.now() - startTime).toFixed(1) + ' ms; worker peak ' + runtime.diagnostics().thumbnail_peak);
  assert.equal(hit.status, 304);
  assert.equal(hit.headers.etag, validator);
  assert.equal(hit.body.length, 0);
  assert.equal(runtime.diagnostics().thumbnail_peak, 0);
  assert.equal(runtime.diagnostics().preview_cache_bytes, 0);
  assert.equal((await request({ ...condition, Authorization: '' })).status, 401);
  assert.equal((await request(condition, '/media/missing/thumbnail')).status, 404);
  const miss = await request({ 'If-None-Match': '"stale"' });
  assert.equal(miss.status, 200);
  assert.deepEqual(miss.body, initial.body);
  assert.equal(runtime.diagnostics().thumbnail_peak, 1);
  const forced = await request({ ...condition, 'Cache-Control': 'no-cache' });
  assert.equal(forced.status, 200);
  assert.deepEqual(forced.body, initial.body);

  // A restored item may have the same id and a different original.
  const changed = await sharp({ create: { width: 240, height: 160, channels: 3, background: '#b77935' } }).jpeg().toBuffer();
  await writeFile(join(dataDir, 'media', 'photo2.jpg'), changed);
  runtime.db.prepare("UPDATE items SET hash=?,file_key='photo2.jpg' WHERE id=?").run(digest(changed), id);
  const replaced = await request(condition);
  assert.equal(replaced.status, 200);
  assert.notEqual(replaced.headers.etag, validator);
  assert.equal((await sharp(replaced.body).metadata()).width, 240);
});
