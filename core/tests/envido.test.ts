import { describe, it, expect } from 'vitest';
import { createCard } from '../src/card';
import { applyAction, createInitialGameState } from '../src/trucoStateMachine';
import {
  calculateEnvido,
  calculateFaltaEnvidoPoints,
  compareEnvido,
  getEnvidoStakes
} from '../src/envido';

describe('Envido & Falta Envido Engine', () => {
  it('calculates maximum 33 envido for 7 and 6 of same suit', () => {
    const cards = [
      createCard(7, 'espada'),
      createCard(6, 'espada'),
      createCard(1, 'basto')
    ];
    expect(calculateEnvido(cards)).toBe(33);
  });

  it('calculates 20 envido for two face cards (figures) of same suit', () => {
    const cards = [
      createCard(12, 'oro'),
      createCard(10, 'oro'),
      createCard(4, 'copa')
    ];
    expect(calculateEnvido(cards)).toBe(20);
  });

  it('calculates highest single card when all suits are distinct', () => {
    const cards = [
      createCard(7, 'copa'),
      createCard(6, 'espada'),
      createCard(1, 'basto')
    ];
    expect(calculateEnvido(cards)).toBe(7);
  });

  it('calculates 0 if all cards are figures with different suits', () => {
    const cards = [
      createCard(10, 'copa'),
      createCard(11, 'espada'),
      createCard(12, 'basto')
    ];
    expect(calculateEnvido(cards)).toBe(0);
  });

  it('guarantees max envido <= 7 when all suits are distinct (never 33)', () => {
    // 7 of espada, 6 of basto, 1 of oro (3 distinct suits)
    const cards = [
      createCard(7, 'espada'),
      createCard(6, 'basto'),
      createCard(1, 'oro')
    ];
    expect(calculateEnvido(cards)).toBe(7);
  });

  it('handles cards with missing envidoValue or partial objects safely', () => {
    const rawCards = [
      { id: '7_espada', value: 7, suit: 'espada', rank: 12 } as any,
      { id: '6_basto', value: 6, suit: 'basto', rank: 3 } as any,
      { id: '1_oro', value: 1, suit: 'oro', rank: 8 } as any
    ];
    expect(calculateEnvido(rawCards)).toBe(7);
  });

  it('correctly calculates Falta Envido in Malas vs Buenas (including boundaries)', () => {
    // 30-point match: Malas (both <= 15) awards full match (30 pts)
    expect(calculateFaltaEnvidoPoints({ p1: 10, p2: 8 }, 30)).toBe(30);
    expect(calculateFaltaEnvidoPoints({ p1: 15, p2: 15 }, 30)).toBe(30);
    expect(calculateFaltaEnvidoPoints({ p1: 0, p2: 0 }, 30)).toBe(30);

    // 30-point match: Buenas (at least one > 15) awards maxScore - leaderScore
    expect(calculateFaltaEnvidoPoints({ p1: 16, p2: 0 }, 30)).toBe(14);
    expect(calculateFaltaEnvidoPoints({ p1: 24, p2: 18 }, 30)).toBe(6);

    // 15-point match: Malas (both <= 7) vs Buenas (at least one > 7)
    expect(calculateFaltaEnvidoPoints({ p1: 7, p2: 7 }, 15)).toBe(15);
    expect(calculateFaltaEnvidoPoints({ p1: 8, p2: 0 }, 15)).toBe(7);
  });

  it('ends the match immediately when trailing player wins Falta Envido in Malas', () => {
    const deck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),
      createCard(5, 'oro'), createCard(6, 'espada'),
      createCard(1, 'basto'), createCard(1, 'oro')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    state = { ...state, score: { p1: 12, p2: 2 } }; // Both in Malas; p2 is trailing

    state = applyAction(state, { type: 'CALL_FALTA_ENVIDO', player: 'p1' });
    state = applyAction(state, { type: 'QUIERO', player: 'p2' });
    expect(state.score.p2).toBe(32);
    expect(state.phase).toBe('match_ended');
    expect(state.matchWinner).toBe('p2');
  });

  it('determines Envido winner and breaks ties with Mano', () => {
    const p1Cards = [createCard(7, 'espada'), createCard(5, 'espada'), createCard(1, 'oro')]; // 32
    const p2Cards = [createCard(6, 'copa'), createCard(5, 'copa'), createCard(1, 'basto')]; // 31

    const res1 = compareEnvido(p1Cards, p2Cards, 'p1');
    expect(res1.winner).toBe('p1');
    expect(res1.p1Points).toBe(32);
    expect(res1.p2Points).toBe(31);

    // Tie (32 vs 32)
    const p2CardsTie = [createCard(7, 'copa'), createCard(5, 'copa'), createCard(1, 'basto')]; // 32
    const resTieP1Mano = compareEnvido(p1Cards, p2CardsTie, 'p1');
    expect(resTieP1Mano.winner).toBe('p1');

    const resTieP2Mano = compareEnvido(p1Cards, p2CardsTie, 'p2');
    expect(resTieP2Mano.winner).toBe('p2');
  });

  it('correctly calculates Envido stake escalations', () => {
    const score = { p1: 5, p2: 5 };

    // Direct Envido
    const s1 = getEnvidoStakes(['envido'], score, 30);
    expect(s1.acceptedPoints).toBe(2);
    expect(s1.declinedPoints).toBe(1);

    // Envido -> Envido
    const s2 = getEnvidoStakes(['envido', 'envido'], score, 30);
    expect(s2.acceptedPoints).toBe(4);
    expect(s2.declinedPoints).toBe(2);

    // Envido -> Real Envido
    const s3 = getEnvidoStakes(['envido', 'real_envido'], score, 30);
    expect(s3.acceptedPoints).toBe(5);
    expect(s3.declinedPoints).toBe(2);

    // Envido -> Envido -> Real Envido
    const s4 = getEnvidoStakes(['envido', 'envido', 'real_envido'], score, 30);
    expect(s4.acceptedPoints).toBe(7);
    expect(s4.declinedPoints).toBe(4);
  });
});
