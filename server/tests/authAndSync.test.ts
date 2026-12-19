import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { initDatabase, closeDatabase, getDb } from '../src/db';
import { createAppServer, type AppServer } from '../src/app';

describe('Bearer CSPRNG session auth & sync hardening (#10)', () => {
  let dbPath: string;
  let app: AppServer;
  let baseUrl: string;

  beforeEach(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-auth-'));
    dbPath = path.join(dir, 'test.db');
    initDatabase(dbPath);
    app = createAppServer();
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await app.close();
    closeDatabase();
    const dir = path.dirname(dbPath);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createSession(name: string): Promise<{ deviceToken: string; profile: any }> {
    const res = await fetch(`${baseUrl}/api/profile/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    expect(res.status).toBe(201);
    return res.json();
  }

  describe('Slice 1: POST /api/profile/session and strict Bearer auth', () => {
    it('POST /api/profile/session issues a CSPRNG deviceToken and persists profile in SQLite', async () => {
      const data = await createSession('Sofía');
      expect(typeof data.deviceToken).toBe('string');
      expect(data.deviceToken.length).toBeGreaterThanOrEqual(43);
      expect(data.deviceToken).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(data.profile.playerName).toBe('Sofía');
      expect(data.profile.coins).toBe(5);

      const getRes = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: `Bearer ${data.deviceToken}` }
      });
      expect(getRes.status).toBe(200);
      const profile = await getRes.json();
      expect(profile.playerName).toBe('Sofía');
      expect(profile.deviceToken).toBe(data.deviceToken);
    });

    it('accepts pre-existing legacy tokens stored in SQLite via Authorization: Bearer', async () => {
      getDb().prepare(`
        INSERT INTO players (
          device_token, player_name, coins, coins_earned_today, last_earn_date,
          unlocked_items, sync_code, created_at, updated_at
        ) VALUES ('dev_legacy_123', 'GauchoViejo', 33, 0, '2026-12-19', '["mate_calabaza"]', 'TRUCO-LEGACY', 1, 1)
      `).run();

      const res = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: 'Bearer dev_legacy_123' }
      });
      expect(res.status).toBe(200);
      const profile = await res.json();
      expect(profile.playerName).toBe('GauchoViejo');
      expect(profile.coins).toBe(33);
    });

    it('rejects tokens passed only via query string (?token=...) with 401', async () => {
      const { deviceToken } = await createSession('Test');

      const profRes = await fetch(`${baseUrl}/api/profile?token=${encodeURIComponent(deviceToken)}`);
      expect(profRes.status).toBe(401);

      const syncRes = await fetch(`${baseUrl}/api/profile/sync-status?token=${encodeURIComponent(deviceToken)}&code=TRUCO-AAAAAA`);
      expect(syncRes.status).toBe(401);
    });

    it('rejects unknown/unissued Bearer tokens with 401 without creating a player row', async () => {
      const res = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: 'Bearer invented_unissued_token_xyz' }
      });
      expect(res.status).toBe(401);

      const postRes = await fetch(`${baseUrl}/api/profile/update-name`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invented_unissued_token_xyz'
        },
        body: JSON.stringify({ name: 'Intruder' })
      });
      expect(postRes.status).toBe(401);

      const row = getDb().prepare('SELECT 1 FROM players WHERE device_token = ?').get('invented_unissued_token_xyz');
      expect(row).toBeUndefined();
    });

    it('allows Authorization header in CORS preflight', async () => {
      const res = await fetch(`${baseUrl}/api/profile`, { method: 'OPTIONS' });
      expect(res.status).toBe(204);
      const allowHeaders = res.headers.get('access-control-allow-headers') || '';
      expect(allowHeaders.toLowerCase()).toContain('authorization');
    });
  });

  describe('Slice 2: sync-status auth, atomic consumption, sync rate-limit, remove sync-device', () => {
    async function createToken(name: string): Promise<string> {
      return (await createSession(name)).deviceToken;
    }

    it('removes legacy /api/profile/sync-device (returns 404 with or without auth)', async () => {
      const unauthRes = await fetch(`${baseUrl}/api/profile/sync-device`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncCode: 'TRUCO-AAAAAA' })
      });
      expect(unauthRes.status).toBe(404);

      const token = await createToken('Legacy');
      const authRes = await fetch(`${baseUrl}/api/profile/sync-device`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ syncCode: 'TRUCO-AAAAAA' })
      });
      expect(authRes.status).toBe(404);

      const getRes = await fetch(`${baseUrl}/api/profile/sync-device`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      expect(getRes.status).toBe(404);
    });

    it('runs mirror and transfer atomically with single-use consumption and blocks third-party sync-status', async () => {
      const src = await createToken('Origen');
      const dst = await createToken('Destino');
      const spy = await createToken('Tercero');
      getDb().prepare('UPDATE players SET coins = 88, equipped_mate = ? WHERE device_token = ?').run('imperial', src);

      // Generate code on source
      const genRes = await fetch(`${baseUrl}/api/profile/generate-sync-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${src}` }
      });
      expect(genRes.status).toBe(200);
      const { code } = await genRes.json();

      // Target requests link
      const linkRes = await fetch(`${baseUrl}/api/profile/request-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dst}` },
        body: JSON.stringify({ code })
      });
      expect(linkRes.status).toBe(200);
      expect((await linkRes.json()).success).toBe(true);

      // Third-party valid token MUST be rejected with 403 and no targetName leak
      const spyRes = await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${spy}` }
      });
      expect(spyRes.status).toBe(403);
      const spyBody = await spyRes.json();
      expect(spyBody.targetName).toBeUndefined();
      expect(spyBody.status).toBeUndefined();

      // Source sees requested + targetName
      const srcStatusRes = await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${src}` }
      });
      expect(srcStatusRes.status).toBe(200);
      const srcStatus = await srcStatusRes.json();
      expect(srcStatus.status).toBe('requested');
      expect(srcStatus.targetName).toBe('Destino');

      // Source resolves mirror
      const resolveRes = await fetch(`${baseUrl}/api/profile/resolve-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${src}` },
        body: JSON.stringify({ code, action: 'mirror' })
      });
      expect(resolveRes.status).toBe(200);
      expect((await resolveRes.json()).success).toBe(true);

      // Second resolve attempt must fail (already resolved)
      const resolveAgain = await fetch(`${baseUrl}/api/profile/resolve-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${src}` },
        body: JSON.stringify({ code, action: 'transfer' })
      });
      expect((await resolveAgain.json()).success).toBe(false);

      // Target consumes approved_mirror atomically, adopts source token, and old target token is revoked
      const dstStatus = await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${dst}` }
      });
      const dstData = await dstStatus.json();
      expect(dstData.status).toBe('approved_mirror');
      expect(dstData.linkedDeviceToken).toBe(src);
      expect(dstData.profile.coins).toBe(88);
      expect(dstData.profile.equippedMate).toBe('imperial');

      // Old target token is permanently revoked (no duplicate profile)
      const oldDstProfile = await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: `Bearer ${dst}` }
      });
      expect(oldDstProfile.status).toBe(401);
      const oldDstSyncStatus = await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${dst}` }
      });
      expect(oldDstSyncStatus.status).toBe(401);

      // Re-reading consumed code from source returns expired with no profile or token
      const consumedAgain = await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: { Authorization: `Bearer ${src}` }
      });
      const consumedData = await consumedAgain.json();
      expect(consumedData.status).toBe('expired');
      expect(consumedData.profile).toBeUndefined();
      expect(consumedData.linkedDeviceToken).toBeUndefined();

      // Buying with linkedDeviceToken deducts from the shared source balance
      const sharedBuy = await fetch(`${baseUrl}/api/profile/buy-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dstData.linkedDeviceToken}` },
        body: JSON.stringify({ itemId: 'mate_algarrobo' })
      });
      expect(sharedBuy.status).toBe(200);
      expect((await sharedBuy.json()).success).toBe(true);
      const srcAfterSharedBuy = await (await fetch(`${baseUrl}/api/profile`, {
        headers: { Authorization: `Bearer ${src}` }
      })).json();
      expect(srcAfterSharedBuy.coins).toBe(76); // 88 - 12

      // Full transfer flow resets source and transfers profile atomically
      const txSrc = await createToken('OrigenTx');
      const txDst = await createToken('DestinoTx');
      getDb().prepare('UPDATE players SET coins = 64, equipped_mate = ? WHERE device_token = ?').run('algarrobo', txSrc);

      const txGen = await (await fetch(`${baseUrl}/api/profile/generate-sync-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${txSrc}` }
      })).json();
      await fetch(`${baseUrl}/api/profile/request-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${txDst}` },
        body: JSON.stringify({ code: txGen.code })
      });
      const txResolve = await (await fetch(`${baseUrl}/api/profile/resolve-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${txSrc}` },
        body: JSON.stringify({ code: txGen.code, action: 'transfer' })
      })).json();
      expect(txResolve.success).toBe(true);
      expect(txResolve.profile.coins).toBe(0);

      const txDstStatus = await (await fetch(`${baseUrl}/api/profile/sync-status?code=${encodeURIComponent(txGen.code)}`, {
        headers: { Authorization: `Bearer ${txDst}` }
      })).json();
      expect(txDstStatus.status).toBe('approved_transfer');
      expect(txDstStatus.profile.coins).toBe(64);
      expect(txDstStatus.profile.equippedMate).toBe('algarrobo');
    });

    it('enforces dedicated rate-limits per token and per IP on sync endpoints', async () => {
      const tokA = await createToken('UserA');
      const tokB = await createToken('UserB');

      // generate-sync-code allows 10 requests per 10 minutes per IP & per token
      for (let i = 0; i < 10; i++) {
        const res = await fetch(`${baseUrl}/api/profile/generate-sync-code`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokA}` }
        });
        expect(res.status).toBe(200);
      }

      const limitedSameToken = await fetch(`${baseUrl}/api/profile/generate-sync-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}` }
      });
      expect(limitedSameToken.status).toBe(429);

      // Different token from same IP is also blocked by per-IP sync rate limit
      const limitedSameIp = await fetch(`${baseUrl}/api/profile/generate-sync-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokB}` }
      });
      expect(limitedSameIp.status).toBe(429);

      // sync-status has its own limit (30 per minute per IP & per token)
      for (let i = 0; i < 30; i++) {
        const res = await fetch(`${baseUrl}/api/profile/sync-status?code=TRUCO-ZZZZZZ`, {
          headers: { Authorization: `Bearer ${tokA}` }
        });
        expect(res.status).toBe(200);
      }

      const limitedStatus = await fetch(`${baseUrl}/api/profile/sync-status?code=TRUCO-ZZZZZZ`, {
        headers: { Authorization: `Bearer ${tokA}` }
      });
      expect(limitedStatus.status).toBe(429);
    });
  });
});
