import { describe, it, expect } from 'vitest';
import { createCard } from '../src/card';
import { applyAction, createInitialGameState } from '../src/trucoStateMachine';

describe('Ticket 2: Turn restoration by trick leader across tricks 1-3', () => {
  it('returns turn to Pie after Pie sings solo Flor following Mano playing trick 1 card (no double-play soft-lock)', () => {
    const deck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),
      createCard(5, 'oro'), createCard(6, 'espada'),
      createCard(6, 'basto'), createCard(1, 'espada')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: true }, deck);
    // Mano (p1) plays trick 1 card
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    expect(state.turn).toBe('p2');

    // Pie (p2) sings Flor (p1 has no Flor)
    state = applyAction(state, { type: 'CALL_FLOR', player: 'p2' });
    expect(state.score.p2).toBe(3);
    expect(state.phase).toBe('waiting_action');
    expect(state.turn).toBe('p2'); // MUST be Pie, NOT Mano!

    // Pie completes trick 1 cleanly
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    expect(state.tricks[0].cards).toHaveLength(2);
    expect(state.tricks[0].winner).toBe('p2');
    expect(state.hands.p1).toHaveLength(2);
    expect(state.hands.p2).toHaveLength(2);
  });

  it('keeps turn on Pie after Pie wins trick 1, calls Truco before leading trick 2, and Mano accepts', () => {
    const deck = () => [
      createCard(4, 'copa'), createCard(1, 'espada'),
      createCard(5, 'oro'), createCard(4, 'basto'),
      createCard(6, 'basto'), createCard(7, 'oro')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    expect(state.tricks[0].winner).toBe('p2');
    expect(state.currentTrickIndex).toBe(1);
    expect(state.turn).toBe('p2');

    state = applyAction(state, { type: 'CALL_TRUCO', player: 'p2' });
    state = applyAction(state, { type: 'QUIERO', player: 'p1' });
    expect(state.phase).toBe('waiting_action');
    expect(state.turn).toBe('p2'); // Pie leads trick 2!
  });

  it('keeps turn on Mano when trick 1 is Parda and Mano calls Truco before leading trick 2', () => {
    const deck = () => [
      createCard(3, 'oro'), createCard(3, 'copa'),
      createCard(1, 'espada'), createCard(4, 'basto'),
      createCard(6, 'basto'), createCard(7, 'oro')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    expect(state.tricks[0].winner).toBe('parda');
    expect(state.turn).toBe('p1');

    state = applyAction(state, { type: 'CALL_TRUCO', player: 'p1' });
    state = applyAction(state, { type: 'QUIERO', player: 'p2' });
    expect(state.turn).toBe('p1');
  });

  it('keeps turn on trick 2 winner after Retruco/Vale Cuatro accepted before leading trick 3', () => {
    const deck = () => [
      createCard(1, 'espada'), createCard(4, 'basto'), // T1: p1 wins
      createCard(4, 'copa'), createCard(1, 'basto'),   // T2: p2 wins
      createCard(6, 'oro'), createCard(7, 'espada')    // T3: p2 leads
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: false }, deck);
    // T1
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    // T2: p1 calls truco, p2 accepts, then p2 wins T2
    state = applyAction(state, { type: 'CALL_TRUCO', player: 'p1' });
    state = applyAction(state, { type: 'QUIERO', player: 'p2' });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p1', card: state.hands.p1[0] });
    state = applyAction(state, { type: 'PLAY_CARD', player: 'p2', card: state.hands.p2[0] });
    expect(state.currentTrickIndex).toBe(2);
    expect(state.turn).toBe('p2');

    // Before leading T3, p2 calls Retruco, p1 escalates Vale Cuatro, p2 accepts
    state = applyAction(state, { type: 'CALL_RETRUCO', player: 'p2' });
    state = applyAction(state, { type: 'CALL_VALE_CUATRO', player: 'p1' });
    state = applyAction(state, { type: 'QUIERO', player: 'p2' });
    expect(state.phase).toBe('waiting_action');
    expect(state.turn).toBe('p2'); // p2 won T2, MUST lead T3!
  });
});
