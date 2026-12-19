import { describe, it, expect } from 'vitest';
import {
  applyAction,
  createInitialGameState,
  isValidAction,
  startNextHand
} from '../src/trucoStateMachine';
import { chooseBotAction, BotDifficulty } from '../src/ai/botStrategy';
import { createDeck } from '../src/card';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeDeckProvider(rng: () => number) {
  return () => {
    const deck = createDeck();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  };
}

describe('Argentine Truco AI Simulation', () => {
  const difficulties: BotDifficulty[] = ['facil', 'medio', 'dificil'];

  difficulties.forEach((diff, idx) => {
    it(`simulates 15 complete hands using difficulty '${diff}' without crashes or invalid moves`, () => {
      const rng = makeSeededRng(1000 + idx * 77);
      const deckProvider = makeDeckProvider(rng);
      let state = createInitialGameState({ maxScore: 30, withFlor: true, p1Name: 'Bot P1', p2Name: 'Bot P2' }, deckProvider);
      let handsCompleted = 0;
      let actionCount = 0;
      const MAX_ACTIONS_PER_MATCH = 1500;

      while (handsCompleted < 15 && actionCount < MAX_ACTIONS_PER_MATCH) {
        if (state.phase === 'hand_ended' || state.phase === 'match_ended') {
          handsCompleted++;
          expect(state.score.p1).toBeGreaterThanOrEqual(0);
          expect(state.score.p2).toBeGreaterThanOrEqual(0);
          if (state.matchWinner || state.score.p1 >= 30 || state.score.p2 >= 30) {
            state = createInitialGameState({ maxScore: 30, withFlor: true, p1Name: 'Bot P1', p2Name: 'Bot P2' }, deckProvider);
            continue;
          }
          state = startNextHand(state, deckProvider);
          continue;
        }

        // Invariant: in trick 0..2, valid trick index/size and unique 3 cards per player
        expect(state.currentTrickIndex).toBeGreaterThanOrEqual(0);
        expect(state.currentTrickIndex).toBeLessThanOrEqual(2);
        for (const trick of state.tricks) {
          expect(trick.cards.length).toBeLessThanOrEqual(2);
        }
        expect(state.hands.p1.length + state.playedCards.p1.length).toBe(3);
        expect(state.hands.p2.length + state.playedCards.p2.length).toBe(3);
        const allIds = [
          ...state.hands.p1,
          ...state.playedCards.p1,
          ...state.hands.p2,
          ...state.playedCards.p2
        ].map(c => c.id);
        expect(new Set(allIds).size).toBe(6);

        const currentBot = state.turn;
        const action = chooseBotAction(state, currentBot, { difficulty: diff, rng });

        expect(action).toBeDefined();
        expect(action.player).toBe(currentBot);
        expect(isValidAction(state, action)).toBe(true);

        state = applyAction(state, action);
        actionCount++;
      }

      expect(handsCompleted).toBe(15);
      expect(actionCount).toBeGreaterThan(15);
    });
  });
});
