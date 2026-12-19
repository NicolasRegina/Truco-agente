import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzipAsync = promisify(zlib.gzip);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

const NON_GZIP_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp3', '.ogg']);
const DEFAULT_MAX_CACHE_ENTRIES = 100;
const DEFAULT_MAX_CACHE_BYTES = 10 * 1024 * 1024;
const MAX_SINGLE_FILE_CACHE_BYTES = 2 * 1024 * 1024;

interface CachedAsset {
  raw: Buffer;
  gzipped?: Buffer;
  mtimeMs: number;
  byteSize: number;
}

export interface StaticServerOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
}

export function createStaticFileHandler(staticDir: string, options: StaticServerOptions = {}) {
  const rootDir = path.resolve(staticDir);
  const rootPrefix = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_CACHE_BYTES;

  const cache = new Map<string, CachedAsset>();
  let totalCachedBytes = 0;

  function evictIfNeeded() {
    while (cache.size > maxEntries || totalCachedBytes > maxTotalBytes) {
      const oldestKey = cache.keys().next().value;
      if (!oldestKey) break;
      const entry = cache.get(oldestKey);
      cache.delete(oldestKey);
      if (entry) {
        totalCachedBytes -= entry.byteSize;
      }
    }
  }

  function touchEntry(key: string, entry: CachedAsset) {
    cache.delete(key);
    cache.set(key, entry);
  }

  async function statSafe(target: string) {
    try {
      return await fs.stat(target);
    } catch {
      return null;
    }
  }

  return async function serveStaticFile(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    rawPathname: string
  ): Promise<void> {
    const rootStat = await statSafe(rootDir);
    if (!rootStat || !rootStat.isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 - Frontend dist no encontrado. Ejecutá npm run build antes de iniciar el servidor.');
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('400 - Ruta inválida');
      return;
    }

    const relativePath = decodedPath.replace(/^[/\\]+/, '') || 'index.html';
    let filePath = path.resolve(rootDir, relativePath);

    // Strict directory-boundary check using path.sep to block sibling prefixes (e.g. dist-secret)
    if (filePath !== rootDir && !filePath.startsWith(rootPrefix)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 - Prohibido');
      return;
    }

    let targetStat = await statSafe(filePath);
    if (!targetStat || targetStat.isDirectory()) {
      filePath = path.resolve(rootDir, 'index.html');
      targetStat = await statSafe(filePath);
      if (!targetStat || targetStat.isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 - No encontrado');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isHtml = ext === '.html';
    const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);

    const cacheControl = isAsset
      ? 'public, max-age=31536000, immutable'
      : isHtml || ext === '.txt' || ext === '.xml'
      ? 'no-cache, no-store, must-revalidate'
      : 'public, max-age=86400';

    const acceptEncoding = (req.headers['accept-encoding'] as string) || '';
    const canGzip = !NON_GZIP_EXTS.has(ext) && acceptEncoding.includes('gzip');

    try {
      let cached = cache.get(filePath);
      if (cached && cached.mtimeMs === targetStat.mtimeMs) {
        touchEntry(filePath, cached);
      } else {
        if (cached) {
          cache.delete(filePath);
          totalCachedBytes -= cached.byteSize;
        }
        const raw = await fs.readFile(filePath);
        cached = { raw, mtimeMs: targetStat.mtimeMs, byteSize: raw.length };
        if (raw.length <= MAX_SINGLE_FILE_CACHE_BYTES) {
          cache.set(filePath, cached);
          totalCachedBytes += cached.byteSize;
          evictIfNeeded();
        }
      }

      let payload = cached.raw;
      if (canGzip) {
        if (!cached.gzipped) {
          const gzipped = await gzipAsync(cached.raw);
          if (
            cache.get(filePath) === cached &&
            !cached.gzipped &&
            cached.byteSize + gzipped.length <= MAX_SINGLE_FILE_CACHE_BYTES * 2
          ) {
            cached.gzipped = gzipped;
            cached.byteSize += gzipped.length;
            totalCachedBytes += gzipped.length;
            evictIfNeeded();
          }
          payload = gzipped;
        } else {
          payload = cached.gzipped;
        }
        res.setHeader('Content-Encoding', 'gzip');
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', cacheControl);
      res.setHeader('Content-Length', payload.length);
      res.writeHead(200);
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(payload);
      }
    } catch (err: any) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Error interno del servidor: ' + err.message);
    }
  };
}
