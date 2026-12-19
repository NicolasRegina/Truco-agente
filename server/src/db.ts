import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';

let database: DatabaseSync | null = null;
let txDepth = 0;

export function getDefaultDbPath(): string {
  // Resolve data directory robustly whether executed from repo root or server workspace
  const dataDir = process.cwd().endsWith('server')
    ? path.resolve(process.cwd(), 'data')
    : path.resolve(process.cwd(), 'server/data');
  return path.join(dataDir, 'truco.db');
}

function runMigrations(activeDb: DatabaseSync) {
  const columns = activeDb.prepare('PRAGMA table_info(players)').all() as Array<{ name: string }>;
  const colNames = new Set(columns.map(c => c.name));

  if (!colNames.has('daily_login_date')) {
    activeDb.exec('ALTER TABLE players ADD COLUMN daily_login_date TEXT;');
  }
  if (!colNames.has('daily_login_streak')) {
    activeDb.exec('ALTER TABLE players ADD COLUMN daily_login_streak INTEGER NOT NULL DEFAULT 0;');
  }
}

export function initDatabase(customPath?: string): DatabaseSync {
  if (database) {
    closeDatabase();
  }

  const dbPath = customPath ?? process.env.TRUCO_DB_PATH ?? getDefaultDbPath();
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  database = new DatabaseSync(dbPath);
  txDepth = 0;

  // Set pragmatic settings for high performance, concurrency safety, and durability
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('PRAGMA synchronous = NORMAL;');
  database.exec('PRAGMA busy_timeout = 5000;');
  database.exec('PRAGMA foreign_keys = ON;');

  database.exec(`
    CREATE TABLE IF NOT EXISTS players (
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
      daily_login_date TEXT,
      daily_login_streak INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS player_missions (
      device_token TEXT NOT NULL,
      date TEXT NOT NULL,
      mission_id TEXT NOT NULL,
      progress INTEGER DEFAULT 0,
      target INTEGER NOT NULL,
      completed INTEGER DEFAULT 0,
      claimed INTEGER DEFAULT 0,
      PRIMARY KEY (device_token, date, mission_id)
    );

    CREATE TABLE IF NOT EXISTS sync_tokens (
      code TEXT PRIMARY KEY,
      source_device_token TEXT NOT NULL,
      target_device_token TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_tokens_source ON sync_tokens(source_device_token);
  `);

  runMigrations(database);

  return database;
}

export function getDb(): DatabaseSync {
  return database ?? initDatabase();
}

export function withImmediateTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const activeDb = getDb();

  if (txDepth === 0) {
    activeDb.exec('BEGIN IMMEDIATE;');
    txDepth = 1;
    try {
      const result = fn(activeDb);
      activeDb.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        activeDb.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure if SQLite already rolled back
      }
      throw err;
    } finally {
      txDepth = 0;
    }
  }

  const sp = `sp_${txDepth}`;
  activeDb.exec(`SAVEPOINT ${sp};`);
  txDepth++;
  try {
    const result = fn(activeDb);
    activeDb.exec(`RELEASE SAVEPOINT ${sp};`);
    return result;
  } catch (err) {
    try {
      activeDb.exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp};`);
    } catch {
      // Ignore rollback failure if SQLite already rolled back
    }
    throw err;
  } finally {
    txDepth--;
  }
}

export function closeDatabase() {
  if (!database) return;
  try {
    database.close();
    console.log('[SQLite] Base de datos cerrada limpiamente.');
  } catch (err) {
    console.error('[SQLite] Error al cerrar base de datos:', err);
  } finally {
    database = null;
    txDepth = 0;
  }
}
