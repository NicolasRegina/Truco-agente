import { describe, it, expect } from 'vitest';
import { createCard } from '../src/card';
import { applyAction, createInitialGameState } from '../src/trucoStateMachine';
import { chooseBotAction } from '../src/ai/botStrategy';
import { estimateEnvidoOdds } from '../src/ai/envidoEstimator';
import { makeSeededRng } from './helpers/rng';

describe('AI Logic: Deterministic RNG, Monte Carlo Conditioning & Flor/Trick-3', () => {
  it('conditions estimateEnvidoOdds ON uncovered opponent cards and handles 3 visible cards deterministically', () => {
    const myCards = [createCard(7, 'copa'), createCard(5, 'copa'), createCard(1, 'oro')]; // 32

    // With 3 exact visible opponent cards (33 > 32) -> guaranteed loss (0.0)
    const opp33 = [createCard(7, 'espada'), createCard(6, 'espada'), createCard(4, 'basto')];
    const exactLoss = estimateEnvidoOdds(myCards, opp33, true, makeSeededRng(42));
    expect(exactLoss.myValue).toBe(32);
    expect(exactLoss.winProbability).toBe(0);
    expect(exactLoss.lossProbability).toBe(1);
    expect(exactLoss.tieProbability).toBe(0);

    // With 3 exact visible opponent cards (25 < 32) -> guaranteed win (1.0)
    const opp25 = [createCard(5, 'espada'), createCard(10, 'espada'), createCard(4, 'basto')];
    const exactWin = estimateEnvidoOdds(myCards, opp25, false, makeSeededRng(42));
    expect(exactWin.winProbability).toBe(1);
    expect(exactWin.lossProbability).toBe(0);

    // Conditioned on opponent already playing 7_espada + 6_espada (already 33!) -> guaranteed loss
    const oppPartial33 = [createCard(7, 'espada'), createCard(6, 'espada')];
    const partialLoss = estimateEnvidoOdds(myCards, oppPartial33, true, makeSeededRng(99));
    expect(partialLoss.winProbability).toBe(0);
  });

  it('ignores covered cards in estimateEnvidoOdds and produces reproducible results with seeded rng', () => {
    const myCards = [createCard(7, 'copa'), createCard(5, 'copa'), createCard(1, 'oro')]; // 32
    const coveredOppCards = [
      { ...createCard(7, 'espada'), isCovered: true },
      { ...createCard(6, 'espada'), isCovered: true }
    ];

    // If covered cards were inspected, winProbability would be 0.0; ignoring them yields high winProbability!
    const r1 = estimateEnvidoOdds(myCards, coveredOppCards, true, makeSeededRng(1234));
    const r2 = estimateEnvidoOdds(myCards, coveredOppCards, true, makeSeededRng(1234));
    expect(r1).toEqual(r2);
    expect(r1.winProbability).toBeGreaterThan(0.8);
  });

  it('does not hang when fewer than 3 unknown cards remain in deck', () => {
    const almostAllCards = [
      createCard(1, 'espada'), createCard(2, 'espada'), createCard(3, 'espada'),
      createCard(4, 'espada'), createCard(5, 'espada'), createCard(6, 'espada'),
      createCard(7, 'espada'), createCard(10, 'espada'), createCard(11, 'espada'),
      createCard(12, 'espada'), createCard(1, 'basto'), createCard(2, 'basto'),
      createCard(3, 'basto'), createCard(4, 'basto'), createCard(5, 'basto'),
      createCard(6, 'basto'), createCard(7, 'basto'), createCard(10, 'basto'),
      createCard(11, 'basto'), createCard(12, 'basto'), createCard(1, 'oro'),
      createCard(2, 'oro'), createCard(3, 'oro'), createCard(4, 'oro'),
      createCard(5, 'oro'), createCard(6, 'oro'), createCard(7, 'oro'),
      createCard(10, 'oro'), createCard(11, 'oro'), createCard(12, 'oro'),
      createCard(1, 'copa'), createCard(2, 'copa'), createCard(3, 'copa'),
      createCard(4, 'copa'), createCard(5, 'copa'), createCard(6, 'copa'),
      createCard(7, 'copa'), createCard(10, 'copa'), createCard(11, 'copa')
    ]; // 39 known cards -> only 1 unknown card left!
    const res = estimateEnvidoOdds(almostAllCards, [], true, makeSeededRng(7));
    expect(res.winProbability + res.lossProbability).toBeCloseTo(1, 5);
  });

  it('does not fold in truco_pending during trick 3 when bot already played 1 de Espada (empty hand)', () => {
    const uniqueDeck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),  // T1: p2 wins
      createCard(2, 'basto'), createCard(4, 'oro'),    // T2: p1 wins
      createCard(1, 'espada'), createCard(7, 'oro')    // T3: p1 leads 1_espada -> empty hand!
    ];

    let state = createInitialGameState({ maxScore: 30, withFlor: false }, uniqueDeck);
    // T1: p2 wins
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    // T2: p1 wins (p2 leads 4_oro, p1 plays 2_basto)
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    // T3: p1 leads 1_espada (now p1 hand is [])
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    expect(state.hands.p1).toHaveLength(0);
    // p2 calls Truco before answering T3
    state = applyAction(state, { type: 'CALL_TRUCO', player: 'p2' });
    expect(state.phase).toBe('truco_pending');
    expect(state.turn).toBe('p1');

    const action = chooseBotAction(state, 'p1', { difficulty: 'facil', rng: makeSeededRng(1) });
    expect(action.type).not.toBe('NO_QUIERO');
    expect(['QUIERO', 'CALL_RETRUCO']).toContain(action.type);
  });

  it('sings CALL_FLOR over pending Envido and pending Truco', () => {
    const florDeck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),
      createCard(5, 'oro'), createCard(6, 'espada'),
      createCard(6, 'basto'), createCard(5, 'espada')
    ];

    // envido_pending
    let sEnvido = createInitialGameState({ maxScore: 30, withFlor: true }, florDeck);
    sEnvido = applyAction(sEnvido, { type: 'CALL_ENVIDO', player: 'p1' });
    expect(chooseBotAction(sEnvido, 'p2', { difficulty: 'medio', rng: makeSeededRng(1) }).type).toBe('CALL_FLOR');

    // truco_pending
    let sTruco = createInitialGameState({ maxScore: 30, withFlor: true }, florDeck);
    sTruco = applyAction(sTruco, { type: 'CALL_TRUCO', player: 'p1' });
    expect(chooseBotAction(sTruco, 'p2', { difficulty: 'dificil', rng: makeSeededRng(1) }).type).toBe('CALL_FLOR');
  });

  it('evaluates Flor value in flor_pending (escalates high Flor, declines weak Flor vs Contraflor al Resto)', () => {
    // High Flor (p2 has 7+6+4+20 = 37)
    const highFlorDeck = () => [
      createCard(10, 'oro'), createCard(7, 'espada'),
      createCard(11, 'oro'), createCard(6, 'espada'),
      createCard(1, 'oro'), createCard(4, 'espada')
    ];
    let sHigh = createInitialGameState({ maxScore: 30, withFlor: true }, highFlorDeck);
    sHigh = applyAction(sHigh, { type: 'CALL_FLOR', player: 'p1' });
    const highAction = chooseBotAction(sHigh, 'p2', { difficulty: 'dificil', rng: makeSeededRng(5) });
    expect(['CALL_CONTRAFLOR', 'CALL_CONTRAFLOR_AL_RESTO']).toContain(highAction.type);

    // Weak Flor (p2 has 10+11+1+20 = 21) facing Contraflor al Resto
    const weakFlorDeck = () => [
      createCard(7, 'espada'), createCard(10, 'oro'),
      createCard(6, 'espada'), createCard(11, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];
    let sWeak = createInitialGameState({ maxScore: 30, withFlor: true }, weakFlorDeck);
    sWeak = applyAction(sWeak, { type: 'CALL_FLOR', player: 'p1' });
    sWeak = applyAction(sWeak, { type: 'CALL_CONTRAFLOR', player: 'p2' });
    sWeak = applyAction(sWeak, { type: 'CALL_CONTRAFLOR_AL_RESTO', player: 'p1' });
    const weakAction = chooseBotAction(sWeak, 'p2', { difficulty: 'medio', bluffRate: 0, rng: makeSeededRng(5) });
    expect(weakAction.type).toBe('NO_QUIERO');
  });

  it('plays lowest card against a covered opponent card without inspecting its real rank', () => {
    const deck = () => [
      createCard(1, 'espada'), createCard(4, 'copa'),
      createCard(1, 'basto'), createCard(7, 'espada'), // p2 has 7_espada & 1_oro left
      createCard(7, 'oro'), createCard(1, 'oro')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    // Play trick 1 so covered cards are allowed in trick 2
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    // p1 plays 1_basto COVERED in trick 2
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0], isCovered: true });
    expect(state.tricks[1].cards[0].isCovered).toBe(true);

    // p2 holds 7_espada (12) and 1_oro (8); against a covered card it should play lowest (1_oro)
    const action = chooseBotAction(state, 'p2', { difficulty: 'dificil', bluffRate: 0, rng: () => 0.99 });
    expect(action.type).toBe('PLAY_CARD');
    expect(action.card?.id).toBe('1_oro');
  });

  it('produces identical decisions across runs with the same seeded rng', () => {
    const state = createInitialGameState({ maxScore: 30, withFlor: false });
    const a1 = chooseBotAction(state, 'p1', { difficulty: 'dificil', rng: makeSeededRng(2026) });
    const a2 = chooseBotAction(state, 'p1', { difficulty: 'dificil', rng: makeSeededRng(2026) });
    expect(a1).toEqual(a2);
  });

  it('terminates in estimateEnvidoOdds even with constant RNG stubs when drawCount >= 2', () => {
    const myCards = [createCard(7, 'copa'), createCard(5, 'copa'), createCard(1, 'oro')];
    for (const stub of [() => 0, () => 0.99, () => 1]) {
      const res = estimateEnvidoOdds(myCards, [], true, stub);
      expect(res.myValue).toBe(32);
      expect(res.winProbability + res.lossProbability).toBeCloseTo(1, 5);
    }
  });

  it('calls Envido-Envido (CALL_ENVIDO) in envido_pending on a 28-point hand', () => {
    const envido28Deck = () => [
      createCard(4, 'copa'), createCard(6, 'espada'),
      createCard(5, 'oro'), createCard(2, 'espada'),
      createCard(1, 'basto'), createCard(1, 'oro')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, envido28Deck);
    state = applyAction(state, { type: 'CALL_ENVIDO', player: 'p1' });

    const medioAction = chooseBotAction(state, 'p2', { difficulty: 'medio', bluffRate: 0, rng: makeSeededRng(3) });
    const dificilAction = chooseBotAction(state, 'p2', { difficulty: 'dificil', bluffRate: 0, rng: makeSeededRng(3) });
    expect(medioAction.type).toBe('CALL_ENVIDO');
    expect(dificilAction.type).toBe('CALL_ENVIDO');
  });

  it('treats bot own covered card in trick 3 as rank 0 when facing pending Truco', () => {
    const deck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),  // T1: p2 wins
      createCard(2, 'basto'), createCard(4, 'oro'),    // T2: p1 wins
      createCard(1, 'espada'), createCard(7, 'oro')    // T3: p1 plays 1_espada COVERED -> effective rank 0!
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    // T1: p2 wins
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    // T2: p1 wins
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    // T3: p1 plays 1_espada COVERED (hand is now empty, played card has effective rank 0)
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0], isCovered: true });
    expect(state.hands.p1).toHaveLength(0);
    // p2 calls Truco
    state = applyAction(state, { type: 'CALL_TRUCO', player: 'p2' });

    const action = chooseBotAction(state, 'p1', { difficulty: 'facil', bluffRate: 0, rng: makeSeededRng(1) });
    expect(action.type).toBe('NO_QUIERO');
  });

  it('recognizes guaranteed hand win for Pie in trick 2 after trick 1 Parda', () => {
    const lowWinDeck = () => [
      createCard(3, 'oro'), createCard(3, 'copa'),     // T1: Parda
      createCard(4, 'basto'), createCard(5, 'oro'),    // T2: p1 plays 4_basto (1), p2 holds 5_oro (2)
      createCard(5, 'copa'), createCard(4, 'oro')
    ];
    let sLow = createInitialGameState({ maxScore: 30, withFlor: false }, lowWinDeck);
    // T1: Parda
    sLow = applyAction(sLow, { type: 'PLAY_CARD', player: 'p1', card: sLow.hands.p1[0] });
    sLow = applyAction(sLow, { type: 'PLAY_CARD', player: 'p2', card: sLow.hands.p2[0] });
    expect(sLow.tricks[0].winner).toBe('parda');
    // T2: p1 leads 4_basto -> p2 calls Truco -> p1 escalates Retruco -> p2 faces truco_pending with guaranteed win!
    sLow = applyAction(sLow, { type: 'PLAY_CARD', player: 'p1', card: sLow.hands.p1[0] });
    sLow = applyAction(sLow, { type: 'CALL_TRUCO', player: 'p2' });
    sLow = applyAction(sLow, { type: 'CALL_RETRUCO', player: 'p1' });
    expect(sLow.phase).toBe('truco_pending');
    expect(sLow.turn).toBe('p2');
    // On 'facil' (strictly requires maxRank >= 13 for retruco without guaranteedHandWin), Pie would fold 5_oro (rank 2)!
    const pieAction = chooseBotAction(sLow, 'p2', { difficulty: 'facil', bluffRate: 0, rng: makeSeededRng(1) });
    expect(pieAction.type).toBe('QUIERO');
  });
});
