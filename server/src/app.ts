import http from 'http';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomManager } from './roomManager';
import { setupSocketHandler } from './socketHandler';
import { ProfileService } from './profileService';
import { createStaticFileHandler } from './staticServer';

// Resolve client dist path robustly across local run and build dirs
const clientDistCandidates = [
  path.resolve(process.cwd(), 'client/dist'),
  path.resolve(process.cwd(), '../client/dist'),
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(__dirname, '../client/dist')
];
export const clientDistPath = clientDistCandidates.find(p => fs.existsSync(p)) || clientDistCandidates[0];

const MAX_BODY_BYTES = 64 * 1024; // 64 KB max payload limit
const REMOVED_PROFILE_ENDPOINTS = new Set([
  '/api/profile/heal',
  '/api/profile/match-result',
  '/api/profile/record-event',
  '/api/profile/sync-device'
]);

function parseJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
      // Guard against giant payloads (DoS prevention)
      if (body.length > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Payload demasiado grande'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export interface AppServerOptions {
  allowedOrigins?: string[];
  isProduction?: boolean;
  trustProxy?: number;
  staticDir?: string;
  heartbeatIntervalMs?: number;
}

export interface AppServer {
  server: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  close: () => Promise<void>;
}

const DEFAULT_DEV_ORIGINS = ['http://localhost:5173', 'http://localhost:3001'];

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

function resolveAllowedOrigins(options: AppServerOptions, isProduction: boolean): Set<string> {
  if (options.allowedOrigins) {
    return new Set(options.allowedOrigins.map(normalizeOrigin).filter(Boolean));
  }
  const envOrigins = process.env.ALLOWED_ORIGINS;
  if (envOrigins && envOrigins.trim()) {
    return new Set(envOrigins.split(',').map(normalizeOrigin).filter(Boolean));
  }
  return isProduction ? new Set() : new Set(DEFAULT_DEV_ORIGINS);
}

function getRequestOrigin(req: http.IncomingMessage): string | null {
  const rawOrigin = req.headers.origin;
  return typeof rawOrigin === 'string' && rawOrigin.trim() ? normalizeOrigin(rawOrigin) : null;
}

function sendJson(res: http.ServerResponse, statusCode: number, body: Record<string, unknown>) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function resolveTrustProxyHops(options: AppServerOptions): number {
  if (typeof options.trustProxy === 'number' && Number.isFinite(options.trustProxy)) {
    return Math.max(0, Math.floor(options.trustProxy));
  }
  const parsed = Number.parseInt(process.env.TRUST_PROXY || '0', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function resolveClientIp(req: http.IncomingMessage, trustProxy: number): string {
  const remoteAddress = req.socket.remoteAddress || 'unknown';
  if (trustProxy <= 0) {
    return remoteAddress;
  }
  const rawXff = req.headers['x-forwarded-for'];
  const xffStr = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
  if (!xffStr) {
    return remoteAddress;
  }
  const hops = xffStr.split(',').map(h => h.trim()).filter(Boolean);
  if (hops.length === 0) {
    return remoteAddress;
  }
  return hops[Math.max(0, hops.length - trustProxy)];
}

function extractBearerToken(req: http.IncomingMessage): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export function createAppServer(options: AppServerOptions = {}): AppServer {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';
  const allowedOrigins = resolveAllowedOrigins(options, isProduction);
  const trustProxy = resolveTrustProxyHops(options);
  const serveStaticFile = createStaticFileHandler(options.staticDir ?? clientDistPath);
  const rateLimitMap = new Map<string, RateLimitEntry>();
  const syncRateLimitMap = new Map<string, RateLimitEntry>();

  function checkWindowLimit(
    map: Map<string, RateLimitEntry>,
    key: string,
    maxRequests: number,
    windowMs: number
  ): boolean {
    const now = Date.now();
    const entry = map.get(key);
    if (!entry || now > entry.resetAt) {
      map.set(key, { count: 1, resetAt: now + windowMs });
      return false;
    }
    if (entry.count >= maxRequests) {
      return true;
    }
    entry.count++;
    return false;
  }

  function isRateLimited(ip: string, maxRequests = 60, windowMs = 60000): boolean {
    return checkWindowLimit(rateLimitMap, ip, maxRequests, windowMs);
  }

  function isSyncRateLimited(
    bucket: string,
    ip: string,
    token: string,
    maxRequests: number,
    windowMs: number
  ): boolean {
    const ipLimited = checkWindowLimit(syncRateLimitMap, `${bucket}:ip:${ip}`, maxRequests, windowMs);
    const tokenLimited = checkWindowLimit(syncRateLimitMap, `${bucket}:tok:${token}`, maxRequests, windowMs);
    return ipLimited || tokenLimited;
  }

  function enforceSyncRateLimit(
    res: http.ServerResponse,
    bucket: string,
    ip: string,
    token: string,
    maxRequests: number,
    windowMs: number
  ): boolean {
    if (isSyncRateLimited(bucket, ip, token, maxRequests, windowMs)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Demasiadas solicitudes de sincronización. Intentá más tarde.' }));
      return true;
    }
    return false;
  }

  // Cleanup expired rate limit entries every 5 minutes
  const rateLimitCleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const map of [rateLimitMap, syncRateLimitMap]) {
      for (const [key, entry] of map.entries()) {
        if (now > entry.resetAt) {
          map.delete(key);
        }
      }
    }
  }, 5 * 60 * 1000);
  rateLimitCleanupInterval.unref();

  const roomManager = new RoomManager();
  let wss: WebSocketServer;

  const server = http.createServer(async (req, res) => {
    // Hardening Security Headers
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // Strict CORS allowlist (never emit Access-Control-Allow-Origin: *)
    const origin = getRequestOrigin(req);

    if (origin) {
      if (!allowedOrigins.has(origin)) {
        sendJson(res, 403, { error: 'Origen no permitido' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    } else if (req.method === 'OPTIONS') {
      if (isProduction) {
        sendJson(res, 403, { error: 'Origen requerido' });
        return;
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    // Non-preflight HTTP requests without Origin are allowed: browsers omit Origin on
    // same-origin GETs (bundled client served by this server), and /api/* is protected
    // by Bearer auth. Missing Origin is only rejected on the WS upgrade in production.

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Rate Limiting check on all API routes (TRUST_PROXY opt-in)
    const clientIp = resolveClientIp(req, trustProxy);
    if (pathname.startsWith('/api/') && isRateLimited(clientIp)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Demasiadas solicitudes. Por favor intentá más tarde.' }));
      return;
    }

    // Health check with operational telemetry
    if (pathname === '/health' || pathname === '/api/health') {
      const memory = process.memoryUsage();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        version: '1.0.0',
        time: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        roomsActive: roomManager.getActiveRoomCount(),
        connectedSockets: wss ? wss.clients.size : 0,
        memory: {
          rssMB: Math.round(memory.rss / 1024 / 1024),
          heapUsedMB: Math.round(memory.heapUsed / 1024 / 1024),
          heapTotalMB: Math.round(memory.heapTotal / 1024 / 1024)
        }
      }));
      return;
    }

    // --- Profile & Economy Endpoints ---
    try {
      if (REMOVED_PROFILE_ENDPOINTS.has(pathname)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint eliminado' }));
        return;
      }

      if (pathname === '/api/profile/session' && req.method === 'POST') {
        const body = await parseJsonBody(req);
        const name = typeof body?.name === 'string' ? body.name : undefined;
        const session = ProfileService.createSession(name);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(session));
        return;
      }

      if (pathname === '/api/profile' || pathname.startsWith('/api/profile/')) {
        const token = extractBearerToken(req);
        if (!token || !ProfileService.hasPlayer(token)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Autenticación requerida o token inválido' }));
          return;
        }

        if (pathname === '/api/profile' && req.method === 'GET') {
          const name = parsedUrl.searchParams.get('name') || undefined;
          const profile = ProfileService.getProfile(token, name);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(profile));
          return;
        }

        if (pathname === '/api/profile/daily-bonus' && req.method === 'POST') {
          const result = ProfileService.claimDailyLoginBonus(token);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/update-name' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { name } = body;

          const result = ProfileService.updatePlayerName(token, name);
          res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/claim-mission' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { missionId } = body;

          if (!missionId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing parameters' }));
            return;
          }

          const result = ProfileService.claimMission(token, missionId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/buy-item' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { itemId } = body;

          if (!itemId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing parameters' }));
            return;
          }

          const result = ProfileService.buyItem(token, itemId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/equip-item' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { itemId } = body;

          if (!itemId) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing parameters' }));
            return;
          }

          const result = ProfileService.equipItem(token, itemId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/generate-sync-code' && req.method === 'POST') {
          if (enforceSyncRateLimit(res, 'generate', clientIp, token, 10, 10 * 60 * 1000)) return;
          const result = ProfileService.generateEphemeralSyncCode(token);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/request-link' && req.method === 'POST') {
          if (enforceSyncRateLimit(res, 'request-link', clientIp, token, 10, 10 * 60 * 1000)) return;
          const body = await parseJsonBody(req);
          const { code } = body;

          if (!code) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing parameters' }));
            return;
          }

          const result = ProfileService.requestDeviceLink(token, code);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/sync-status' && req.method === 'GET') {
          if (enforceSyncRateLimit(res, 'sync-status', clientIp, token, 30, 60 * 1000)) return;
          const code = parsedUrl.searchParams.get('code') || '';

          if (!code) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing code' }));
            return;
          }

          const result = ProfileService.checkSyncStatus(token, code);
          if (!result.authorized) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: result.error }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }

        if (pathname === '/api/profile/resolve-sync' && req.method === 'POST') {
          if (enforceSyncRateLimit(res, 'resolve-sync', clientIp, token, 15, 10 * 60 * 1000)) return;
          const body = await parseJsonBody(req);
          const { code, action } = body;

          if (!code || !action) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Missing parameters' }));
            return;
          }

          const result = ProfileService.resolveSyncRequest(token, code, action);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          return;
        }
      }
    } catch (err: any) {
      console.error('API Error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message || 'Internal Server Error' }));
      return;
    }

    if (pathname.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'API endpoint no encontrado' }));
      return;
    }

    // Serve static assets and SPA fallback for all frontend GET/HEAD requests
    if (req.method === 'GET' || req.method === 'HEAD') {
      const rawPathname = (req.url || '/').split('?')[0];
      await serveStaticFile(req, res, rawPathname);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 - No encontrado');
  });

  wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30000;
  const aliveSockets = new WeakMap<WebSocket, boolean>();

  wss.on('error', (err) => {
    console.error('[WebSocketServer] Error:', err.message);
  });

  server.on('upgrade', (req, socket, head) => {
    const origin = getRequestOrigin(req);
    const originAllowed = origin ? allowedOrigins.has(origin) : !isProduction;

    if (!originAllowed) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });
    setupSocketHandler(ws, roomManager);
  });

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        client.terminate();
        continue;
      }
      aliveSockets.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatInterval.unref();

  const close = async () => {
    clearInterval(rateLimitCleanupInterval);
    clearInterval(heartbeatInterval);
    roomManager.destroy();

    const closePromises: Promise<void>[] = [];
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        closePromises.push(
          new Promise<void>((resolve) => {
            client.once('close', () => resolve());
            client.close(1001, 'Servidor reiniciándose');
          })
        );
      }
    }

    await Promise.all(closePromises);

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });

    if (server.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
    }
  };

  return { server, wss, roomManager, close };
}

export interface GracefulShutdownOptions {
  closeDb: () => void;
  exit: (code: number) => void;
  timeoutMs?: number;
}

export function createGracefulShutdown(
  app: AppServer,
  { closeDb, exit, timeoutMs = 5000 }: GracefulShutdownOptions
): (signal: string) => void {
  let isShuttingDown = false;
  let dbClosed = false;
  let exited = false;

  const finalize = () => {
    if (!dbClosed) {
      dbClosed = true;
      closeDb();
    }
    if (!exited) {
      exited = true;
      exit(0);
    }
  };

  return (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[Server] Señal ${signal} recibida. Iniciando cierre ordenado (Graceful Shutdown)...`);

    const fallbackTimer = setTimeout(() => {
      finalize();
    }, timeoutMs);
    fallbackTimer.unref();

    app.close()
      .catch((err) => {
        console.error('[Server] Error durante el cierre:', err);
      })
      .finally(() => {
        clearTimeout(fallbackTimer);
        console.log('[Server] Cierre ordenado finalizado.');
        finalize();
      });
  };
}
