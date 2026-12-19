import { describe, it, expect } from 'vitest';
import { createCard } from '../src/card';
import {
  applyAction,
  canPlayCovered,
  createInitialGameState,
  isValidAction,
  startNextHand
} from '../src/trucoStateMachine';

describe('Ticket 1: Strict action validation, covered cards & immutability', () => {
  it('treats out-of-turn and terminal-phase actions as pure no-ops', () => {
    const initial = createInitialGameState({ maxScore: 30, withFlor: false });
    expect(initial.turn).toBe('p1');

    const outOfTurn = { type: 'CALL_TRUCO' as const, player: 'p2' as const };
    expect(isValidAction(initial, outOfTurn)).toBe(false);
    expect(applyAction(initial, outOfTurn)).toBe(initial);

    const ended = applyAction(initial, { type: 'IRSE_AL_MAZO', player: 'p1' });
    expect(ended.phase).toBe('hand_ended');
    const inEnded = { type: 'CALL_TRUCO' as const, player: 'p1' as const };
    expect(isValidAction(ended, inEnded)).toBe(false);
    expect(applyAction(ended, inEnded)).toBe(ended);
  });

  it('rejects PLAY_CARD when card is missing or not owned by player', () => {
    const initial = createInitialGameState({ maxScore: 30, withFlor: false });

    const missingCard = { type: 'PLAY_CARD' as const, player: 'p1' as const };
    expect(isValidAction(initial, missingCard)).toBe(false);
    expect(applyAction(initial, missingCard)).toBe(initial);

    const foreignCard = { type: 'PLAY_CARD' as const, player: 'p1' as const, card: initial.hands.p2[0] };
    expect(isValidAction(initial, foreignCard)).toBe(false);
    expect(applyAction(initial, foreignCard)).toBe(initial);
  });

  it('rejects illegal action types for the current phase', () => {
    const initial = createInitialGameState({ maxScore: 30, withFlor: false });
    const illegalQuiero = { type: 'QUIERO' as const, player: 'p1' as const };
    expect(isValidAction(initial, illegalQuiero)).toBe(false);
    expect(applyAction(initial, illegalQuiero)).toBe(initial);
  });

  it('enforces canPlayCovered: disallowed in trick 1 before Envido/Flor resolve, allowed in trick 2+ or after resolution', () => {
    const deckWithFlor = () => [
      createCard(7, 'espada'), createCard(4, 'copa'),
      createCard(6, 'espada'), createCard(5, 'oro'),
      createCard(1, 'espada'), createCard(6, 'basto')
    ];

    let state = createInitialGameState({ maxScore: 30, withFlor: true }, deckWithFlor);
    expect(canPlayCovered(state, 'p1')).toBe(false);

    const coveredBeforeEnvido = {
      type: 'PLAY_CARD' as const,
      player: 'p1' as const,
      card: state.hands.p1[0],
      isCovered: true
    };
    expect(isValidAction(state, coveredBeforeEnvido)).toBe(false);
    expect(applyAction(state, coveredBeforeEnvido)).toBe(state);

    // Resolve Flor (which also resolves Envido)
    state = applyAction(state, { type: 'CALL_FLOR', player: 'p1' });
    expect(state.flor.isResolved).toBe(true);
    expect(state.envido.isResolved).toBe(true);
    expect(canPlayCovered(state, 'p1')).toBe(true);

    const coveredAfterFlor = {
      type: 'PLAY_CARD' as const,
      player: 'p1' as const,
      card: state.hands.p1[0],
      isCovered: true
    };
    expect(isValidAction(state, coveredAfterFlor)).toBe(true);
    const next = applyAction(state, coveredAfterFlor);
    expect(next.playedCards.p1[0].isCovered).toBe(true);
  });

  it('disallows covered card in trick 1 after Envido resolves if Flor is enabled and unresolved', () => {
    const state = createInitialGameState({ maxScore: 30, withFlor: true });
    const afterEnvido: typeof state = {
      ...state,
      envido: { ...state.envido, isResolved: true }
    };
    expect(canPlayCovered(afterEnvido, 'p1')).toBe(false);
  });

  it('allows covered card in trick 2 regardless of Flor resolution', () => {
    const deck = () => [
      createCard(1, 'espada'), createCard(4, 'copa'),
      createCard(1, 'basto'), createCard(5, 'oro'),
      createCard(7, 'espada'), createCard(6, 'basto')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: true }, deck);
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });

    expect(state.currentTrickIndex).toBe(1);
    expect(canPlayCovered(state, 'p1')).toBe(true);
    const coveredT2 = {
      type: 'PLAY_CARD' as const,
      player: 'p1' as const,
      card: state.hands.p1[0],
      isCovered: true
    };
    expect(isValidAction(state, coveredT2)).toBe(true);
    expect(applyAction(state, coveredT2).playedCards.p1[1].isCovered).toBe(true);
  });

  it('marks Envido resolved when accepting Truco or escalating directly to Retruco in trick 1', () => {
    const initial = createInitialGameState({ maxScore: 30, withFlor: false });

    // Case A: Truco -> Quiero -> fold in trick 1 => no phantom envido point (only 2 pts for truco)
    let sA = applyAction(initial, { type: 'CALL_TRUCO', player: 'p1' });
    sA = applyAction(sA, { type: 'QUIERO', player: 'p2' });
    expect(sA.envido.isResolved).toBe(true);
    sA = applyAction(sA, { type: 'IRSE_AL_MAZO', player: 'p1' });
    expect(sA.score.p2).toBe(2);

    // Case B: Truco -> direct Retruco escalation => truco accepted by p2, envido resolved
    let sB = applyAction(initial, { type: 'CALL_TRUCO', player: 'p1' });
    sB = applyAction(sB, { type: 'CALL_RETRUCO', player: 'p2' });
    expect(sB.truco.currentLevel).toBe('truco');
    expect(sB.truco.lastAcceptedBy).toBe('p2');
    expect(sB.truco.pendingLevel).toBe('retruco');
    expect(sB.envido.isResolved).toBe(true);
    sB = applyAction(sB, { type: 'IRSE_AL_MAZO', player: 'p1' });
    expect(sB.score.p2).toBe(2);
  });

  it('does not mutate previous state logs, score, or config when calling startNextHand', () => {
    let prev = createInitialGameState({ maxScore: 30, withFlor: false, p1Name: 'Ana', p2Name: 'Beto' });
    prev = applyAction(prev, { type: 'IRSE_AL_MAZO', player: 'p1' });

    const prevLogsSnapshot = [...prev.logs];
    const prevScoreSnapshot = { ...prev.score };
    const prevConfigSnapshot = { ...prev.config };

    const next = startNextHand(prev);
    expect(prev.logs).toEqual(prevLogsSnapshot);
    expect(next.logs.length).toBe(prevLogsSnapshot.length + 1);
    expect(next.score).not.toBe(prev.score);
    expect(next.config).not.toBe(prev.config);
    expect(prev.score).toEqual(prevScoreSnapshot);
    expect(prev.config).toEqual(prevConfigSnapshot);
  });
});
