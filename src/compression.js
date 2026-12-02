// Response compression with Node's built-in zlib (no extra package). On slow mobile networks most of the
// wait is bytes: the 95 KB stylesheet is about 19 KB with Brotli. Two parts:
// - compressAssets: text assets under /assets (CSS, JS, SVG, JSON, manifest) are compressed once per file
//   version and kept in memory, then served with Content-Encoding. Everything else falls through to static.
// - compressResponses: HTML and JSON sent with res.send (every EJS page, API answers) is compressed on the fly.
// Clients that don't send Accept-Encoding get the plain response. Responses vary on Accept-Encoding.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MIN_BYTES = 1024;
const ASSET_TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const TEXT_TYPE = /^(text\/|application\/(json|javascript|manifest\+json)|image\/svg\+xml)/;

// Brotli if the client accepts it, otherwise gzip, otherwise nothing.
function encodingFor(req) {
  const header = String(req.headers['accept-encoding'] || '');
  const accepts = name => new RegExp(`(^|,)\\s*${name}\\s*(;\\s*q=(?!0(\\.0*)?\\s*(,|$))[\\d.]+)?\\s*(,|$)`, 'i').test(header);
  return accepts('br') ? 'br' : accepts('gzip') ? 'gzip' : null;
}
function compress(buffer, encoding, quality) {
  return encoding === 'br'
    ? zlib.brotliCompressSync(buffer, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality === 'max' ? 11 : 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.length } })
    : zlib.gzipSync(buffer, { level: quality === 'max' ? 9 : 6 });
}
function vary(res) {
  const current = res.get('Vary');
  if (!current) res.set('Vary', 'Accept-Encoding');
  else if (!/accept-encoding/i.test(current)) res.set('Vary', `${current}, Accept-Encoding`);
}

function compressAssets(directory, { maxAgeSeconds = 0 } = {}) {
  const root = path.resolve(directory);
  const cache = new Map();
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const type = ASSET_TYPES[path.extname(req.path).toLowerCase()];
    const encoding = type && encodingFor(req);
    if (!encoding) return next();
    let file;
    try { file = path.resolve(root, '.' + decodeURIComponent(req.path)); } catch { return next(); }
    if (!file.startsWith(root + path.sep)) return next();
    let stat;
    try { stat = fs.statSync(file); } catch { return next(); }
    if (!stat.isFile() || stat.size < MIN_BYTES) return next();
    const key = `${file}|${encoding}|${stat.mtimeMs}|${stat.size}`;
    let body = cache.get(key);
    if (!body) {
      body = compress(fs.readFileSync(file), encoding, 'max');
      for (const old of cache.keys()) if (old.startsWith(`${file}|${encoding}|`)) cache.delete(old);
      cache.set(key, body);
    }
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}-${encoding}"`;
    vary(res);
    res.set({ 'Content-Type': type, 'Content-Encoding': encoding, 'Cache-Control': `public, max-age=${maxAgeSeconds}`, 'Last-Modified': stat.mtime.toUTCString(), ETag: etag });
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.set('Content-Length', String(body.length));
    return req.method === 'HEAD' ? res.end() : res.end(body);
  };
}

function compressResponses() {
  return (req, res, next) => {
    const send = res.send.bind(res);
    res.send = body => {
      if (typeof body !== 'string' || Buffer.byteLength(body) < MIN_BYTES || req.method === 'HEAD' || res.get('Content-Encoding')) return send(body);
      const type = res.get('Content-Type') || 'text/html; charset=utf-8';
      const encoding = TEXT_TYPE.test(type) && encodingFor(req);
      vary(res);
      if (!encoding) return send(body);
      res.set({ 'Content-Type': type, 'Content-Encoding': encoding });
      return send(compress(Buffer.from(body), encoding));
    };
    next();
  };
}

module.exports = { compressAssets, compressResponses, encodingFor };
