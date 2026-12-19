import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDatabase, closeDatabase, getDb } from '../src/db';
import { ProfileService, getTodayDateString } from '../src/profileService';

const SYNC_CODE_REGEX = /^TRUCO-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

describe('ProfileService transactional integrity', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'truco-profile-tx-'));
    dbPath = path.join(dir, 'test.db');
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    const dir = path.dirname(dbPath);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ensurePlayer creates a profile with TRUCO-XXXXXX syncCode and is idempotent', () => {
    const first = ProfileService.getProfile('dev_a', 'Carlos');
    const second = ProfileService.getProfile('dev_a', 'Carlos');

    expect(first.playerName).toBe('Carlos');
    expect(first.coins).toBe(5);
    expect(first.syncCode).toMatch(SYNC_CODE_REGEX);
    expect(second.syncCode).toBe(first.syncCode);
    expect(second.coins).toBe(first.coins);
  });

  it('buyItem deducts atomically, rejects duplicate purchase, and rejects insufficient coins', () => {
    ProfileService.getProfile('buyer_tok', 'Comprador');
    // mate_algarrobo costs 12; default balance is 5 -> insufficient
    const tooPoor = ProfileService.buyItem('buyer_tok', 'mate_algarrobo');
    expect(tooPoor.success).toBe(false);
    expect(tooPoor.profile.coins).toBe(5);
    expect(tooPoor.profile.unlockedItems).not.toContain('mate_algarrobo');

    // Grant 20 coins directly in test DB
    getDb().prepare('UPDATE players SET coins = 20 WHERE device_token = ?').run('buyer_tok');

    const firstBuy = ProfileService.buyItem('buyer_tok', 'mate_algarrobo');
    expect(firstBuy.success).toBe(true);
    expect(firstBuy.profile.coins).toBe(8);
    expect(firstBuy.profile.unlockedItems).toContain('mate_algarrobo');

    const dupBuy = ProfileService.buyItem('buyer_tok', 'mate_algarrobo');
    expect(dupBuy.success).toBe(false);
    expect(dupBuy.profile.coins).toBe(8);
  });

  it('claimMission awards +3 per mission, +2 bonus on 3rd, and blocks double-claiming', () => {
    const profile = ProfileService.getProfile('mission_tok', 'Misionero');
    const today = getTodayDateString();
    expect(profile.missions).toHaveLength(3);

    // Mark all 3 completed in test DB
    getDb()
      .prepare('UPDATE player_missions SET progress = target, completed = 1 WHERE device_token = ? AND date = ?')
      .run('mission_tok', today);

    const [m1, m2, m3] = profile.missions;

    const c1 = ProfileService.claimMission('mission_tok', m1.id);
    expect(c1.success).toBe(true);
    expect(c1.bonusAwarded).toBe(false);
    expect(c1.profile.coins).toBe(8); // 5 + 3

    // Double-claim must fail without adding coins
    const c1Again = ProfileService.claimMission('mission_tok', m1.id);
    expect(c1Again.success).toBe(false);
    expect(c1Again.profile.coins).toBe(8);

    const c2 = ProfileService.claimMission('mission_tok', m2.id);
    expect(c2.success).toBe(true);
    expect(c2.bonusAwarded).toBe(false);
    expect(c2.profile.coins).toBe(11); // 8 + 3

    const c3 = ProfileService.claimMission('mission_tok', m3.id);
    expect(c3.success).toBe(true);
    expect(c3.bonusAwarded).toBe(true);
    expect(c3.profile.coins).toBe(16); // 11 + 3 + 2 bonus
  });

  it('resolveSyncRequest mirrors (shared token, no duplication) and transfers profiles atomically', () => {
    ProfileService.getProfile('src_mirror', 'Origen');
    getDb().prepare('UPDATE players SET coins = 90, equipped_mate = ? WHERE device_token = ?').run('imperial', 'src_mirror');
    ProfileService.getProfile('dst_mirror', 'Destino');

    const genMirror = ProfileService.generateEphemeralSyncCode('src_mirror');
    expect(genMirror.success).toBe(true);
    expect(ProfileService.requestDeviceLink('dst_mirror', genMirror.code!).success).toBe(true);
    expect(ProfileService.resolveSyncRequest('src_mirror', genMirror.code!, 'mirror').success).toBe(true);

    // Mirror must NOT copy coins/items to the target row
    const dstBeforeConsume = getDb()
      .prepare('SELECT coins, equipped_mate FROM players WHERE device_token = ?')
      .get('dst_mirror') as any;
    expect(dstBeforeConsume.coins).toBe(5);
    expect(dstBeforeConsume.equipped_mate).toBe('calabaza');

    // Target consumes approved_mirror: adopts source token and old target profile is deleted
    const mirrorConsume = ProfileService.checkSyncStatus('dst_mirror', genMirror.code!);
    expect(mirrorConsume.authorized).toBe(true);
    expect(mirrorConsume.status).toBe('approved_mirror');
    expect(mirrorConsume.linkedDeviceToken).toBe('src_mirror');
    expect(mirrorConsume.profile?.coins).toBe(90);
    expect(mirrorConsume.profile?.equippedMate).toBe('imperial');
    expect(ProfileService.hasPlayer('dst_mirror')).toBe(false);

    // Buying with the adopted token spends from the single shared wallet
    const buyRes = ProfileService.buyItem(mirrorConsume.linkedDeviceToken!, 'mate_algarrobo');
    expect(buyRes.success).toBe(true);
    expect(ProfileService.getProfile('src_mirror').coins).toBe(78); // 90 - 12

    // Transfer resets source, moves progress to target, and merges daily limits & missions
    const today = getTodayDateString();
    const srcTxProfile = ProfileService.getProfile('src_tx', 'OrigenTx');
    const claimedMissionId = srcTxProfile.missions[0].id;
    getDb()
      .prepare(
        'UPDATE player_missions SET progress = target, completed = 1, claimed = 1 WHERE device_token = ? AND date = ? AND mission_id = ?'
      )
      .run('src_tx', today, claimedMissionId);
    getDb()
      .prepare(
        'UPDATE players SET coins = 75, coins_earned_today = 20, last_earn_date = ?, daily_login_date = ?, daily_login_streak = 3, equipped_mate = ? WHERE device_token = ?'
      )
      .run(today, today, 'algarrobo', 'src_tx');
    ProfileService.getProfile('dst_tx', 'DestinoTx');

    const genTx = ProfileService.generateEphemeralSyncCode('src_tx');
    expect(ProfileService.requestDeviceLink('dst_tx', genTx.code!).success).toBe(true);
    expect(ProfileService.resolveSyncRequest('src_tx', genTx.code!, 'transfer').success).toBe(true);

    const srcAfterTx = ProfileService.getProfile('src_tx');
    const dstAfterTx = ProfileService.getProfile('dst_tx');
    expect(srcAfterTx.coins).toBe(0);
    expect(srcAfterTx.coinsEarnedToday).toBe(20);
    expect(srcAfterTx.equippedMate).toBe('calabaza');
    expect(dstAfterTx.coins).toBe(75);
    expect(dstAfterTx.coinsEarnedToday).toBe(20);
    expect(dstAfterTx.equippedMate).toBe('algarrobo');

    // Neither device can double-claim today's daily bonus or already-claimed mission after transfer
    expect(ProfileService.claimDailyLoginBonus('src_tx').awarded).toBe(false);
    expect(ProfileService.claimDailyLoginBonus('dst_tx').awarded).toBe(false);
    expect(ProfileService.claimMission('src_tx', claimedMissionId).success).toBe(false);
    expect(ProfileService.claimMission('dst_tx', claimedMissionId).success).toBe(false);

    // If target already claimed today's daily login bonus and source had not, neither can claim after transfer and source streak resets to 0
    ProfileService.getProfile('src_tx2', 'OrigenTx2');
    getDb()
      .prepare('UPDATE players SET coins = 40, daily_login_date = NULL, daily_login_streak = 4 WHERE device_token = ?')
      .run('src_tx2');
    ProfileService.getProfile('dst_tx2', 'DestinoTx2');
    getDb()
      .prepare('UPDATE players SET daily_login_date = ?, daily_login_streak = 1 WHERE device_token = ?')
      .run(today, 'dst_tx2');

    const genTx2 = ProfileService.generateEphemeralSyncCode('src_tx2');
    expect(ProfileService.requestDeviceLink('dst_tx2', genTx2.code!).success).toBe(true);
    expect(ProfileService.resolveSyncRequest('src_tx2', genTx2.code!, 'transfer').success).toBe(true);

    expect(ProfileService.claimDailyLoginBonus('src_tx2').awarded).toBe(false);
    expect(ProfileService.claimDailyLoginBonus('dst_tx2').awarded).toBe(false);
    const srcTx2Row = getDb()
      .prepare('SELECT daily_login_date, daily_login_streak FROM players WHERE device_token = ?')
      .get('src_tx2') as any;
    expect(srcTx2Row.daily_login_date).toBe(today);
    expect(srcTx2Row.daily_login_streak).toBe(0);
  });

  it('resolveSyncRequest transfer rolls back fully on mid-transaction SQLite failure', () => {
    ProfileService.getProfile('src_rb', 'OrigenRB');
    getDb().prepare('UPDATE players SET coins = 120, equipped_mate = ? WHERE device_token = ?').run('imperial', 'src_rb');
    ProfileService.getProfile('dst_rb', 'DestinoRB');

    const gen = ProfileService.generateEphemeralSyncCode('src_rb');
    expect(ProfileService.requestDeviceLink('dst_rb', gen.code!).success).toBe(true);

    // Abort when transfer tries to reset source player (2nd UPDATE inside transaction)
    getDb().exec(`
      CREATE TRIGGER fail_source_reset
      BEFORE UPDATE ON players
      WHEN NEW.device_token = 'src_rb' AND NEW.coins = 0
      BEGIN
        SELECT RAISE(ABORT, 'forced transfer failure');
      END;
    `);

    expect(() => {
      ProfileService.resolveSyncRequest('src_rb', gen.code!, 'transfer');
    }).toThrow('forced transfer failure');

    // Both source and target and sync_token status must remain intact
    const src = getDb().prepare('SELECT coins, equipped_mate FROM players WHERE device_token = ?').get('src_rb') as any;
    const dst = getDb().prepare('SELECT coins, equipped_mate FROM players WHERE device_token = ?').get('dst_rb') as any;
    const tok = getDb().prepare('SELECT status FROM sync_tokens WHERE code = ?').get(gen.code!) as any;

    expect(src.coins).toBe(120);
    expect(src.equipped_mate).toBe('imperial');
    expect(dst.coins).toBe(5);
    expect(dst.equipped_mate).toBe('calabaza');
    expect(tok.status).toBe('requested');
  });
});
