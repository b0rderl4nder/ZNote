import { hashedWebAsset } from '../shared/web-assets.js';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

export function serveHashedWebAssets(root) {
  return (req, res, next) => {
    const name = req.path.slice(1);
    if (!['GET', 'HEAD'].includes(req.method) || !hashedWebAsset.test(name)) return next();
    res.vary('Accept-Encoding');
    const identity = req.acceptsEncodings('identity');
    const encoding = req.headers.range && identity ? 'identity' : req.acceptsEncodings('gzip', 'identity');
    if (!encoding) return res.sendStatus(406);
    const send = gzip => res.sendFile(name + (gzip ? '.gz' : ''), {
      root, immutable:true, maxAge:'1y',
      headers:{
        // Keep the validators distinct even if both files share size/mtime.
        ETag:`W/"${name}-${gzip ? 'gzip' : 'identity'}"`,
        ...(gzip && {
          'Content-Encoding':'gzip',
          'Content-Type':name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
        }),
      },
    }, error => {
      if (!error || error.code === 'ECONNABORTED') return;
      if (res.headersSent) return next(error);
      // Failed range or file reads must not label an error body as compressed.
      for (const key of ['Content-Encoding', 'Content-Type', 'Content-Length', 'Cache-Control', 'ETag', 'Last-Modified']) res.removeHeader(key);
      if (error.status === 404 && gzip && identity) return send(false); // older builds
      if (error.status === 404 && gzip && !identity) {
        return stat(join(root, name)).then(
          file => file.isFile() ? res.sendStatus(406) : next(),
          err => ['ENOENT','ENOTDIR'].includes(err.code) ? next() : next(err),
        );
      }
      if (error.status === 404) return next();
      next(error);
    });
    send(encoding === 'gzip');
  };
}
