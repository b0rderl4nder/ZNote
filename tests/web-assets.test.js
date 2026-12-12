import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, basename, join, resolve } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../server/app.js';
import { precompressWebAssets } from '../scripts/precompress-web-assets.mjs';

test('hashed assets negotiate prebuilt gzip, cache variants independently and preserve identity byte ranges', async t => {
  const dir = await mkdtemp(join(resolve(tmpdir()), 'znote-webassets-'));
  const staticDir = join(dir, 'dist');
  await mkdir(join(staticDir, 'assets'), { recursive:true });
  const js = 'assets/Workspace-abAB09_-.js', css = 'assets/index-acBDExyz.css';
  const legacy = 'assets/old-N0gzip_1.js', publicFile = 'assets/config.js';
  const script = Buffer.from('export default "知识库";\n'.repeat(150));
  const fixtures = { [js]:script, [css]:'main{width:auto}', [legacy]:'// legacy', [publicFile]:'// config', 'index.html':'<!doctype html><title>Test</title>' };
  for (const [name, value] of Object.entries(fixtures)) await writeFile(join(staticDir, name), value);
  const bundle = Object.fromEntries([js, css, publicFile, 'index.html'].map(key => [key, {}]));
  await precompressWebAssets.writeBundle({ dir:staticDir }, bundle);
  assert.deepEqual(await readFile(join(staticDir, js)), script);
  await assert.rejects(readFile(join(staticDir, publicFile + '.gz')), { code:'ENOENT' });
  await assert.rejects(readFile(join(staticDir, 'index.html.gz')), { code:'ENOENT' });
  const runtime = createApp({ dataDir:join(dir,'data'), staticDir });
  const server = runtime.app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    for (const name of ['captures','imports','weixin','trash','backups','webhooks']) await runtime[name].stop();
    runtime.db.close();
    if (dirname(dir) === resolve(tmpdir()) && /^znote-webassets-[a-zA-Z0-9]+$/.test(basename(dir))) await rm(dir, { recursive:true });
  });
  function request(name, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      get({ host:'127.0.0.1', port:server.address().port, path:'/' + name, method, headers }, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks) }));
        res.on('error', reject);
      }).on('error', reject);
    });
  }
  const gz = { 'Accept-Encoding':'gzip, deflate, br' };
  const compressed = await request(js, gz);
  assert.equal(compressed.status, 200);
  assert.equal(compressed.headers['content-encoding'], 'gzip');
  assert.equal(compressed.headers.vary, 'Accept-Encoding');
  assert.match(compressed.headers['content-type'], /javascript/);
  assert.match(compressed.headers['cache-control'], /max-age=31536000, immutable/);
  assert.ok(compressed.body.length < script.length);
  assert.deepEqual(gunzipSync(compressed.body), script);
  const identity = await request(js, { 'Accept-Encoding':'gzip;q=0' });
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.deepEqual(identity.body, script);
  assert.notEqual(identity.headers.etag, compressed.headers.etag);
  assert.equal((await request(js, { ...gz, 'If-None-Match':compressed.headers.etag })).status, 304);
  assert.equal((await request(js, { ...gz, 'If-None-Match':identity.headers.etag })).status, 200);
  const head = await request(js, gz, 'HEAD');
  assert.equal(Number(head.headers['content-length']), compressed.body.length);
  assert.equal(head.body.length, 0);
  const range = await request(js, { ...gz, Range:'bytes=0-4' });
  assert.equal(range.status, 206);
  assert.equal(range.headers['content-encoding'], undefined);
  assert.deepEqual(range.body, script.subarray(0,5));
  const stylesheet = await request(css, gz);
  assert.match(stylesheet.headers['content-type'], /text\/css/);
  assert.equal(gunzipSync(stylesheet.body).toString(), fixtures[css]);
  assert.deepEqual((await request(legacy, gz)).body, Buffer.from(fixtures[legacy]));
  assert.equal((await request(legacy, { 'Accept-Encoding':'gzip, identity;q=0' })).status, 406);
  const missing = await request('assets/missing-abAB09_-.js', gz);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers['content-encoding'], undefined);
  for (const name of ['', publicFile, 'api/health', 'media/missing/thumbnail']) {
    const r = await request(name, gz);
    assert.equal(r.headers['content-encoding'], undefined);
    assert.doesNotMatch(r.headers['cache-control'] || '', /immutable/);
  }
});
