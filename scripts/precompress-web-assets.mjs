import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { hashedWebAsset } from '../shared/web-assets.js';

const compress = promisify(gzip);
export const precompressWebAssets = {
  name: 'znote-precompress-web-assets',
  apply: 'build',
  async writeBundle({ dir }, bundle) {
    // Read final bytes after Rollup/Vite have substituted all chunk links.
    // Serial compression avoids extra build workers and runtime CPU usage.
    for (const name of Object.keys(bundle).filter(name => hashedWebAsset.test(name))) {
      const path = join(dir, name);
      const bytes = await readFile(path);
      await writeFile(path + '.gz', await compress(bytes, { level: 9 }));
    }
  },
};
