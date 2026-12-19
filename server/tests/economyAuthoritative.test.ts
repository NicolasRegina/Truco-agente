import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { initDatabase, closeDatabase, getDb } from '../src/db';
import { createAppServer, type AppServer } from '../src/app';
import { ProfileService, getTodayDateString } from '../src/profileService';
import { MISSIONS_POOL } from '../src/missionsPool';
import { setupSocketHandler } from '../src/socketHandler';

class MockWebSocket extends EventEmitter {
  public readyState = 1;
  public sent: any[] = [];
  public closedWith: { code?: number; reason?: string } | null = null;
  public currentRoomId?: string;
  public currentRole?: string;

  public send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  public close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    this.readyState = 3;
  }

  public emitClientMessage(msg: any) {
    this.emit('message', JSON.stringify(msg));
  }

  public lastOf(type: string) {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].type === type) return this.sent[i];
    }
    return undefined;
  }

  public allOf(type: string) {
    return this.sent.filter(m => m.type === type);
  }
}

function asWs(mock: MockWebSocket): WebSocket {
  return mock as unknown as WebSocket;
}

function seedMission(deviceToken: string, missionId: string) {
  const def = MISSIONS_POOL.find(m => m.id === missionId)!;
  const today = getTodayDateString();
  getDb().prepare(`
    INSERT INTO player_missions (device_token, date, mission_id, progress, target, completed, claimed)
    VALUES (?, ?, ?, 0, ?, 0, 0)
    ON CONFLICT(device_token, date, mission_id) DO UPDATE SET progress = 0, completed = 0, claimed = 0
  `).run(deviceToken, today, def.id, def.target);
}

function getMissionRow(deviceToken: string, missionId: string): any {
  return getDb()
    .prepare('SELECT progress, completed, claimed FROM player_missions WHERE device_token = ? AND date = ? AND mission_id = ?')
    .get(deviceToken, getTodayDateString(), missionId);
}

describe('Server-authoritative economy (#11)', () => {
  let dbPath: string;
  let app: AppServer;
  let baseUrl: string;

  beforeEach(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-econ-'));
    dbPath = path.join(dir, 'test.db');
    initDatabase(dbPath);
    app = createAppServer();
    await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const addr = app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    vi.useRealTimers();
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

  describe('Slice 1: removed client economy endpoints & authoritative daily-bonus', () => {
    it('removes /api/profile/heal, /api/profile/match-result, and /api/profile/record-event (404 with or without auth)', async () => {
      const { deviceToken } = await createSession('Cliente');
      const removedPaths = [
        '/api/profile/heal',
        '/api/profile/match-result',
        '/api/profile/record-event'
      ];

      for (const p of removedPaths) {
        const unauth = await fetch(`${baseUrl}${p}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        expect(unauth.status, `unauth ${p}`).toBe(404);

        const authed = await fetch(`${baseUrl}${p}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${deviceToken}`
          },
          body: JSON.stringify({})
        });
        expect(authed.status, `authed ${p}`).toBe(404);
      }
    });

    it('rejects POST /api/profile/daily-bonus without valid Bearer token', async () => {
      const res = await fetch(`${baseUrl}/api/profile/daily-bonus`, { method: 'POST' });
      expect(res.status).toBe(401);
    });

    it('awards daily login bonus idempotently, increases streak, pays +3 at streak >= 5, and resets after skipping days', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-10T15:00:00Z'));

      const { deviceToken } = await createSession('Rachero');
      const callBonus = async () => {
        const res = await fetch(`${baseUrl}/api/profile/daily-bonus`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${deviceToken}` }
        });
        expect(res.status).toBe(200);
        return res.json();
      };

      // Day 1: 5 + 2 = 7, streak 1
      const d1 = await callBonus();
      expect(d1.awarded).toBe(true);
      expect(d1.coins).toBe(2);
      expect(d1.streak).toBe(1);
      expect(d1.profile.coins).toBe(7);

      // Repeat same day: idempotent
      const d1Again = await callBonus();
      expect(d1Again.awarded).toBe(false);
      expect(d1Again.coins).toBe(0);
      expect(d1Again.streak).toBe(1);
      expect(d1Again.profile.coins).toBe(7);

      // Days 2, 3, 4: +2 each
      for (const [day, expectedStreak, expectedBalance] of [
        ['2026-12-11T15:00:00Z', 2, 9],
        ['2026-12-12T15:00:00Z', 3, 11],
        ['2026-12-13T15:00:00Z', 4, 13]
      ] as const) {
        vi.setSystemTime(new Date(day));
        const res = await callBonus();
        expect(res.awarded).toBe(true);
        expect(res.coins).toBe(2);
        expect(res.streak).toBe(expectedStreak);
        expect(res.profile.coins).toBe(expectedBalance);
      }

      // Day 5: streak 5 -> +3 coins (13 + 3 = 16)
      vi.setSystemTime(new Date('2026-12-14T15:00:00Z'));
      const d5 = await callBonus();
      expect(d5.awarded).toBe(true);
      expect(d5.coins).toBe(3);
      expect(d5.streak).toBe(5);
      expect(d5.profile.coins).toBe(16);

      // Skip 2 days (Dec 16): resets streak to 1, +2 coins (16 + 2 = 18)
      vi.setSystemTime(new Date('2026-12-16T15:00:00Z'));
      const d7 = await callBonus();
      expect(d7.awarded).toBe(true);
      expect(d7.coins).toBe(2);
      expect(d7.streak).toBe(1);
      expect(d7.profile.coins).toBe(18);
    });
  });

  describe('Slice 2: authoritative Partida pública economy, WS deviceToken, and DRINK_MATE', () => {
    function startPublicMatch(
      tok1: string | undefined,
      tok2: string | undefined,
      config = { maxScore: 15 as 15 | 30, withFlor: false }
    ) {
      const p1 = new MockWebSocket();
      const p2 = new MockWebSocket();
      setupSocketHandler(asWs(p1), app.roomManager);
      setupSocketHandler(asWs(p2), app.roomManager);

      p1.emitClientMessage({
        type: 'FIND_MATCH',
        payload: { playerName: 'Ana', config, deviceToken: tok1 }
      });
      p2.emitClientMessage({
        type: 'FIND_MATCH',
        payload: { playerName: 'Luis', config, deviceToken: tok2 }
      });

      const found = p1.lastOf('MATCH_FOUND');
      expect(found).toBeDefined();
      const room = app.roomManager.getRoom(found.payload.roomId)!;
      return { room, p1, p2 };
    }

    it('removes bot references from MISSIONS_POOL descriptions', () => {
      for (const m of MISSIONS_POOL) {
        expect(m.description, `mission ${m.id}`).not.toMatch(/\bbot\b/i);
      }
    });

    it('awards coins (respecting daily cap 20), match-end missions, and emits MATCH_REWARD / PROFILE_UPDATED in Partida pública', () => {
      const s1 = ProfileService.createSession('Ana');
      const s2 = ProfileService.createSession('Luis');
      // p1 has 19 coins earned today -> winning raw 2 must cap to 1
      getDb().prepare('UPDATE players SET coins_earned_today = 19 WHERE device_token = ?').run(s1.deviceToken);
      seedMission(s1.deviceToken, 'encuentro_pulperia');
      seedMission(s1.deviceToken, 'duelo_gaucho');
      seedMission(s1.deviceToken, 'mesa_a_medida');
      seedMission(s2.deviceToken, 'encuentro_pulperia');

      const { room, p1, p2 } = startPublicMatch(s1.deviceToken, s2.deviceToken, { maxScore: 15, withFlor: false });

      // Score >= 5 total so forfeit counts as eligible match completion
      room.gameState!.score = { p1: 6, p2: 3 };
      p2.emitClientMessage({ type: 'LEAVE_ROOM' });

      const r1 = p1.lastOf('MATCH_REWARD');
      expect(r1).toBeDefined();
      expect(r1.payload.coinsEarned).toBe(1);
      expect(r1.payload.capped).toBe(true);
      expect(r1.payload.profile.coins).toBe(6); // 5 + 1 capped

      expect(getMissionRow(s1.deviceToken, 'encuentro_pulperia').progress).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'duelo_gaucho').completed).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'mesa_a_medida').completed).toBe(1);
      expect(p1.allOf('PROFILE_UPDATED').length).toBeGreaterThanOrEqual(1);
      // p2 left voluntarily, so p2 socket is detached; verify DB credited p2 too
      expect(ProfileService.getProfile(s2.deviceToken).coins).toBe(6); // 5 + 1 loser reward
      expect(getMissionRow(s2.deviceToken, 'encuentro_pulperia').progress).toBe(1);
    });

    it('tracks gameplay events (retruco, falta envido, win envido, high envido, win covered) and social events (CHAT_MESSAGE, DRINK_MATE) with cooldown', () => {
      const s1 = ProfileService.createSession('Ana');
      const s2 = ProfileService.createSession('Luis');
      for (const mId of ['retruco_al_pecho', 'coraje_criollo', 'tanto_bravo', 'envido_primero', 'arte_del_engano', 'picardia_criolla', 'cebate_otro']) {
        seedMission(s1.deviceToken, mId);
        seedMission(s2.deviceToken, mId);
      }

      const { room, p1, p2 } = startPublicMatch(s1.deviceToken, s2.deviceToken, { maxScore: 30, withFlor: false });

      // Put match in Buenas with p2 leading (18 vs 10) so p1 winning Falta Envido (12 pts -> 22) keeps the match alive
      room.gameState!.score = { p1: 10, p2: 18 };
      // Ensure deterministic hands: p1 has 33 envido (7 espada, 6 espada, 4 basto)
      room.gameState!.hands.p1 = [
        { id: '7_espada', suit: 'espada', value: 7, rank: 12, envidoValue: 7 },
        { id: '6_espada', suit: 'espada', value: 6, rank: 3, envidoValue: 6 },
        { id: '4_basto', suit: 'basto', value: 4, rank: 1, envidoValue: 4 }
      ];
      room.gameState!.hands.p2 = [
        { id: '5_oro', suit: 'oro', value: 5, rank: 2, envidoValue: 5 },
        { id: '4_copa', suit: 'copa', value: 4, rank: 1, envidoValue: 4 },
        { id: '1_espada', suit: 'espada', value: 1, rank: 14, envidoValue: 1 }
      ];

      // Social events: CHAT_MESSAGE and DRINK_MATE (buffered until eligible match end)
      p1.emitClientMessage({ type: 'CHAT_MESSAGE', payload: { text: '¡Buen partido!' } });
      p1.emitClientMessage({ type: 'DRINK_MATE' });
      // Rapid duplicate DRINK_MATE within 3s must be silently ignored (no blocking ERROR alert, no extra event)
      p1.emitClientMessage({ type: 'DRINK_MATE' });
      expect(p1.lastOf('ERROR')).toBeUndefined();

      // Not written to SQLite yet (prevents 0-0 quit mission farming)
      expect(getMissionRow(s1.deviceToken, 'picardia_criolla').progress).toBe(0);
      expect(getMissionRow(s1.deviceToken, 'cebate_otro').progress).toBe(0);

      // Falta Envido accepted by p2, won by p1 (33 vs 20)
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'CALL_FALTA_ENVIDO', player: 'p1' } } });
      p2.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'QUIERO', player: 'p2' } } });

      // Truco -> Retruco -> Quiero
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'CALL_TRUCO', player: 'p1' } } });
      p2.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'CALL_RETRUCO', player: 'p2' } } });
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'QUIERO', player: 'p1' } } });

      // Baza 1 (turn is p1)
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p1', card: room.gameState!.hands.p1[0] } } }); // 7_espada
      p2.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p2', card: room.gameState!.hands.p2[0] } } }); // 5_oro
      // Baza 2 (leader p1)
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p1', card: room.gameState!.hands.p1[1], isCovered: true } } }); // 4_basto tapada
      p2.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p2', card: room.gameState!.hands.p2[1] } } }); // 1_espada
      // Baza 3 (leader p2 -> p2 plays 4_copa, p1 plays 6_espada)
      p2.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p2', card: room.gameState!.hands.p2[0] } } }); // 4_copa
      p1.emitClientMessage({ type: 'GAME_ACTION', payload: { action: { type: 'PLAY_CARD', player: 'p1', card: room.gameState!.hands.p1[0] } } }); // 6_espada

      // Conclude eligible match (score >= 5) -> commits all buffered gameplay & social events
      p2.emitClientMessage({ type: 'LEAVE_ROOM' });

      expect(getMissionRow(s1.deviceToken, 'picardia_criolla').progress).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'cebate_otro').progress).toBe(1);
      expect(getMissionRow(s2.deviceToken, 'coraje_criollo').completed).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'tanto_bravo').completed).toBe(1);
      expect(getMissionRow(s2.deviceToken, 'retruco_al_pecho').completed).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'envido_primero').completed).toBe(1);
      expect(getMissionRow(s1.deviceToken, 'arte_del_engano').completed).toBe(1);
    });

    it('awards zero coins and zero mission progress in Sala privada', () => {
      const s1 = ProfileService.createSession('Ana');
      const s2 = ProfileService.createSession('Luis');
      seedMission(s1.deviceToken, 'cebate_otro');
      seedMission(s1.deviceToken, 'picardia_criolla');
      seedMission(s1.deviceToken, 'encuentro_pulperia');

      const p1 = new MockWebSocket();
      const p2 = new MockWebSocket();
      setupSocketHandler(asWs(p1), app.roomManager);
      setupSocketHandler(asWs(p2), app.roomManager);

      p1.emitClientMessage({
        type: 'CREATE_ROOM',
        payload: { playerName: 'Ana', config: { maxScore: 15, withFlor: false }, deviceToken: s1.deviceToken }
      });
      const roomId = p1.lastOf('ROOM_CREATED').payload.roomId;
      p2.emitClientMessage({
        type: 'JOIN_ROOM',
        payload: { roomId, playerName: 'Luis', deviceToken: s2.deviceToken }
      });

      const room = app.roomManager.getRoom(roomId)!;
      p1.emitClientMessage({ type: 'DRINK_MATE' });
      p1.emitClientMessage({ type: 'CHAT_MESSAGE', payload: { text: 'Hola amigo' } });
      room.gameState!.score = { p1: 10, p2: 8 };
      p2.emitClientMessage({ type: 'LEAVE_ROOM' });

      const reward = p1.lastOf('MATCH_REWARD');
      expect(reward.payload.coinsEarned).toBe(0);
      expect(reward.payload.reason).toBe('private_room');
      expect(ProfileService.getProfile(s1.deviceToken).coins).toBe(5);
      expect(getMissionRow(s1.deviceToken, 'cebate_otro').progress).toBe(0);
      expect(getMissionRow(s1.deviceToken, 'picardia_criolla').progress).toBe(0);
      expect(getMissionRow(s1.deviceToken, 'encuentro_pulperia').progress).toBe(0);
    });

    it('awards zero coins and zero mission progress (including mid-match social events) on early forfeit (< 5 points) and tolerates missing/invalid deviceToken', () => {
      const s1 = ProfileService.createSession('Ana');
      seedMission(s1.deviceToken, 'encuentro_pulperia');
      seedMission(s1.deviceToken, 'cebate_otro');
      seedMission(s1.deviceToken, 'picardia_criolla');

      // Early forfeit with invalid token for p2
      const { room, p1, p2 } = startPublicMatch(s1.deviceToken, 'nonexistent_token_xyz', { maxScore: 15, withFlor: false });
      p1.emitClientMessage({ type: 'DRINK_MATE' });
      p1.emitClientMessage({ type: 'CHAT_MESSAGE', payload: { text: 'Hola!' } });
      room.gameState!.score = { p1: 2, p2: 1 }; // total = 3 < 5
      p2.emitClientMessage({ type: 'LEAVE_ROOM' });

      const reward = p1.lastOf('MATCH_REWARD');
      expect(reward.payload.coinsEarned).toBe(0);
      expect(reward.payload.reason).toBe('early_forfeit');
      expect(ProfileService.getProfile(s1.deviceToken).coins).toBe(5);
      expect(getMissionRow(s1.deviceToken, 'encuentro_pulperia').progress).toBe(0);
      expect(getMissionRow(s1.deviceToken, 'cebate_otro').progress).toBe(0);
      expect(getMissionRow(s1.deviceToken, 'picardia_criolla').progress).toBe(0);
      expect(ProfileService.hasPlayer('nonexistent_token_xyz')).toBe(false);
    });
  });
});
