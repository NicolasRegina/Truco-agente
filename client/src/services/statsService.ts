import type { GameState, PlayerId } from '@truco/core';

export const STATS_STORAGE_KEY = 'truco_argentino_player_stats_v1';

export interface PlayerStats {
  gamesPlayed: number;
  gamesWon: number;
  gamesLost: number;
  faltaEnvidoWon: number;
  currentStreak: number;
  maxStreak: number;
}

export function getDefaultPlayerStats(): PlayerStats {
  return {
    gamesPlayed: 0,
    gamesWon: 0,
    gamesLost: 0,
    faltaEnvidoWon: 0,
    currentStreak: 0,
    maxStreak: 0
  };
}

function toNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

export function loadPlayerStats(): PlayerStats {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STATS_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown> | null;
      if (parsed && typeof parsed === 'object') {
        return {
          gamesPlayed: toNonNegativeInt(parsed.gamesPlayed),
          gamesWon: toNonNegativeInt(parsed.gamesWon),
          gamesLost: toNonNegativeInt(parsed.gamesLost),
          faltaEnvidoWon: toNonNegativeInt(parsed.faltaEnvidoWon),
          currentStreak: toNonNegativeInt(parsed.currentStreak),
          maxStreak: toNonNegativeInt(parsed.maxStreak)
        };
      }
    }
  } catch (e) {
    console.error('Error loading player stats:', e);
  }
  return getDefaultPlayerStats();
}

export function savePlayerStats(stats: PlayerStats): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats));
    }
  } catch (e) {
    console.error('Error saving player stats:', e);
  }
}

export function recordGameResult(stats: PlayerStats, won: boolean): PlayerStats {
  const newStats: PlayerStats = {
    ...stats,
    gamesPlayed: stats.gamesPlayed + 1,
    gamesWon: won ? stats.gamesWon + 1 : stats.gamesWon,
    gamesLost: won ? stats.gamesLost : stats.gamesLost + 1,
    currentStreak: won ? stats.currentStreak + 1 : 0,
    maxStreak: won ? Math.max(stats.maxStreak, stats.currentStreak + 1) : stats.maxStreak
  };
  savePlayerStats(newStats);
  return newStats;
}

export function recordFaltaEnvidoWin(stats: PlayerStats): PlayerStats {
  const newStats: PlayerStats = {
    ...stats,
    faltaEnvidoWon: stats.faltaEnvidoWon + 1
  };
  savePlayerStats(newStats);
  return newStats;
}

export function didPlayerWinFaltaEnvido(state: GameState, playerId: PlayerId): boolean {
  return Boolean(
    state.envido.isResolved &&
      state.envido.history.includes('falta_envido') &&
      state.envido.winner === playerId
  );
}
