import test from 'node:test';
import assert from 'node:assert/strict';
import { packageHls } from '../addons/browser/clipper/hls-package.js';

test('a captured single-use HLS playlist packages segments without fetching the playlist again', async () => {
  const url = 'https://example.test/m3u8/42.m3u8?single-use=1';
  const playlist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4,\nhttps://cdn.example.test/part0.ts\n#EXTINF:4,\nhttps://cdn.example.test/part1.ts\n#EXT-X-ENDLIST\n';
  const requested = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    requested.push(String(input));
    if (String(input) === url) return new Response('Already used', { status: 403 });
    return new Response(new Uint8Array([0x47, 0, 0, 0x10]), { status: 200 });
  };
  try {
    const bundle = await packageHls(url, { initialManifest: playlist });
    assert.equal(bundle.files.size, 3);
    assert.equal(bundle.bytes, 8);
    assert.deepEqual(requested, ['https://cdn.example.test/part0.ts', 'https://cdn.example.test/part1.ts']);
    const localPlaylist = await bundle.files.get('index.m3u8').text();
    assert.match(localPlaylist, /part-1\.bin/);
    assert.match(localPlaylist, /part-2\.bin/);
    assert.doesNotMatch(localPlaylist, /cdn\.example\.test/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
