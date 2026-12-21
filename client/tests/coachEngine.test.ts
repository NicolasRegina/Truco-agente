import { describe, it, expect } from 'vitest';
import {
  createInitialGameState,
  getAvailableActions,
  type Card,
  type GameState,
  type Suit
} from '@truco/core';
import { getCoachAdvice, type CoachAdvice } from '../src/utils/coachEngine';

function makeCard(suit: Suit, value: number, rank: number, envidoValue = value >= 10 ? 0 : value): Card {
  return {
    id: `${suit}_${value}`,
    suit,
    value: value as Card['value'],
    rank,
    envidoValue
  };
}

function makeState(overrides: Partial<GameState> = {}, withFlor = false): GameState {
  const base = createInitialGameState({
    maxScore: 30,
    withFlor,
    p1Name: 'Nico',
    p2Name: 'Rival'
  });
  return { ...base, ...overrides };
}

function assertValidCoachAdvice(state: GameState, player: 'p1' | 'p2', advice: CoachAdvice | null) {
  if (!advice) return;
  expect(state.turn).toBe(player);
  const available = getAvailableActions(state, player);
  if (advice.recommendedAction) {
    expect(available).toContain(advice.recommendedAction);
  }
  if (advice.recommendedCardId) {
    expect(available).toContain('PLAY_CARD');
    expect(state.hands[player].some(c => c.id === advice.recommendedCardId)).toBe(true);
  }
  const copy = `${advice.badge} ${advice.title} ${advice.explanation}`;
  expect(copy).not.toMatch(/\bronda\b/i);
  expect(copy).not.toMatch(/\bhidden\b/i);
  expect(copy).not.toMatch(/\b0 de\b/i);
}

describe('Ticket #16: coachEngine fixes and invariants', () => {
  it('returns null when not player turn, hand/match ended, or own hand is masked', () => {
    const offTurn = makeState({ turn: 'p2' });
    expect(getCoachAdvice(offTurn, 'p1')).toBeNull();

    const handEnded = makeState({ phase: 'hand_ended', turn: 'p1' });
    expect(getCoachAdvice(handEnded, 'p1')).toBeNull();

    const matchEnded = makeState({ phase: 'match_ended', turn: 'p1' });
    expect(getCoachAdvice(matchEnded, 'p1')).toBeNull();

    const maskedHand = makeState({
      turn: 'p1',
      hands: {
        p1: [{ id: 'hidden_card_0', suit: 'hidden' as Suit, value: 0 as Card['value'], rank: 0, envidoValue: -1 }],
        p2: []
      }
    });
    expect(getCoachAdvice(maskedHand, 'p1')).toBeNull();
  });

  it('supports flor_pending across Flor, Contraflor, and Contraflor al Resto', () => {
    const florHigh = [makeCard('espada', 7, 12), makeCard('espada', 6, 3), makeCard('espada', 5, 2)]; // 38
    const florMidHigh = [makeCard('oro', 6, 3), makeCard('oro', 5, 2), makeCard('oro', 1, 8)]; // 32
    const florMid = [makeCard('basto', 4, 1), makeCard('basto', 2, 9), makeCard('basto', 1, 8)]; // 27
    const florLow = [makeCard('copa', 12, 7), makeCard('copa', 11, 6), makeCard('copa', 1, 8)]; // 21

    const makeFlorPending = (hand: Card[], history: GameState['flor']['history']) =>
      makeState(
        {
          phase: 'flor_pending',
          turn: 'p1',
          hands: { p1: hand, p2: [] },
          flor: {
            isResolved: false,
            history,
            currentCall: history[history.length - 1],
            caller: 'p2',
            challengedPlayer: 'p1',
            acceptedValue: 4,
            declinedValue: 3
          }
        },
        true
      );

    // Against Flor
    const s1 = makeFlorPending(florHigh, ['flor']);
    const a1 = getCoachAdvice(s1, 'p1');
    expect(a1?.recommendedAction).toBe('CALL_CONTRAFLOR_AL_RESTO');
    assertValidCoachAdvice(s1, 'p1', a1);

    const s2 = makeFlorPending(florMidHigh, ['flor']);
    const a2 = getCoachAdvice(s2, 'p1');
    expect(a2?.recommendedAction).toBe('CALL_CONTRAFLOR');
    assertValidCoachAdvice(s2, 'p1', a2);

    const s3 = makeFlorPending(florMid, ['flor']);
    const a3 = getCoachAdvice(s3, 'p1');
    expect(a3?.recommendedAction).toBe('QUIERO');
    assertValidCoachAdvice(s3, 'p1', a3);

    const s4 = makeFlorPending(florLow, ['flor']);
    const a4 = getCoachAdvice(s4, 'p1');
    expect(a4?.recommendedAction).toBe('NO_QUIERO');
    assertValidCoachAdvice(s4, 'p1', a4);

    // Against Contraflor
    const s5 = makeFlorPending(florHigh, ['flor', 'contraflor']);
    const a5 = getCoachAdvice(s5, 'p1');
    expect(a5?.recommendedAction).toBe('CALL_CONTRAFLOR_AL_RESTO');
    assertValidCoachAdvice(s5, 'p1', a5);

    const s6 = makeFlorPending(florMidHigh, ['flor', 'contraflor']);
    const a6 = getCoachAdvice(s6, 'p1');
    expect(a6?.recommendedAction).toBe('QUIERO');
    assertValidCoachAdvice(s6, 'p1', a6);

    const s7 = makeFlorPending(florLow, ['flor', 'contraflor']);
    const a7 = getCoachAdvice(s7, 'p1');
    expect(a7?.recommendedAction).toBe('NO_QUIERO');
    assertValidCoachAdvice(s7, 'p1', a7);

    // Against Contraflor al Resto
    const s8 = makeFlorPending(florHigh, ['flor', 'contraflor_al_resto']);
    const a8 = getCoachAdvice(s8, 'p1');
    expect(a8?.recommendedAction).toBe('QUIERO');
    assertValidCoachAdvice(s8, 'p1', a8);

    const s9 = makeFlorPending(florMid, ['flor', 'contraflor_al_resto']);
    const a9 = getCoachAdvice(s9, 'p1');
    expect(a9?.recommendedAction).toBe('NO_QUIERO');
    assertValidCoachAdvice(s9, 'p1', a9);
  });

  it('enforces CALL_FLOR / CALL_ENVIDO priority and never suggests illegal calls in truco_pending', () => {
    const florHand = [makeCard('espada', 7, 12), makeCard('espada', 6, 3), makeCard('espada', 1, 14)]; // 34 Flor
    const highEnvidoHand = [makeCard('oro', 7, 11), makeCard('oro', 6, 3), makeCard('copa', 4, 1)]; // 33 Envido

    // envido_pending with Flor -> CALL_FLOR takes priority
    const envidoWithFlor = makeState(
      {
        phase: 'envido_pending',
        turn: 'p1',
        hands: { p1: florHand, p2: [] },
        envido: {
          isResolved: false,
          history: ['envido'],
          currentCall: 'envido',
          caller: 'p2',
          challengedPlayer: 'p1',
          acceptedValue: 2,
          declinedValue: 1
        }
      },
      true
    );
    const aEnvFlor = getCoachAdvice(envidoWithFlor, 'p1');
    expect(aEnvFlor?.recommendedAction).toBe('CALL_FLOR');
    assertValidCoachAdvice(envidoWithFlor, 'p1', aEnvFlor);

    // truco_pending (retruco) in trick 1 with high Envido -> CALL_ENVIDO is ILLEGAL, must NOT be recommended
    const retrucoState = makeState({
      phase: 'truco_pending',
      turn: 'p1',
      currentTrickIndex: 0,
      hands: { p1: highEnvidoHand, p2: [] },
      truco: {
        currentLevel: 'truco',
        pendingLevel: 'retruco',
        caller: 'p2',
        challengedPlayer: 'p1',
        lastAcceptedBy: 'p1'
      }
    });
    const aRetruco = getCoachAdvice(retrucoState, 'p1');
    expect(aRetruco?.recommendedAction).not.toBe('CALL_ENVIDO');
    assertValidCoachAdvice(retrucoState, 'p1', aRetruco);

    // truco_pending with empty hand (3rd card already played) still advises QUIERO/NO_QUIERO
    const emptyHandTruco = makeState({
      phase: 'truco_pending',
      turn: 'p1',
      currentTrickIndex: 2,
      hands: { p1: [], p2: [] },
      truco: {
        currentLevel: 'none',
        pendingLevel: 'truco',
        caller: 'p2',
        challengedPlayer: 'p1',
        lastAcceptedBy: null
      }
    });
    const aEmpty = getCoachAdvice(emptyHandTruco, 'p1');
    expect(aEmpty?.recommendedAction).toBe('QUIERO');
    assertValidCoachAdvice(emptyHandTruco, 'p1', aEmpty);

    // envido_pending after envido + real_envido: high tanto (33) cannot suggest CALL_REAL_ENVIDO
    const envidoThenReal = makeState({
      phase: 'envido_pending',
      turn: 'p1',
      hands: { p1: highEnvidoHand, p2: [] },
      envido: {
        isResolved: false,
        history: ['envido', 'real_envido'],
        currentCall: 'real_envido',
        caller: 'p2',
        challengedPlayer: 'p1',
        acceptedValue: 5,
        declinedValue: 2
      }
    });
    const aReal = getCoachAdvice(envidoThenReal, 'p1');
    expect(aReal?.recommendedAction).toBe('QUIERO');
    assertValidCoachAdvice(envidoThenReal, 'p1', aReal);
  });

  it('handles sanitized opponent Carta tapada without bogus labels and spends lowest card', () => {
    const myHand = [makeCard('espada', 1, 14), makeCard('copa', 4, 1)];
    const coveredCard: Card = {
      id: 'hidden_covered_t2_0',
      suit: 'hidden' as Suit,
      value: 0 as Card['value'],
      rank: 0,
      envidoValue: -1,
      isCovered: true
    };
    const state = makeState({
      phase: 'waiting_action',
      turn: 'p1',
      currentTrickIndex: 1,
      hands: { p1: myHand, p2: [] },
      envido: {
        isResolved: true,
        history: [],
        currentCall: null,
        caller: null,
        challengedPlayer: null,
        acceptedValue: 0,
        declinedValue: 0
      },
      tricks: [
        { number: 1, cards: [], winner: 'p2' },
        { number: 2, cards: [{ player: 'p2', card: coveredCard, isCovered: true }], winner: undefined },
        { number: 3, cards: [], winner: undefined }
      ]
    });

    const advice = getCoachAdvice(state, 'p1');
    expect(advice).not.toBeNull();
    expect(advice?.recommendedCardId).toBe('copa_4');
    expect(`${advice?.title} ${advice?.explanation}`.toLowerCase()).toContain('carta tapada');
    assertValidCoachAdvice(state, 'p1', advice);
  });

  it('maintains legal-action and CONTEXT.md vocabulary invariants across phases', () => {
    const scenarios: Array<{ state: GameState; player: 'p1' | 'p2' }> = [
      // waiting_action trick 0 with high envido
      {
        player: 'p1',
        state: makeState({
          turn: 'p1',
          hands: { p1: [makeCard('oro', 7, 11), makeCard('oro', 6, 3), makeCard('basto', 1, 13)], p2: [] }
        })
      },
      // waiting_action trick 0 with Flor
      {
        player: 'p1',
        state: makeState(
          {
            turn: 'p1',
            hands: { p1: [makeCard('basto', 7, 4), makeCard('basto', 6, 3), makeCard('basto', 5, 2)], p2: [] }
          },
          true
        )
      },
      // waiting_action trick 0 responding to opponent card
      {
        player: 'p1',
        state: makeState({
          turn: 'p1',
          hands: { p1: [makeCard('espada', 7, 12), makeCard('copa', 4, 1)], p2: [] },
          envido: {
            isResolved: true,
            history: [],
            currentCall: null,
            caller: null,
            challengedPlayer: null,
            acceptedValue: 0,
            declinedValue: 0
          },
          tricks: [
            { number: 1, cards: [{ player: 'p2', card: makeCard('oro', 7, 11) }], winner: undefined },
            { number: 2, cards: [], winner: undefined },
            { number: 3, cards: [], winner: undefined }
          ]
        })
      },
      // waiting_action trick 1 leading after winning trick 0
      {
        player: 'p1',
        state: makeState({
          turn: 'p1',
          currentTrickIndex: 1,
          hands: { p1: [makeCard('espada', 1, 14), makeCard('copa', 5, 2)], p2: [] },
          envido: {
            isResolved: true,
            history: [],
            currentCall: null,
            caller: null,
            challengedPlayer: null,
            acceptedValue: 0,
            declinedValue: 0
          },
          tricks: [
            { number: 1, cards: [], winner: 'p1' },
            { number: 2, cards: [], winner: undefined },
            { number: 3, cards: [], winner: undefined }
          ]
        })
      },
      // waiting_action trick 2 leading
      {
        player: 'p1',
        state: makeState({
          turn: 'p1',
          currentTrickIndex: 2,
          hands: { p1: [makeCard('copa', 12, 7)], p2: [] },
          envido: {
            isResolved: true,
            history: [],
            currentCall: null,
            caller: null,
            challengedPlayer: null,
            acceptedValue: 0,
            declinedValue: 0
          },
          tricks: [
            { number: 1, cards: [], winner: 'p1' },
            { number: 2, cards: [], winner: 'p2' },
            { number: 3, cards: [], winner: undefined }
          ]
        })
      }
    ];

    for (const { state, player } of scenarios) {
      const advice = getCoachAdvice(state, player);
      expect(advice).not.toBeNull();
      assertValidCoachAdvice(state, player, advice);
    }
  });
});
