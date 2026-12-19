import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDatabase, closeDatabase, getDb, withImmediateTransaction } from '../src/db';

function makeTempDbPath(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `truco-${prefix}-`));
  return path.join(dir, 'test.db');
}

function cleanupTempDb(dbPath: string) {
  closeDatabase();
  const dir = path.dirname(dbPath);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('SQLite initialization, migrations, and transactions', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = makeTempDbPath('db');
  });

  afterEach(() => {
    cleanupTempDb(dbPath);
  });

  it('configures WAL, busy_timeout >= 5000, synchronous = NORMAL, and foreign_keys = ON', () => {
    const db = initDatabase(dbPath);

    const journalMode = db.prepare('PRAGMA journal_mode;').get() as { journal_mode: string };
    const busyTimeout = db.prepare('PRAGMA busy_timeout;').get() as { timeout: number };
    const synchronous = db.prepare('PRAGMA synchronous;').get() as { synchronous: number };
    const foreignKeys = db.prepare('PRAGMA foreign_keys;').get() as { foreign_keys: number };

    expect(journalMode.journal_mode.toLowerCase()).toBe('wal');
    expect(busyTimeout.timeout).toBeGreaterThanOrEqual(5000);
    expect(synchronous.synchronous).toBe(1);
    expect(foreignKeys.foreign_keys).toBe(1);
  });

  it('migrates pre-existing players table idempotently without losing rows', () => {
    // Create legacy schema without daily_login_date / daily_login_streak
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE players (
        device_token TEXT PRIMARY KEY,
        player_name TEXT NOT NULL,
        coins INTEGER DEFAULT 0,
        coins_earned_today INTEGER DEFAULT 0,
        last_earn_date TEXT NOT NULL,
        equipped_title TEXT DEFAULT 'Novato de Pulpería',
        equipped_border TEXT DEFAULT 'default',
        equipped_mate TEXT DEFAULT 'calabaza',
        equipped_card_back TEXT DEFAULT 'clasico',
        unlocked_items TEXT NOT NULL,
        sync_code TEXT UNIQUE NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO players (
        device_token, player_name, coins, coins_earned_today, last_earn_date,
        unlocked_items, sync_code, created_at, updated_at
      ) VALUES (
        'legacy_tok', 'Juan', 42, 2, '2026-12-01',
        '["mate_calabaza"]', 'TRUCO-LEGACY', 1000, 1000
      );
    `);
    legacy.close();

    // First init applies migration
    initDatabase(dbPath);
    // Second init must be a clean no-op
    const db = initDatabase(dbPath);

    const cols = db.prepare('PRAGMA table_info(players)').all() as Array<{ name: string }>;
    const colNames = cols.map(c => c.name);
    expect(colNames).toContain('daily_login_date');
    expect(colNames).toContain('daily_login_streak');

    const row = db.prepare('SELECT player_name, coins, daily_login_date, daily_login_streak FROM players WHERE device_token = ?').get('legacy_tok') as any;
    expect(row.player_name).toBe('Juan');
    expect(row.coins).toBe(42);
    expect(row.daily_login_date).toBeNull();
    expect(row.daily_login_streak).toBe(0);
  });

  it('commits on success and rolls back all changes on error', () => {
    initDatabase(dbPath);

    withImmediateTransaction((db) => {
      db.prepare(`
        INSERT INTO players (
          device_token, player_name, coins, coins_earned_today, last_earn_date,
          unlocked_items, sync_code, created_at, updated_at
        ) VALUES ('tok_ok', 'Ana', 10, 0, '2026-12-19', '[]', 'TRUCO-AAAAAA', 1, 1)
      `).run();
    });

    expect(() => {
      withImmediateTransaction((db) => {
        db.prepare(`UPDATE players SET coins = 999 WHERE device_token = 'tok_ok'`).run();
        throw new Error('simulated failure');
      });
    }).toThrow('simulated failure');

    const row = getDb().prepare('SELECT coins FROM players WHERE device_token = ?').get('tok_ok') as { coins: number };
    expect(row.coins).toBe(10);
  });

  it('supports nested transactions via SAVEPOINT (caught inner rollback & outer rollback)', () => {
    initDatabase(dbPath);

    withImmediateTransaction((db) => {
      db.prepare(`
        INSERT INTO players (
          device_token, player_name, coins, coins_earned_today, last_earn_date,
          unlocked_items, sync_code, created_at, updated_at
        ) VALUES ('tok_nest', 'Pedro', 10, 0, '2026-12-19', '[]', 'TRUCO-BBBBBB', 1, 1)
      `).run();

      // Inner transaction fails and is caught -> only inner statement rolls back
      try {
        withImmediateTransaction((innerDb) => {
          innerDb.prepare(`UPDATE players SET coins = 500 WHERE device_token = 'tok_nest'`).run();
          throw new Error('inner failure');
        });
      } catch {
        // swallowed
      }

      const mid = db.prepare('SELECT coins FROM players WHERE device_token = ?').get('tok_nest') as { coins: number };
      expect(mid.coins).toBe(10);

      // Subsequent inner succeeds and persists with outer commit
      withImmediateTransaction((innerDb) => {
        innerDb.prepare(`UPDATE players SET coins = 25 WHERE device_token = 'tok_nest'`).run();
      });
    });

    const afterCommit = getDb().prepare('SELECT coins FROM players WHERE device_token = ?').get('tok_nest') as { coins: number };
    expect(afterCommit.coins).toBe(25);

    // Outer rollback reverts successful inner savepoint too
    expect(() => {
      withImmediateTransaction((db) => {
        withImmediateTransaction((innerDb) => {
          innerDb.prepare(`UPDATE players SET coins = 777 WHERE device_token = 'tok_nest'`).run();
        });
        const mid = db.prepare('SELECT coins FROM players WHERE device_token = ?').get('tok_nest') as { coins: number };
        expect(mid.coins).toBe(777);
        throw new Error('outer failure');
      });
    }).toThrow('outer failure');

    const afterRollback = getDb().prepare('SELECT coins FROM players WHERE device_token = ?').get('tok_nest') as { coins: number };
    expect(afterRollback.coins).toBe(25);
  });
});
