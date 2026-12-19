import type { DatabaseSync } from 'node:sqlite';
import { getDb, withImmediateTransaction } from './db';
import { getDailyMissionsForDate, MISSIONS_POOL, MissionDefinition } from './missionsPool';
import {
  generateDeviceToken,
  generateProfileSyncCode,
  generateEphemeralSyncCode as createEphemeralSyncCode
} from './cryptoTokens';

export interface StoreItem {
  id: string;
  name: string;
  category: 'mate' | 'title' | 'border' | 'cardBack';
  price: number;
  description: string;
}

export const STORE_CATALOG: Record<string, StoreItem> = {
  // Mates
  mate_calabaza: {
    id: 'mate_calabaza',
    name: 'Calabaza Tradicional',
    category: 'mate',
    price: 0,
    description: 'El clásico porongo criollo con virola de aluminio.'
  },
  mate_algarrobo: {
    id: 'mate_algarrobo',
    name: 'Algarrobo Tallado',
    category: 'mate',
    price: 12,
    description: 'Madera noble pulida a mano con vetas doradas. ¡Tu primer gran logro!'
  },
  mate_camionero: {
    id: 'mate_camionero',
    name: 'Camionero de Cuero',
    category: 'mate',
    price: 35,
    description: 'Boca ancha, forrado en cuero vacuno rústico con costuras gruesas.'
  },
  mate_imperial: {
    id: 'mate_imperial',
    name: 'Imperial con Alpaca',
    category: 'mate',
    price: 80,
    description: 'Lujo criollo con virola de alpaca cincelada y cuero labrado.'
  },
  mate_stanley: {
    id: 'mate_stanley',
    name: 'Térmico Moderno',
    category: 'mate',
    price: 110,
    description: 'Acero inoxidable doble capa para que la yerba nunca se lave.'
  },

  // Títulos
  title_novato: {
    id: 'title_novato',
    name: 'Novato de Pulpería',
    category: 'title',
    price: 0,
    description: 'Primeros pasos en la mesa criolla.'
  },
  title_mentiroso: {
    id: 'title_mentiroso',
    name: 'Mentiroso Profesional',
    category: 'title',
    price: 25,
    description: 'Para los que juegan el 4 como si fuera el As de Espadas.'
  },
  title_canchero: {
    id: 'title_canchero',
    name: 'Canchero de Barrio',
    category: 'title',
    price: 50,
    description: 'Conocedor de mañas, guiños y señas rápidas.'
  },
  title_rey_envido: {
    id: 'title_rey_envido',
    name: 'Rey del Envido',
    category: 'title',
    price: 75,
    description: 'Siempre con 31 de mano o cara de piedra.'
  },
  title_terror_falta: {
    id: 'title_terror_falta',
    name: 'El Terror de la Falta Envido',
    category: 'title',
    price: 120,
    description: 'No titubea al poner la partida entera en juego.'
  },
  title_patron: {
    id: 'title_patron',
    name: 'Patrón de Estancia',
    category: 'title',
    price: 250,
    description: 'El máximo respeto en cualquier pulpería del país.'
  },

  // Marcos de Perfil
  border_default: {
    id: 'border_default',
    name: 'Madera Rústica',
    category: 'border',
    price: 0,
    description: 'Borde de lapacho envejecido.'
  },
  border_silver: {
    id: 'border_silver',
    name: 'Alpaca y Plata Cincelada',
    category: 'border',
    price: 60,
    description: 'Relieve metálico tradicional con brillo plateado pulido.'
  },
  border_gold: {
    id: 'border_gold',
    name: 'Oro Sol de Mayo',
    category: 'border',
    price: 140,
    description: 'Biselado dorado con resplandor lumínico de campeón.'
  },
  border_fire: {
    id: 'border_fire',
    name: 'Racha Ardiente',
    category: 'border',
    price: 200,
    description: 'Flama viva criolla que impone respeto en la mesa.'
  },

  // Dorsos de Cartas
  card_clasico: {
    id: 'card_clasico',
    name: 'Cuero & Sol de Mayo',
    category: 'cardBack',
    price: 0,
    description: 'El clásico dorso de cuero legítimo con el Sol de Mayo patrio grabado en oro.'
  },
  card_pampa: {
    id: 'card_pampa',
    name: 'Guarda Pampa Auténtica',
    category: 'cardBack',
    price: 30,
    description: 'Cuero curtido con guarda pampa geométrica en marfil, terracota y oro.'
  },
  card_sol: {
    id: 'card_sol',
    name: 'Albiceleste & Oro Fino',
    category: 'cardBack',
    price: 70,
    description: 'Seda celeste y marfil con filigrana dorada y el gran Sol de Mayo radiante.'
  },
  card_gold: {
    id: 'card_gold',
    name: 'Carbón & Oro Imperial',
    category: 'cardBack',
    price: 130,
    description: 'Cuero azabache obsidian con filigrana barroca en oro puro 24k.'
  },
  card_rojo: {
    id: 'card_rojo',
    name: 'Borgogna & Escudo Real',
    category: 'cardBack',
    price: 180,
    description: 'Rojo carmesí de época con ornatos dorados y el blasón tradicional.'
  }
};

export interface PlayerMissionState {
  id: string;
  category: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardCoins: number;
  completed: boolean;
  claimed: boolean;
}

export interface PlayerProfileDTO {
  deviceToken: string;
  playerName: string;
  coins: number;
  coinsEarnedToday: number;
  dailyCapRemaining: number;
  equippedTitle: string;
  equippedBorder: string;
  equippedMate: string;
  equippedCardBack: string;
  unlockedItems: string[];
  syncCode: string;
  missions: PlayerMissionState[];
  allMissionsClaimedToday: boolean;
  catalog: StoreItem[];
}

export function getTodayDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export class ProfileService {
  public static hasPlayer(deviceToken: string): boolean {
    if (!deviceToken) return false;
    return Boolean(getDb().prepare('SELECT 1 FROM players WHERE device_token = ?').get(deviceToken));
  }

  public static createSession(playerName?: string): { deviceToken: string; profile: PlayerProfileDTO } {
    return withImmediateTransaction((db) => {
      let deviceToken = generateDeviceToken();
      while (db.prepare('SELECT 1 FROM players WHERE device_token = ?').get(deviceToken)) {
        deviceToken = generateDeviceToken();
      }
      this.ensurePlayer(deviceToken, playerName);
      return {
        deviceToken,
        profile: this.getProfile(deviceToken)
      };
    });
  }

  public static ensurePlayer(deviceToken: string, playerName?: string): any {
    return withImmediateTransaction((db) => {
      const today = getTodayDateString();
      let player = db.prepare('SELECT * FROM players WHERE device_token = ?').get(deviceToken) as any;

      const trimmedInputName = (playerName || '').trim();
      const effectiveName = (trimmedInputName && trimmedInputName !== 'Gaucho' && trimmedInputName !== 'Leo Messi') ? trimmedInputName : 'Nico';

      if (!player) {
        const defaultUnlocked = JSON.stringify(['mate_calabaza', 'title_novato', 'border_default', 'card_clasico']);
        let syncCode = generateProfileSyncCode();
        // Ensure sync code uniqueness
        while (db.prepare('SELECT 1 FROM players WHERE sync_code = ?').get(syncCode)) {
          syncCode = generateProfileSyncCode();
        }

        const now = Date.now();
        db.prepare(`
          INSERT INTO players (
            device_token, player_name, coins, coins_earned_today, last_earn_date,
            equipped_title, equipped_border, equipped_mate, equipped_card_back,
            unlocked_items, sync_code, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          deviceToken,
          effectiveName,
          5, // 5 welcome bonus coins to get started
          0,
          today,
          'Novato de Pulpería',
          'default',
          'calabaza',
          'clasico',
          defaultUnlocked,
          syncCode,
          now,
          now
        );

        player = db.prepare('SELECT * FROM players WHERE device_token = ?').get(deviceToken) as any;
      } else {
        // Self-heal: if the existing player record has 'Gaucho' or 'Leo Messi' or empty name, and an actual custom name is provided, update it!
        if (trimmedInputName && trimmedInputName !== 'Gaucho' && (!player.player_name || player.player_name === 'Gaucho' || player.player_name === 'Leo Messi')) {
          db.prepare('UPDATE players SET player_name = ?, updated_at = ? WHERE device_token = ?').run(trimmedInputName, Date.now(), deviceToken);
          player.player_name = trimmedInputName;
        }
      }

      if (player.last_earn_date !== today) {
        // New day: reset daily coins earned
        db.prepare(`
          UPDATE players
          SET coins_earned_today = 0, last_earn_date = ?, updated_at = ?
          WHERE device_token = ?
        `).run(today, Date.now(), deviceToken);
        player.coins_earned_today = 0;
        player.last_earn_date = today;
      }

      // Ensure today's missions exist for this player
      this.ensureMissions(db, deviceToken, today);

      return player;
    });
  }

  private static ensureMissions(db: DatabaseSync, deviceToken: string, today: string) {
    const existing = db.prepare('SELECT * FROM player_missions WHERE device_token = ? AND date = ?').all(deviceToken, today);

    if (existing.length === 0) {
      const dailyDefs = getDailyMissionsForDate(today);
      for (const m of dailyDefs) {
        db.prepare(`
          INSERT INTO player_missions (device_token, date, mission_id, progress, target, completed, claimed)
          VALUES (?, ?, ?, 0, ?, 0, 0)
        `).run(deviceToken, today, m.id, m.target);
      }
    }
  }

  public static getProfile(deviceToken: string, playerName?: string): PlayerProfileDTO {
    const player = this.ensurePlayer(deviceToken, playerName);
    const today = getTodayDateString();
    const db = getDb();

    const rawMissions = db.prepare(`
      SELECT pm.*
      FROM player_missions pm
      WHERE pm.device_token = ? AND pm.date = ?
    `).all(deviceToken, today) as any[];

    const missions: PlayerMissionState[] = rawMissions.map(rm => {
      const def = MISSIONS_POOL.find(m => m.id === rm.mission_id);
      return {
        id: rm.mission_id,
        category: def ? def.category : 'general',
        title: def ? def.title : rm.mission_id,
        description: def ? def.description : '',
        target: rm.target,
        progress: rm.progress,
        rewardCoins: def ? def.rewardCoins : 3,
        completed: rm.completed === 1,
        claimed: rm.claimed === 1
      };
    });

    const allClaimed = missions.length === 3 && missions.every(m => m.claimed);
    const unlocked = JSON.parse(player.unlocked_items || '[]');

    return {
      deviceToken: player.device_token,
      playerName: player.player_name,
      coins: player.coins,
      coinsEarnedToday: player.coins_earned_today,
      dailyCapRemaining: Math.max(0, 20 - player.coins_earned_today),
      equippedTitle: player.equipped_title,
      equippedBorder: player.equipped_border,
      equippedMate: player.equipped_mate,
      equippedCardBack: player.equipped_card_back,
      unlockedItems: unlocked,
      syncCode: player.sync_code,
      missions,
      allMissionsClaimedToday: allClaimed,
      catalog: Object.values(STORE_CATALOG)
    };
  }

  public static claimDailyLoginBonus(
    deviceToken: string
  ): { awarded: boolean; coins: number; streak: number; profile: PlayerProfileDTO } {
    return withImmediateTransaction((db) => {
      const player = this.ensurePlayer(deviceToken);
      const today = getTodayDateString();

      if (player.daily_login_date === today) {
        return {
          awarded: false,
          coins: 0,
          streak: Math.max(1, Number(player.daily_login_streak || 1)),
          profile: this.getProfile(deviceToken)
        };
      }

      let streak = 1;
      const lastClaimDate: string | null = player.daily_login_date || null;
      if (lastClaimDate && /^\d{4}-\d{2}-\d{2}$/.test(lastClaimDate)) {
        const [y1, m1, d1] = lastClaimDate.split('-').map(Number);
        const [y2, m2, d2] = today.split('-').map(Number);
        const diffDays = Math.round(
          (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / (1000 * 60 * 60 * 24)
        );
        if (diffDays === 1) {
          streak = Number(player.daily_login_streak || 0) + 1;
        }
      }

      const rewardCoins = streak >= 5 ? 3 : 2;
      const updateRes = db.prepare(`
        UPDATE players
        SET coins = coins + ?,
            daily_login_date = ?,
            daily_login_streak = ?,
            updated_at = ?
        WHERE device_token = ? AND (daily_login_date IS NULL OR daily_login_date != ?)
      `).run(rewardCoins, today, streak, Date.now(), deviceToken, today);

      if (Number(updateRes.changes) !== 1) {
        return {
          awarded: false,
          coins: 0,
          streak: Math.max(1, Number(player.daily_login_streak || 1)),
          profile: this.getProfile(deviceToken)
        };
      }

      return {
        awarded: true,
        coins: rewardCoins,
        streak,
        profile: this.getProfile(deviceToken)
      };
    });
  }

  public static recordMatchResult(
    deviceToken: string,
    won: boolean,
    matchEvents: string[] = [],
    options?: {
      isPrivateRoom?: boolean;
      isForfeit?: boolean;
      totalPointsScored?: number;
    }
  ): { profile: PlayerProfileDTO; coinsEarned: number; capped: boolean; reason?: string } {
    return withImmediateTransaction((db) => {
      const player = this.ensurePlayer(deviceToken);
      const today = getTodayDateString();

      const isPrivate = Boolean(options?.isPrivateRoom);
      const isEarlyForfeit = Boolean(options?.isForfeit && (options?.totalPointsScored ?? 0) < 5);

      let actualCoinsEarned = 0;
      let isCapped = false;
      let reason = 'completed';

      if (isPrivate) {
        actualCoinsEarned = 0;
        reason = 'private_room';
      } else if (isEarlyForfeit) {
        actualCoinsEarned = 0;
        reason = 'early_forfeit';
      } else {
        // 1. Calculate coins with daily cap of 20
        const rawEarn = won ? 2 : 1;
        const availableCap = Math.max(0, 20 - player.coins_earned_today);
        actualCoinsEarned = Math.min(rawEarn, availableCap);
        isCapped = rawEarn > availableCap;

        const newCoins = player.coins + actualCoinsEarned;
        const newEarnedToday = player.coins_earned_today + actualCoinsEarned;

        db.prepare(`
          UPDATE players
          SET coins = ?, coins_earned_today = ?, last_earn_date = ?, updated_at = ?
          WHERE device_token = ?
        `).run(newCoins, newEarnedToday, today, Date.now(), deviceToken);
      }

      // 2. Advance matching daily missions (only if not private room and not early forfeit)
      if (!isPrivate && !isEarlyForfeit) {
        const eventCounts: Record<string, number> = {};
        for (const ev of matchEvents) {
          eventCounts[ev] = (eventCounts[ev] || 0) + 1;
        }
        // Implicit 'play_match' for any legitimate completed match
        eventCounts['play_match'] = Math.max(1, eventCounts['play_match'] || 0);

        const rawMissions = db.prepare(`
          SELECT pm.*
          FROM player_missions pm
          WHERE pm.device_token = ? AND pm.date = ? AND pm.completed = 0
        `).all(deviceToken, today) as any[];

        for (const rm of rawMissions) {
          const def = MISSIONS_POOL.find(m => m.id === rm.mission_id);
          if (def && eventCounts[def.eventKey]) {
            const inc = eventCounts[def.eventKey];
            const newProgress = Math.min(rm.target, rm.progress + inc);
            const isDone = newProgress >= rm.target ? 1 : 0;
            db.prepare(`
              UPDATE player_missions
              SET progress = ?, completed = ?
              WHERE device_token = ? AND date = ? AND mission_id = ?
            `).run(newProgress, isDone, deviceToken, today, rm.mission_id);
          }
        }
      }

      const updatedProfile = this.getProfile(deviceToken);
      return {
        profile: updatedProfile,
        coinsEarned: actualCoinsEarned,
        capped: isCapped,
        reason
      };
    });
  }

  public static claimMission(deviceToken: string, missionId: string): { success: boolean; profile: PlayerProfileDTO; bonusAwarded: boolean } {
    return withImmediateTransaction((db) => {
      const today = getTodayDateString();
      const mission = db.prepare(`
        SELECT * FROM player_missions
        WHERE device_token = ? AND date = ? AND mission_id = ?
      `).get(deviceToken, today, missionId) as any;

      if (!mission || mission.completed !== 1 || mission.claimed === 1) {
        return { success: false, profile: this.getProfile(deviceToken), bonusAwarded: false };
      }

      // Mark as claimed atomically
      const claimRes = db.prepare(`
        UPDATE player_missions
        SET claimed = 1
        WHERE device_token = ? AND date = ? AND mission_id = ? AND completed = 1 AND claimed = 0
      `).run(deviceToken, today, missionId);

      if (Number(claimRes.changes) !== 1) {
        return { success: false, profile: this.getProfile(deviceToken), bonusAwarded: false };
      }

      // Add +3 coins
      let coinsToAdd = 3;

      // Check if this was the last of the 3 daily missions for the "Día Perfecto" bonus (+2 coins)
      const allMissions = db.prepare(`
        SELECT * FROM player_missions
        WHERE device_token = ? AND date = ?
      `).all(deviceToken, today) as any[];

      let bonusAwarded = false;
      if (allMissions.length === 3 && allMissions.every(m => m.claimed === 1)) {
        coinsToAdd += 2; // Bonus
        bonusAwarded = true;
      }

      db.prepare(`
        UPDATE players
        SET coins = coins + ?, updated_at = ?
        WHERE device_token = ?
      `).run(coinsToAdd, Date.now(), deviceToken);

      return {
        success: true,
        profile: this.getProfile(deviceToken),
        bonusAwarded
      };
    });
  }

  public static buyItem(deviceToken: string, itemId: string): { success: boolean; error?: string; profile: PlayerProfileDTO } {
    return withImmediateTransaction((db) => {
      const item = STORE_CATALOG[itemId];
      if (!item) {
        return { success: false, error: 'Artículo no encontrado', profile: this.getProfile(deviceToken) };
      }

      const player = this.ensurePlayer(deviceToken);
      const unlocked = JSON.parse(player.unlocked_items || '[]') as string[];

      if (unlocked.includes(itemId)) {
        return { success: false, error: 'Ya tenés este artículo desbloqueado', profile: this.getProfile(deviceToken) };
      }

      if (player.coins < item.price) {
        return { success: false, error: `Te faltan ${item.price - player.coins} monedas`, profile: this.getProfile(deviceToken) };
      }

      const newCoins = player.coins - item.price;
      unlocked.push(itemId);

      db.prepare(`
        UPDATE players
        SET coins = ?, unlocked_items = ?, updated_at = ?
        WHERE device_token = ?
      `).run(newCoins, JSON.stringify(unlocked), Date.now(), deviceToken);

      return {
        success: true,
        profile: this.getProfile(deviceToken)
      };
    });
  }

  public static equipItem(deviceToken: string, itemId: string): { success: boolean; profile: PlayerProfileDTO } {
    return withImmediateTransaction((db) => {
      const item = STORE_CATALOG[itemId];
      if (!item) {
        return { success: false, profile: this.getProfile(deviceToken) };
      }

      const player = this.ensurePlayer(deviceToken);
      const unlocked = JSON.parse(player.unlocked_items || '[]') as string[];

      if (!unlocked.includes(itemId)) {
        return { success: false, profile: this.getProfile(deviceToken) };
      }

      let field = '';
      let val = '';

      if (item.category === 'title') {
        field = 'equipped_title';
        val = item.name;
      } else if (item.category === 'mate') {
        field = 'equipped_mate';
        val = item.id.replace('mate_', '');
      } else if (item.category === 'border') {
        field = 'equipped_border';
        val = item.id.replace('border_', '');
      } else if (item.category === 'cardBack') {
        field = 'equipped_card_back';
        val = item.id.replace('card_', '');
      }

      if (field) {
        db.prepare(`UPDATE players SET ${field} = ?, updated_at = ? WHERE device_token = ?`).run(val, Date.now(), deviceToken);
      }

      return {
        success: true,
        profile: this.getProfile(deviceToken)
      };
    });
  }

  public static updatePlayerName(deviceToken: string, newName: string): { success: boolean; error?: string; profile: PlayerProfileDTO } {
    return withImmediateTransaction((db) => {
      this.ensurePlayer(deviceToken);
      const trimmed = (newName || '').trim();
      if (!trimmed || trimmed.length < 2) {
        return { success: false, error: 'El apodo debe tener al menos 2 caracteres', profile: this.getProfile(deviceToken) };
      }
      if (trimmed.length > 20) {
        return { success: false, error: 'El apodo no puede exceder 20 caracteres', profile: this.getProfile(deviceToken) };
      }

      db.prepare(`UPDATE players SET player_name = ?, updated_at = ? WHERE device_token = ?`).run(trimmed, Date.now(), deviceToken);

      return {
        success: true,
        profile: this.getProfile(deviceToken)
      };
    });
  }

  // Rate limiting for device pairing attempts (max 5 failed attempts per 10 minutes)
  private static failedAttempts = new Map<string, { count: number; firstAttempt: number }>();

  private static checkRateLimit(key: string): boolean {
    const now = Date.now();
    const record = this.failedAttempts.get(key);
    if (!record) return true;
    if (now - record.firstAttempt > 10 * 60 * 1000) {
      this.failedAttempts.delete(key);
      return true;
    }
    return record.count < 5;
  }

  private static recordFailedAttempt(key: string) {
    const now = Date.now();
    const record = this.failedAttempts.get(key);
    if (!record || now - record.firstAttempt > 10 * 60 * 1000) {
      this.failedAttempts.set(key, { count: 1, firstAttempt: now });
    } else {
      record.count++;
    }
  }

  private static clearFailedAttempts(key: string) {
    this.failedAttempts.delete(key);
  }

  public static generateEphemeralSyncCode(sourceDeviceToken: string): { success: boolean; code?: string; expiresAt?: number; error?: string } {
    return withImmediateTransaction((db) => {
      this.ensurePlayer(sourceDeviceToken);
      const now = Date.now();

      // Purge expired tokens
      db.prepare('DELETE FROM sync_tokens WHERE expires_at < ?').run(now);
      // Invalidate any previous token for this source device
      db.prepare('DELETE FROM sync_tokens WHERE source_device_token = ?').run(sourceDeviceToken);

      // Generate clean 6-character CSPRNG code (TRUCO-XXXXXX)
      let code = createEphemeralSyncCode();
      while (db.prepare('SELECT 1 FROM sync_tokens WHERE code = ?').get(code)) {
        code = createEphemeralSyncCode();
      }

      const expiresAt = now + 5 * 60 * 1000; // 5 minutes
      db.prepare(`
        INSERT INTO sync_tokens (code, source_device_token, target_device_token, status, expires_at, created_at)
        VALUES (?, ?, NULL, 'pending', ?, ?)
      `).run(code, sourceDeviceToken, expiresAt, now);

      return {
        success: true,
        code,
        expiresAt
      };
    });
  }

  public static requestDeviceLink(targetDeviceToken: string, code: string): { success: boolean; error?: string; status?: string } {
    const cleanCode = code.trim().toUpperCase();
    const now = Date.now();

    if (!this.checkRateLimit(targetDeviceToken)) {
      return { success: false, error: 'Demasiados intentos fallidos. Por seguridad, esperá 10 minutos.' };
    }

    return withImmediateTransaction((db) => {
      this.ensurePlayer(targetDeviceToken);

      const tokenRecord = db.prepare('SELECT * FROM sync_tokens WHERE code = ?').get(cleanCode) as any;
      if (!tokenRecord || now > tokenRecord.expires_at) {
        this.recordFailedAttempt(targetDeviceToken);
        return { success: false, error: 'Código inválido o expirado. Generá uno nuevo en tu otro dispositivo.' };
      }

      if (tokenRecord.source_device_token === targetDeviceToken) {
        return { success: false, error: 'No podés vincular tu dispositivo consigo mismo.' };
      }

      if (tokenRecord.status !== 'pending') {
        return { success: false, error: 'Este código ya está en proceso o ya fue utilizado.' };
      }

      // Update token status to requested atomically
      const updateRes = db.prepare(`
        UPDATE sync_tokens
        SET target_device_token = ?, status = 'requested'
        WHERE code = ? AND status = 'pending'
      `).run(targetDeviceToken, cleanCode);

      if (Number(updateRes.changes) !== 1) {
        return { success: false, error: 'Este código ya está en proceso o ya fue utilizado.' };
      }

      this.clearFailedAttempts(targetDeviceToken);

      return {
        success: true,
        status: 'requested'
      };
    });
  }

  public static checkSyncStatus(
    deviceToken: string,
    code: string
  ): {
    authorized: boolean;
    status: string;
    targetName?: string;
    expiresAt?: number;
    linkedDeviceToken?: string;
    profile?: PlayerProfileDTO;
    error?: string;
  } {
    const cleanCode = code.trim().toUpperCase();
    const now = Date.now();

    return withImmediateTransaction((db) => {
      const tokenRecord = db.prepare('SELECT * FROM sync_tokens WHERE code = ?').get(cleanCode) as any;
      if (!tokenRecord) {
        return { authorized: true, status: 'expired' };
      }

      if (tokenRecord.source_device_token !== deviceToken && tokenRecord.target_device_token !== deviceToken) {
        return {
          authorized: false,
          status: 'forbidden',
          error: 'No autorizado para consultar este código'
        };
      }

      if (now > tokenRecord.expires_at) {
        db.prepare('DELETE FROM sync_tokens WHERE code = ?').run(cleanCode);
        return { authorized: true, status: 'expired' };
      }

      let targetName: string | undefined = undefined;
      if (tokenRecord.target_device_token) {
        const targetPlayer = db.prepare('SELECT player_name FROM players WHERE device_token = ?').get(tokenRecord.target_device_token) as any;
        targetName = targetPlayer?.player_name || 'Nuevo Dispositivo';
      }

      // If target device checks and status is approved, consume token atomically and return updated profile
      if (
        tokenRecord.target_device_token === deviceToken &&
        (tokenRecord.status === 'approved_mirror' || tokenRecord.status === 'approved_transfer')
      ) {
        const delRes = db.prepare(
          `DELETE FROM sync_tokens WHERE code = ? AND status IN ('approved_mirror', 'approved_transfer')`
        ).run(cleanCode);
        if (Number(delRes.changes) !== 1) {
          return { authorized: true, status: 'expired' };
        }

        if (tokenRecord.status === 'approved_mirror') {
          const sourceExists = db
            .prepare('SELECT 1 FROM players WHERE device_token = ?')
            .get(tokenRecord.source_device_token);
          if (!sourceExists) {
            return { authorized: true, status: 'expired' };
          }

          if (deviceToken !== tokenRecord.source_device_token) {
            db.prepare('DELETE FROM player_missions WHERE device_token = ?').run(deviceToken);
            db.prepare('DELETE FROM sync_tokens WHERE source_device_token = ? OR target_device_token = ?').run(
              deviceToken,
              deviceToken
            );
            db.prepare('DELETE FROM players WHERE device_token = ?').run(deviceToken);
          }

          return {
            authorized: true,
            status: 'approved_mirror',
            expiresAt: tokenRecord.expires_at,
            linkedDeviceToken: tokenRecord.source_device_token,
            profile: this.getProfile(tokenRecord.source_device_token)
          };
        }

        return {
          authorized: true,
          status: 'approved_transfer',
          expiresAt: tokenRecord.expires_at,
          profile: this.getProfile(deviceToken)
        };
      }

      // Consume rejected token once target reads it
      if (tokenRecord.target_device_token === deviceToken && tokenRecord.status === 'rejected') {
        db.prepare(`DELETE FROM sync_tokens WHERE code = ? AND status = 'rejected'`).run(cleanCode);
        return { authorized: true, status: 'rejected' };
      }

      return {
        authorized: true,
        status: tokenRecord.status,
        targetName,
        expiresAt: tokenRecord.expires_at
      };
    });
  }

  public static resolveSyncRequest(
    sourceDeviceToken: string,
    code: string,
    action: 'mirror' | 'transfer' | 'reject'
  ): { success: boolean; error?: string; profile?: PlayerProfileDTO } {
    const cleanCode = code.trim().toUpperCase();
    const now = Date.now();

    return withImmediateTransaction((db) => {
      const tokenRecord = db.prepare('SELECT * FROM sync_tokens WHERE code = ? AND source_device_token = ?').get(cleanCode, sourceDeviceToken) as any;
      if (!tokenRecord || now > tokenRecord.expires_at) {
        return { success: false, error: 'Código no encontrado o expirado' };
      }

      if (tokenRecord.status !== 'requested' || !tokenRecord.target_device_token) {
        return { success: false, error: 'No hay ninguna solicitud pendiente para este código' };
      }

      const targetDeviceToken = tokenRecord.target_device_token;
      const sourcePlayer = db.prepare('SELECT * FROM players WHERE device_token = ?').get(sourceDeviceToken) as any;
      if (!sourcePlayer) {
        return { success: false, error: 'Perfil de origen no encontrado' };
      }

      const nextStatus =
        action === 'reject'
          ? 'rejected'
          : action === 'mirror'
          ? 'approved_mirror'
          : action === 'transfer'
          ? 'approved_transfer'
          : null;

      if (!nextStatus) {
        return { success: false, error: 'Acción no válida' };
      }

      const claimRes = db.prepare(
        `UPDATE sync_tokens SET status = ? WHERE code = ? AND source_device_token = ? AND status = 'requested'`
      ).run(nextStatus, cleanCode, sourceDeviceToken);

      if (Number(claimRes.changes) !== 1) {
        return { success: false, error: 'Este código ya fue resuelto' };
      }

      if (action === 'reject' || action === 'mirror') {
        // Shared-account mirror does NOT copy coins/items to target.
        // Target will adopt source_device_token and delete its old profile in checkSyncStatus.
        return {
          success: true,
          profile: this.getProfile(sourceDeviceToken)
        };
      }

      // Transfer: move profile and merge daily limits/missions so neither device can double-dip
      const today = getTodayDateString();
      const targetPlayer = db.prepare('SELECT * FROM players WHERE device_token = ?').get(targetDeviceToken) as any;
      const srcTodayCoins = sourcePlayer.last_earn_date === today ? Number(sourcePlayer.coins_earned_today || 0) : 0;
      const dstTodayCoins =
        targetPlayer && targetPlayer.last_earn_date === today ? Number(targetPlayer.coins_earned_today || 0) : 0;
      const mergedTodayCoins = Math.max(srcTodayCoins, dstTodayCoins);
      const sourceClaimedToday = sourcePlayer.daily_login_date === today;
      const targetClaimedToday = Boolean(targetPlayer && targetPlayer.daily_login_date === today);
      const claimedToday = sourceClaimedToday || targetClaimedToday;
      const nextDailyDate = claimedToday ? today : (sourcePlayer.daily_login_date ?? null);
      const srcStreak = Number(sourcePlayer.daily_login_streak || 0);
      const dstStreak = Number(targetPlayer?.daily_login_streak || 0);
      const nextDailyStreak = sourceClaimedToday
        ? srcStreak
        : targetClaimedToday
        ? Math.max(srcStreak, dstStreak)
        : srcStreak;
      const nowMs = Date.now();

      // Merge today's missions across source and target to prevent claiming daily missions twice
      this.ensureMissions(db, sourceDeviceToken, today);
      this.ensureMissions(db, targetDeviceToken, today);
      const srcMissions = db
        .prepare('SELECT mission_id, progress, completed, claimed FROM player_missions WHERE device_token = ? AND date = ?')
        .all(sourceDeviceToken, today) as Array<{ mission_id: string; progress: number; completed: number; claimed: number }>;
      const dstMissions = db
        .prepare('SELECT mission_id, progress, completed, claimed FROM player_missions WHERE device_token = ? AND date = ?')
        .all(targetDeviceToken, today) as Array<{ mission_id: string; progress: number; completed: number; claimed: number }>;
      const srcById = new Map(srcMissions.map(m => [m.mission_id, m]));
      const dstById = new Map(dstMissions.map(m => [m.mission_id, m]));
      const missionIds = new Set([...srcById.keys(), ...dstById.keys()]);
      const updateMissionStmt = db.prepare(`
        UPDATE player_missions
        SET progress = ?, completed = ?, claimed = ?
        WHERE device_token = ? AND date = ? AND mission_id = ?
      `);
      for (const missionId of missionIds) {
        const srcM = srcById.get(missionId);
        const dstM = dstById.get(missionId);
        const mergedProgress = Math.max(Number(srcM?.progress || 0), Number(dstM?.progress || 0));
        const mergedCompleted = srcM?.completed === 1 || dstM?.completed === 1 ? 1 : 0;
        const mergedClaimed = srcM?.claimed === 1 || dstM?.claimed === 1 ? 1 : 0;
        if (dstM) {
          updateMissionStmt.run(mergedProgress, mergedCompleted, mergedClaimed, targetDeviceToken, today, missionId);
        }
        if (srcM) {
          updateMissionStmt.run(mergedProgress, mergedCompleted, mergedClaimed, sourceDeviceToken, today, missionId);
        }
      }

      db.prepare(`
        UPDATE players
        SET coins = ?,
            coins_earned_today = ?,
            last_earn_date = ?,
            daily_login_date = ?,
            daily_login_streak = ?,
            equipped_title = ?,
            equipped_border = ?,
            equipped_mate = ?,
            equipped_card_back = ?,
            unlocked_items = ?,
            updated_at = ?
        WHERE device_token = ?
      `).run(
        sourcePlayer.coins,
        mergedTodayCoins,
        today,
        nextDailyDate,
        nextDailyStreak,
        sourcePlayer.equipped_title,
        sourcePlayer.equipped_border,
        sourcePlayer.equipped_mate,
        sourcePlayer.equipped_card_back,
        sourcePlayer.unlocked_items,
        nowMs,
        targetDeviceToken
      );

      // Reset old device to fresh novato account while preserving merged daily cap and preventing streak/bonus duplication
      const defaultUnlocked = JSON.stringify(['mate_calabaza', 'title_novato', 'border_default', 'card_clasico']);
      db.prepare(`
        UPDATE players
        SET coins = 0,
            coins_earned_today = ?,
            last_earn_date = ?,
            daily_login_date = ?,
            daily_login_streak = 0,
            equipped_title = 'Novato de Pulpería',
            equipped_border = 'default',
            equipped_mate = 'calabaza',
            equipped_card_back = 'clasico',
            unlocked_items = ?,
            updated_at = ?
        WHERE device_token = ?
      `).run(mergedTodayCoins, today, claimedToday ? today : null, defaultUnlocked, nowMs, sourceDeviceToken);

      return {
        success: true,
        profile: this.getProfile(sourceDeviceToken)
      };
    });
  }
}
