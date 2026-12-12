import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const extension = resolve(process.env.ZNOTE_EXTENSION_PATH || 'addons/browser/clipper');
const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4,\nhttps://cdn.example.test/part0.ts\n#EXTINF:4,\nhttps://cdn.example.test/part1.ts\n#EXT-X-ENDLIST\n';
for (const touch of [false, true]) {
  const profile = await mkdtemp(join(tmpdir(), 'znote-topfaps-test-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'msedge', headless: true, hasTouch: touch,
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  try {
    let manifestRequests = 0;
    await context.route('https://topfaps.com/video/42', route => route.fulfill({
      contentType: 'text/html', body: `<!doctype html><html><body><button id="play">Play</button><script>
        document.querySelector('#play').onclick = () => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', '/m3u8/42.m3u8');
          xhr.send();
        };
      </script></body></html>`,
    }));
    await context.route('https://topfaps.com/m3u8/42.m3u8', route => {
      manifestRequests++;
      return route.fulfill({ status: manifestRequests === 1 ? 200 : 403,
        contentType: 'application/vnd.apple.mpegurl', body: manifestRequests === 1 ? manifest : 'Already used' });
    });
    await context.route('https://cdn.example.test/part*.ts', route => route.fulfill({
      contentType: 'video/mp2t', body: Buffer.from([0x47, 0, 0, 0x10]),
    }));
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto('https://topfaps.com/video/42');
    const dock = page.locator('[data-znote-overlay] button').first();
    await dock.waitFor();
    if (touch) await dock.tap(); else await dock.click();
    if (touch) await page.locator('#play').tap(); else await page.locator('#play').click();
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await options.waitForFunction(async () => {
      const state = (await chrome.storage.session.get('sniffTabs')).sniffTabs || {};
      return Object.values(state).some(tab => tab.resources?.some(r => r.playlist_text?.startsWith('#EXTM3U')));
    });
    const packaged = await options.evaluate(async () => {
      const state = (await chrome.storage.session.get('sniffTabs')).sniffTabs;
      const resource = Object.values(state).flatMap(tab => tab.resources || []).find(r => r.playlist_text);
      const { packageHls } = await import('./hls-package.js');
      const bundle = await packageHls(resource.url, { initialManifest: resource.playlist_text });
      return { files: bundle.files.size, bytes: bundle.bytes };
    });
    assert.deepEqual(packaged, { files: 3, bytes: 8 });
    assert.equal(manifestRequests, 1, 'the one-time manifest must not be requested a second time');
    await options.evaluate(async () => {
      const state = (await chrome.storage.session.get('sniffTabs')).sniffTabs;
      const resource = Object.values(state).flatMap(tab => tab.resources || []).find(r => r.playlist_text);
      await chrome.storage.session.set({ 'media-topfaps-test': { ...resource, action: 'preview', created: Date.now() } });
    });
    const preview = await context.newPage();
    const pageErrors = [];
    preview.on('pageerror', error => pageErrors.push(error.message));
    await preview.goto(`chrome-extension://${id}/media.html?id=topfaps-test`);
    await preview.waitForTimeout(1000);
    assert.equal(manifestRequests, 1, 'preview must use the captured playlist too');
    assert.deepEqual(pageErrors, []);
    console.log(`PASS: ${touch ? 'touch' : 'desktop'} player response captured and packaged without replaying the signed playlist`);
  } finally {
    await context.close();
  }
}
