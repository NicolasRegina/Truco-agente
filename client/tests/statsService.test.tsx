import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, renderHook, act } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialGameState, type MatchConfig } from '@truco/core';
import {
  STATS_STORAGE_KEY,
  getDefaultPlayerStats,
  loadPlayerStats,
  savePlayerStats,
  recordGameResult,
  recordFaltaEnvidoWin,
  didPlayerWinFaltaEnvido,
  type PlayerStats
} from '../src/services/statsService';
import { useGameEngine } from '../src/hooks/useGameEngine';
import { StatsModal } from '../src/components/StatsModal';
import { ProfileBazarModal } from '../src/components/ProfileBazarModal';
import { DEFAULT_CATALOG, type PlayerProfile } from '../src/services/profileService';

const baseConfig: MatchConfig = {
  maxScore: 30,
  withFlor: false,
  p1Name: 'Nico',
  p2Name: 'Rival'
};

const baseProfile: PlayerProfile = {
  deviceToken: 'tok-stats-test',
  playerName: 'Nico',
  coins: 20,
  coinsEarnedToday: 0,
  dailyCapRemaining: 20,
  equippedTitle: 'Novato de Pulpería',
  equippedBorder: 'default',
  equippedMate: 'calabaza',
  equippedCardBack: 'clasico',
  unlockedItems: ['mate_calabaza', 'title_novato', 'border_default', 'card_clasico'],
  syncCode: 'TRUCO-ABC123',
  missions: [],
  allMissionsClaimedToday: false,
  catalog: DEFAULT_CATALOG
};

describe('Ticket #15: client stats extraction and Falta Envido tracking', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps @truco/core free of stats.ts and localStorage references', () => {
    const coreSrcDir = path.resolve(__dirname, '../../core/src');
    expect(fs.existsSync(path.join(coreSrcDir, 'stats.ts'))).toBe(false);

    const walk = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walk(full));
        } else if (entry.name.endsWith('.ts')) {
          files.push(full);
        }
      }
      return files;
    };

    for (const file of walk(coreSrcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `localStorage found in ${file}`).not.toContain('localStorage');
      expect(content, `PlayerStats found in ${file}`).not.toContain('PlayerStats');
    }
  });

  it('preserves existing localStorage history under the legacy key and ignores removed bluff fields', () => {
    localStorage.setItem(
      STATS_STORAGE_KEY,
      JSON.stringify({
        gamesPlayed: 10,
        gamesWon: 7,
        gamesLost: 3,
        bluffsAttempted: 4,
        bluffsSuccessful: 2,
        faltaEnvidoWon: 2,
        currentStreak: 3,
        maxStreak: 5
      })
    );

    const loaded = loadPlayerStats();
    expect(loaded).toEqual({
      gamesPlayed: 10,
      gamesWon: 7,
      gamesLost: 3,
      faltaEnvidoWon: 2,
      currentStreak: 3,
      maxStreak: 5
    });
    expect('bluffsAttempted' in loaded).toBe(false);
    expect('bluffsSuccessful' in loaded).toBe(false);

    // Malformed JSON falls back safely to defaults
    localStorage.setItem(STATS_STORAGE_KEY, '{not-valid-json');
    expect(loadPlayerStats()).toEqual(getDefaultPlayerStats());
  });

  it('records game results, streaks, and Falta Envido wins persistently', () => {
    let stats = getDefaultPlayerStats();
    stats = recordGameResult(stats, true);
    stats = recordGameResult(stats, true);
    stats = recordGameResult(stats, false);
    stats = recordFaltaEnvidoWin(stats);

    expect(stats).toEqual({
      gamesPlayed: 3,
      gamesWon: 2,
      gamesLost: 1,
      faltaEnvidoWon: 1,
      currentStreak: 0,
      maxStreak: 2
    });
    expect(loadPlayerStats()).toEqual(stats);
  });

  it('detects resolved Falta Envido wins accurately via didPlayerWinFaltaEnvido', () => {
    const state = createInitialGameState(baseConfig);
    expect(didPlayerWinFaltaEnvido(state, 'p1')).toBe(false);

    state.envido = {
      ...state.envido,
      isResolved: true,
      history: ['envido', 'falta_envido'],
      winner: 'p1',
      pointsAwarded: 12
    };
    expect(didPlayerWinFaltaEnvido(state, 'p1')).toBe(true);
    expect(didPlayerWinFaltaEnvido(state, 'p2')).toBe(false);

    state.envido.history = ['envido', 'real_envido'];
    expect(didPlayerWinFaltaEnvido(state, 'p1')).toBe(false);
  });

  it('tracks Falta Envido win exactly once per hand in useGameEngine and ignores losses', () => {
    const { result } = renderHook(() =>
      useGameEngine({
        mode: 'local',
        config: baseConfig,
        myPlayerId: 'p1'
      })
    );

    // Hand 1: p1 calls Falta Envido, p2 declines (NO_QUIERO) -> p1 wins Falta Envido
    act(() => {
      result.current.dispatchAction({ type: 'CALL_FALTA_ENVIDO', player: 'p1' });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(0);

    act(() => {
      result.current.dispatchAction({ type: 'NO_QUIERO', player: 'p2' });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(1);

    // Subsequent actions within the same hand must NOT double-count
    const firstCard = result.current.gameState.hands[result.current.gameState.turn][0];
    act(() => {
      result.current.dispatchAction({
        type: 'PLAY_CARD',
        player: result.current.gameState.turn,
        card: firstCard
      });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(1);

    // End Hand 1 cleanly before starting Hand 2
    act(() => {
      result.current.dispatchAction({ type: 'IRSE_AL_MAZO', player: result.current.gameState.turn });
    });
    expect(result.current.gameState.phase).toBe('hand_ended');

    // Hand 2: mano alternates to p2; p2 calls Falta Envido and p1 declines -> p1 LOSES
    act(() => {
      result.current.handleNextHand();
    });
    expect(result.current.gameState.turn).toBe('p2');
    act(() => {
      result.current.dispatchAction({ type: 'CALL_FALTA_ENVIDO', player: 'p2' });
    });
    act(() => {
      result.current.dispatchAction({ type: 'NO_QUIERO', player: 'p1' });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(1);

    // Restart match and win another Falta Envido via NO_QUIERO -> increments again
    act(() => {
      result.current.handleRestartMatch();
    });
    act(() => {
      result.current.dispatchAction({ type: 'CALL_FALTA_ENVIDO', player: 'p1' });
    });
    act(() => {
      result.current.dispatchAction({ type: 'NO_QUIERO', player: 'p2' });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(2);

    // Restart match and win Falta Envido when opponent folds (IRSE_AL_MAZO) while pending -> increments once
    act(() => {
      result.current.handleRestartMatch();
    });
    act(() => {
      result.current.dispatchAction({ type: 'CALL_FALTA_ENVIDO', player: 'p1' });
    });
    act(() => {
      result.current.dispatchAction({ type: 'IRSE_AL_MAZO', player: 'p2' });
    });
    expect(loadPlayerStats().faltaEnvidoWon).toBe(3);

    // Restart match and accept Falta Envido with QUIERO (match ends immediately in Malas) -> increments for winner only
    act(() => {
      result.current.handleRestartMatch();
    });
    act(() => {
      result.current.dispatchAction({ type: 'CALL_FALTA_ENVIDO', player: 'p1' });
    });
    act(() => {
      result.current.dispatchAction({ type: 'QUIERO', player: 'p2' });
    });
    const wantWinner = result.current.gameState.envido.winner;
    expect(loadPlayerStats().faltaEnvidoWon).toBe(wantWinner === 'p1' ? 4 : 3);
  });

  it('removes Mentiras rows and shows Falta Envido wins in StatsModal and ProfileBazarModal', () => {
    const seeded: PlayerStats = {
      gamesPlayed: 8,
      gamesWon: 5,
      gamesLost: 3,
      faltaEnvidoWon: 3,
      currentStreak: 2,
      maxStreak: 4
    };
    savePlayerStats(seeded);

    const { unmount } = render(<StatsModal stats={seeded} onClose={() => {}} />);
    expect(screen.queryByText(/mentiras/i)).toBeNull();
    expect(screen.getByText(/faltas envido ganadas/i)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    unmount();

    render(<ProfileBazarModal profile={baseProfile} initialTab="profile" onClose={() => {}} />);
    expect(screen.queryByText(/mentiras/i)).toBeNull();
    expect(screen.getByText(/faltas envido/i)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });
});
