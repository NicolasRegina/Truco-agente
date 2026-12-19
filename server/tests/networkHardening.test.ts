import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createAppServer, createGracefulShutdown, type AppServer, type AppServerOptions } from '../src/app';

interface StartedApp {
  app: AppServer;
  baseUrl: string;
  wsUrl: string;
  port: number;
}

describe('Network hardening, WS limits/heartbeat, async static & gracefulShutdown (#12)', () => {
  const apps: AppServer[] = [];
  const sockets: WebSocket[] = [];

  async function startApp(options: AppServerOptions = {}): Promise<StartedApp> {
    const app = createAppServer(options);
    apps.push(app);
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const port = (app.server.address() as AddressInfo).port;
    return {
      app,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
      wsUrl: `ws://127.0.0.1:${port}`
    };
  }

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    }
    for (const app of apps.splice(0).reverse()) {
      await app.close();
    }
  });

  function rawRequest(port: number, reqPath: string, headers: Record<string, string> = {}, method = 'GET') {
    return new Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      });
      req.on('error', reject);
      req.end();
    });
  }

  function connectWs(wsUrl: string, origin?: string): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl, origin !== undefined ? { headers: { Origin: origin } } : undefined);
      sockets.push(ws);
      ws.once('open', () => resolve(ws));
      ws.once('error', (err) => reject(err));
    });
  }

  describe('Slice 1: ALLOWED_ORIGINS (CORS + WS Origin) and TRUST_PROXY', () => {
    it('enforces ALLOWED_ORIGINS on HTTP GET/POST/OPTIONS and never emits CORS *', async () => {
      const { baseUrl } = await startApp({
        allowedOrigins: ['https://app.truquero.com'],
        isProduction: true
      });

      // Disallowed Origin
      for (const method of ['GET', 'POST', 'OPTIONS'] as const) {
        const res = await fetch(`${baseUrl}/api/health`, {
          method,
          headers: { Origin: 'https://evil.example' }
        });
        expect(res.status, `${method} evil origin`).toBe(403);
        expect(res.headers.get('access-control-allow-origin')).toBeNull();
      }

      // Allowed Origin
      const okOpt = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://app.truquero.com' }
      });
      expect(okOpt.status).toBe(204);
      expect(okOpt.headers.get('access-control-allow-origin')).toBe('https://app.truquero.com');
      expect(okOpt.headers.get('access-control-allow-origin')).not.toBe('*');
      expect(okOpt.headers.get('vary')).toContain('Origin');
      expect((okOpt.headers.get('access-control-allow-headers') || '').toLowerCase()).toContain('authorization');

      const okGet = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://app.truquero.com' }
      });
      expect(okGet.status).toBe(200);
      expect(okGet.headers.get('access-control-allow-origin')).toBe('https://app.truquero.com');
    });

    it('allows missing Origin on non-preflight HTTP but rejects it on preflight and WebSocket upgrade in production', async () => {
      const { baseUrl, wsUrl } = await startApp({
        allowedOrigins: ['https://app.truquero.com'],
        isProduction: true
      });

      // Same-origin browser GETs omit Origin: non-preflight HTTP without Origin is allowed (Bearer protects /api/*)
      const apiNoOrigin = await fetch(`${baseUrl}/api/profile/session`, { method: 'POST' });
      expect(apiNoOrigin.status).toBe(201);
      expect(apiNoOrigin.headers.get('access-control-allow-origin')).toBeNull();
      const { deviceToken } = (await apiNoOrigin.json()) as { deviceToken: string };
      const profileNoOrigin = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: `Bearer ${deviceToken}` }
      });
      expect(profileNoOrigin.status).toBe(200);
      // Preflight without Origin rejected in prod
      const optNoOrigin = await fetch(`${baseUrl}/api/health`, { method: 'OPTIONS' });
      expect(optNoOrigin.status).toBe(403);

      // WS upgrade with disallowed Origin rejected
      await expect(connectWs(wsUrl, 'https://evil.example')).rejects.toThrow(/403/);
      // WS upgrade with missing Origin rejected in prod
      await expect(connectWs(wsUrl)).rejects.toThrow(/403/);
      // WS upgrade with allowed Origin succeeds
      const ws = await connectWs(wsUrl, 'https://app.truquero.com');
      expect(ws.readyState).toBe(WebSocket.OPEN);
    });

    it('uses localhost dev allowlist outside production while rejecting unknown origins', async () => {
      const { baseUrl, wsUrl } = await startApp({ isProduction: false });

      const ok = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'http://localhost:5173' }
      });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

      const evil = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://evil.example' }
      });
      expect(evil.status).toBe(403);

      const wsOk = await connectWs(wsUrl, 'http://localhost:3001');
      expect(wsOk.readyState).toBe(WebSocket.OPEN);
      await expect(connectWs(wsUrl, 'https://evil.example')).rejects.toThrow(/403/);
    });

    it('ignores spoofed X-Forwarded-For when TRUST_PROXY=0', async () => {
      const { port } = await startApp({ trustProxy: 0, isProduction: false });

      for (let i = 0; i < 60; i++) {
        const res = await rawRequest(port, '/api/health', {
          'X-Forwarded-For': `10.0.0.${i + 1}`
        });
        expect(res.statusCode).toBe(200);
      }
      const blocked = await rawRequest(port, '/api/health', {
        'X-Forwarded-For': '198.51.100.99'
      });
      expect(blocked.statusCode).toBe(429);
    });

    it('uses rightmost trusted hop from X-Forwarded-For when TRUST_PROXY=1', async () => {
      const { port } = await startApp({ trustProxy: 1, isProduction: false });

      for (let i = 0; i < 60; i++) {
        const res = await rawRequest(port, '/api/health', {
          'X-Forwarded-For': `1.2.3.${i}, 203.0.113.10`
        });
        expect(res.statusCode).toBe(200);
      }

      // Spoofing leftmost hop does not evade limit for 203.0.113.10
      const blocked = await rawRequest(port, '/api/health', {
        'X-Forwarded-For': '9.9.9.9, 203.0.113.10'
      });
      expect(blocked.statusCode).toBe(429);

      // Different rightmost hop gets its own bucket
      const otherClient = await rawRequest(port, '/api/health', {
        'X-Forwarded-For': '9.9.9.9, 203.0.113.20'
      });
      expect(otherClient.statusCode).toBe(200);
    });
  });

  describe('Slice 2: WS maxPayload, per-socket rate limits (1008), heartbeat & error handlers', () => {
    function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
      return new Promise((resolve) => {
        ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
      });
    }

    function waitForMessages(ws: WebSocket, count: number): Promise<any[]> {
      return new Promise((resolve) => {
        const received: any[] = [];
        const onMsg = (data: WebSocket.RawData) => {
          received.push(JSON.parse(data.toString()));
          if (received.length >= count) {
            ws.off('message', onMsg);
            resolve(received);
          }
        };
        ws.on('message', onMsg);
      });
    }

    it('rejects WebSocket frames larger than 8 KB with code 1009', async () => {
      const { wsUrl } = await startApp({ isProduction: false });
      const ws = await connectWs(wsUrl, 'http://localhost:5173');
      const closed = waitForClose(ws);
      ws.send('x'.repeat(10 * 1024));
      const { code } = await closed;
      expect(code).toBe(1009);
    });

    it('enforces general 20/5s rate limit and closes with 1008 on 3 consecutive violations', async () => {
      const { wsUrl } = await startApp({ isProduction: false });
      const ws = await connectWs(wsUrl, 'http://localhost:5173');
      const closed = waitForClose(ws);
      const errorsPromise = waitForMessages(ws, 3);

      // 20 allowed CANCEL_MATCH messages
      for (let i = 0; i < 20; i++) {
        ws.send(JSON.stringify({ type: 'CANCEL_MATCH' }));
      }
      // 3 consecutive violations (21, 22, 23)
      for (let i = 0; i < 3; i++) {
        ws.send(JSON.stringify({ type: 'CANCEL_MATCH' }));
      }

      const msgs = await errorsPromise;
      expect(msgs.every(m => m.type === 'ERROR')).toBe(true);
      const { code } = await closed;
      expect(code).toBe(1008);
    });

    it('enforces CHAT_MESSAGE 5/3s rate limit and closes with 1008 on 3 consecutive violations', async () => {
      const { wsUrl } = await startApp({ isProduction: false });
      const ws = await connectWs(wsUrl, 'http://localhost:5173');
      const roomCreated = waitForMessages(ws, 1);
      ws.send(JSON.stringify({ type: 'CREATE_ROOM', payload: { playerName: 'Ana', config: { maxScore: 15, withFlor: false } } }));
      await roomCreated;

      const closed = waitForClose(ws);
      const chatReceived = waitForMessages(ws, 8); // 5 CHAT_BROADCAST + 3 ERROR

      for (let i = 0; i < 8; i++) {
        ws.send(JSON.stringify({ type: 'CHAT_MESSAGE', payload: { text: `Hola ${i}` } }));
      }

      const msgs = await chatReceived;
      expect(msgs.filter(m => m.type === 'CHAT_BROADCAST')).toHaveLength(5);
      expect(msgs.filter(m => m.type === 'ERROR')).toHaveLength(3);
      const { code } = await closed;
      expect(code).toBe(1008);
    });

    it('enforces DRINK_MATE 1/3s rate limit and closes with 1008 on 3 consecutive violations', async () => {
      const { wsUrl } = await startApp({ isProduction: false });
      const ws = await connectWs(wsUrl, 'http://localhost:5173');
      const roomCreated = waitForMessages(ws, 1);
      ws.send(JSON.stringify({ type: 'CREATE_ROOM', payload: { playerName: 'Ana', config: { maxScore: 15, withFlor: false } } }));
      await roomCreated;

      const closed = waitForClose(ws);
      const errsPromise = waitForMessages(ws, 3);

      // 1st allowed + 3 consecutive violations
      for (let i = 0; i < 4; i++) {
        ws.send(JSON.stringify({ type: 'DRINK_MATE' }));
      }

      const errs = await errsPromise;
      expect(errs.every(m => m.type === 'ERROR')).toBe(true);
      const { code } = await closed;
      expect(code).toBe(1008);
    });

    it('keeps responsive clients alive and terminates unresponsive sockets on heartbeat', async () => {
      const { app, wsUrl } = await startApp({ isProduction: false, heartbeatIntervalMs: 40 });
      const liveWs = await connectWs(wsUrl, 'http://localhost:5173');
      const deadWs = await connectWs(wsUrl, 'http://localhost:5173');

      // Find the server-side socket for deadWs (2nd client) and stop it from marking alive via pong
      await new Promise(r => setTimeout(r, 10));
      const serverClients = Array.from(app.wss.clients);
      expect(serverClients).toHaveLength(2);
      const deadServerSocket = serverClients[1];
      deadServerSocket.removeAllListeners('pong');
      const deadClosed = waitForClose(deadWs);

      await new Promise(r => setTimeout(r, 160));
      expect(liveWs.readyState).toBe(WebSocket.OPEN);
      await deadClosed;
      expect(deadWs.readyState).toBe(WebSocket.CLOSED);
    });

    it('handles ws and wss error events without crashing', async () => {
      const { app, wsUrl } = await startApp({ isProduction: false });
      await connectWs(wsUrl, 'http://localhost:5173');
      await new Promise(r => setTimeout(r, 10));

      const serverSocket = Array.from(app.wss.clients)[0];
      expect(() => serverSocket.emit('error', new Error('simulated socket error'))).not.toThrow();
      expect(() => app.wss.emit('error', new Error('simulated wss error'))).not.toThrow();
    });
  });

  describe('Slice 3: async static server (path.sep + bounded cache) and gracefulShutdown', () => {
    it('blocks sibling-prefix directory traversal (dist-secret), serves gzip + Cache-Control, and falls back to index.html', async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-static-'));
      try {
        const distDir = path.join(root, 'dist');
        const secretDir = path.join(root, 'dist-secret');
        fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
        fs.mkdirSync(secretDir, { recursive: true });
        fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>Truquero</body></html>');
        const jsBody = 'console.log("asset-payload-'.repeat(20) + '");';
        fs.writeFileSync(path.join(distDir, 'assets', 'app.js'), jsBody);
        fs.writeFileSync(path.join(secretDir, 'secret.txt'), 'TOP_SECRET_DATA');

        const { port } = await startApp({ isProduction: false, staticDir: distDir });

        // Both raw and URL-encoded traversal to sibling prefix dir must be 403
        for (const attackPath of ['/../dist-secret/secret.txt', '/%2e%2e/dist-secret/secret.txt']) {
          const attack = await rawRequest(port, attackPath);
          expect(attack.statusCode, attackPath).toBe(403);
          expect(attack.body).not.toContain('TOP_SECRET_DATA');
        }

        // Gzip + immutable Cache-Control on assets
        const assetRes = await new Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
          const req = http.request(
            { host: '127.0.0.1', port, path: '/assets/app.js', method: 'GET', headers: { 'Accept-Encoding': 'gzip' } },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
              res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
            }
          );
          req.on('error', reject);
          req.end();
        });
        expect(assetRes.statusCode).toBe(200);
        expect(assetRes.headers['content-encoding']).toBe('gzip');
        expect(assetRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(zlib.gunzipSync(assetRes.body).toString('utf8')).toBe(jsBody);

        // Repeat HEAD request hits cache cleanly
        const headRes = await rawRequest(port, '/assets/app.js', { 'Accept-Encoding': 'gzip' }, 'HEAD');
        expect(headRes.statusCode).toBe(200);
        expect(headRes.headers['content-encoding']).toBe('gzip');
        expect(headRes.body).toBe('');

        // HTML no-cache + SPA fallback
        const rootRes = await rawRequest(port, '/');
        expect(rootRes.statusCode).toBe(200);
        expect(rootRes.headers['cache-control']).toBe('no-cache, no-store, must-revalidate');
        expect(rootRes.body).toContain('Truquero');

        const spaRes = await rawRequest(port, '/mesa/ABC123');
        expect(spaRes.statusCode).toBe(200);
        expect(spaRes.body).toContain('Truquero');
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it('gracefulShutdown closes WS with 1001, drains server before closing DB, and is idempotent', async () => {
      const { app, wsUrl } = await startApp({ isProduction: false });
      const ws = await connectWs(wsUrl, 'http://localhost:5173');
      await new Promise(r => setTimeout(r, 10));
      const serverWs = Array.from(app.wss.clients)[0];
      const events: string[] = [];

      serverWs.once('close', () => events.push('server_ws_closed'));
      const clientCloseCode = new Promise<number>((resolve) => {
        ws.once('close', (code) => resolve(code));
      });

      const exitDone = new Promise<void>((resolve) => {
        const shutdown = createGracefulShutdown(app, {
          closeDb: () => events.push('db_closed'),
          exit: (code) => {
            events.push(`exit_${code}`);
            resolve();
          },
          timeoutMs: 5000
        });
        shutdown('SIGTERM');
        shutdown('SIGINT'); // Idempotent second call must be ignored
      });

      const [code] = await Promise.all([clientCloseCode, exitDone]);
      expect(code).toBe(1001);
      expect(events).toEqual(['server_ws_closed', 'db_closed', 'exit_0']);
      // Already closed, remove from afterEach list
      apps.pop();
    });

    it('gracefulShutdown safety timeout closes DB and exits even if app.close hangs', async () => {
      const fakeApp = {
        close: () => new Promise<void>(() => {}) // Never resolves
      } as unknown as AppServer;
      const events: string[] = [];

      await new Promise<void>((resolve) => {
        const shutdown = createGracefulShutdown(fakeApp, {
          closeDb: () => events.push('db_closed'),
          exit: (code) => {
            events.push(`exit_${code}`);
            resolve();
          },
          timeoutMs: 30
        });
        shutdown('SIGTERM');
      });

      expect(events).toEqual(['db_closed', 'exit_0']);
    });
  });
});
