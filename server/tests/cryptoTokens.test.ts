import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocket } from 'ws';
import {
  generateRoomId,
  generateReconnectToken,
  generateDeviceToken,
  generateProfileSyncCode,
  generateEphemeralSyncCode
} from '../src/cryptoTokens';
import { initDatabase, closeDatabase } from '../src/db';
import { ProfileService } from '../src/profileService';
import { RoomManager } from '../src/roomManager';

const CODE_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const SYNC_CODE_REGEX = /^TRUCO-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

function createMockSocket(): WebSocket {
  return {
    readyState: 1,
    send: () => {},
    close: () => {}
  } as unknown as WebSocket;
}

describe('CSPRNG token and code generators', () => {
  let dbPath: string;
  let roomManager: RoomManager;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-crypto-'));
    dbPath = path.join(dir, 'test.db');
    initDatabase(dbPath);
    roomManager = new RoomManager();
  });

  afterEach(() => {
    roomManager.destroy();
    closeDatabase();
    const dir = path.dirname(dbPath);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('generates 6-char unambiguous room IDs with uniqueness across 200 samples', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const id = generateRoomId();
      expect(id).toMatch(CODE_REGEX);
      seen.add(id);
    }
    expect(seen.size).toBe(200);
  });

  it('generates high-entropy URL-safe reconnect and device tokens', () => {
    const reconnectSeen = new Set<string>();
    const deviceSeen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const rt = generateReconnectToken();
      const dt = generateDeviceToken();
      expect(rt.length).toBeGreaterThanOrEqual(32);
      expect(rt).toMatch(BASE64URL_REGEX);
      expect(dt.length).toBeGreaterThanOrEqual(43);
      expect(dt).toMatch(BASE64URL_REGEX);
      reconnectSeen.add(rt);
      deviceSeen.add(dt);
    }
    expect(reconnectSeen.size).toBe(200);
    expect(deviceSeen.size).toBe(200);
  });

  it('generates TRUCO-XXXXXX 6-char sync codes for profile and ephemeral linking', () => {
    for (let i = 0; i < 50; i++) {
      expect(generateProfileSyncCode()).toMatch(SYNC_CODE_REGEX);
      expect(generateEphemeralSyncCode()).toMatch(SYNC_CODE_REGEX);
    }
  });

  it('RoomManager.createRoom issues CSPRNG roomId and reconnect token', () => {
    const sock = createMockSocket();
    const { room, token } = roomManager.createRoom('Nico', { maxScore: 30, withFlor: false }, sock);
    expect(room.id).toMatch(CODE_REGEX);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(token).toMatch(BASE64URL_REGEX);
  });

  it('ProfileService.generateEphemeralSyncCode emits TRUCO-XXXXXX with ~5m TTL', () => {
    const before = Date.now();
    const res = ProfileService.generateEphemeralSyncCode('dev_sync_owner');
    const after = Date.now();

    expect(res.success).toBe(true);
    expect(res.code).toMatch(SYNC_CODE_REGEX);
    expect(res.expiresAt).toBeGreaterThanOrEqual(before + 5 * 60 * 1000 - 1000);
    expect(res.expiresAt).toBeLessThanOrEqual(after + 5 * 60 * 1000 + 1000);
  });

  it('does not use Math.random anywhere in server/src', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.ts'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
      expect(content, `Found Math.random in ${file}`).not.toContain('Math.random');
    }
  });
});
