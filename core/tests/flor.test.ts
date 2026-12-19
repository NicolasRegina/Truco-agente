import { describe, it, expect } from 'vitest';
import { createCard } from '../src/card';
import { calculateFlorValue, compareFlor, getFlorStakes, hasFlor } from '../src/flor';
import { applyAction, createInitialGameState, getAvailableActions } from '../src/trucoStateMachine';

describe('Flor Engine', () => {
  it('detects Flor when all 3 cards share the same suit', () => {
    const florHand = [
      createCard(7, 'espada'),
      createCard(6, 'espada'),
      createCard(1, 'espada')
    ];
    const nonFlorHand = [
      createCard(7, 'espada'),
      createCard(6, 'espada'),
      createCard(1, 'oro')
    ];

    expect(hasFlor(florHand)).toBe(true);
    expect(hasFlor(nonFlorHand)).toBe(false);
  });

  it('calculates Flor value: 20 + all 3 cards (max 38)', () => {
    const flor38 = [
      createCard(7, 'espada'),
      createCard(6, 'espada'),
      createCard(5, 'espada')
    ];
    expect(calculateFlorValue(flor38)).toBe(38);

    const flor34 = [
      createCard(7, 'espada'),
      createCard(6, 'espada'),
      createCard(1, 'espada')
    ];
    expect(calculateFlorValue(flor34)).toBe(34);

    const florFigures = [
      createCard(12, 'oro'),
      createCard(11, 'oro'),
      createCard(10, 'oro')
    ];
    expect(calculateFlorValue(florFigures)).toBe(20);
  });

  it('breaks Flor ties using Mano priority', () => {
    const florP1 = [createCard(7, 'espada'), createCard(6, 'espada'), createCard(1, 'espada')]; // 34
    const florP2 = [createCard(7, 'oro'), createCard(6, 'oro'), createCard(1, 'oro')]; // 34

    const res = compareFlor(florP1, florP2, 'p2');
    expect(res.winner).toBe('p2');
    expect(res.p1Points).toBe(34);
    expect(res.p2Points).toBe(34);
  });

  it('computes canonical increasing Flor stakes (3/4/6/Resto)', () => {
    const score = { p1: 20, p2: 18 }; // Buenas in 30-pt match -> resto = 10

    expect(getFlorStakes([], score, 30)).toEqual({ acceptedPoints: 3, declinedPoints: 3 });
    expect(getFlorStakes(['flor'], score, 30)).toEqual({ acceptedPoints: 4, declinedPoints: 3 });
    expect(getFlorStakes(['flor', 'contraflor'], score, 30)).toEqual({ acceptedPoints: 6, declinedPoints: 4 });
    expect(getFlorStakes(['flor', 'contraflor_al_resto'], score, 30)).toEqual({ acceptedPoints: 10, declinedPoints: 4 });
    expect(getFlorStakes(['flor', 'contraflor', 'contraflor_al_resto'], score, 30)).toEqual({ acceptedPoints: 10, declinedPoints: 6 });
  });

  it('handles Flor vs Flor NO_QUIERO (3 pts) and QUIERO (4 pts)', () => {
    const bothFlorDeck = () => [
      createCard(7, 'espada'), createCard(5, 'oro'),
      createCard(6, 'espada'), createCard(4, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];

    // NO_QUIERO ("Me achico") -> 3 pts
    let sDecline = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sDecline = applyAction(sDecline, { type: 'CALL_FLOR', player: 'p1' });
    expect(sDecline.phase).toBe('flor_pending');
    sDecline = applyAction(sDecline, { type: 'NO_QUIERO', player: 'p2' });
    expect(sDecline.score.p1).toBe(3);
    expect(sDecline.flor.isResolved).toBe(true);
    expect(sDecline.flor.winner).toBe('p1');
    expect(sDecline.flor.pointsAwarded).toBe(3);
    expect(sDecline.flor.currentCall).toBeNull();
    expect(sDecline.envido.isResolved).toBe(true);

    // QUIERO ("Con Flor quiero") -> 4 pts
    let sAccept = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sAccept = applyAction(sAccept, { type: 'CALL_FLOR', player: 'p1' });
    sAccept = applyAction(sAccept, { type: 'QUIERO', player: 'p2' });
    expect(sAccept.score.p1).toBe(4);
    expect(sAccept.flor.winner).toBe('p1');
    expect(sAccept.flor.pointsAwarded).toBe(4);
    expect(sAccept.flor.currentCall).toBeNull();
  });

  it('handles Contraflor (6/4) and Contraflor al Resto (Resto/4 direct or Resto/6 after Contraflor)', () => {
    const bothFlorDeck = () => [
      createCard(7, 'espada'), createCard(5, 'oro'),
      createCard(6, 'espada'), createCard(4, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];

    // Contraflor declined -> 4 pts to caller (p2)
    let sCfDecline = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sCfDecline = applyAction(sCfDecline, { type: 'CALL_FLOR', player: 'p1' });
    sCfDecline = applyAction(sCfDecline, { type: 'CALL_CONTRAFLOR', player: 'p2' });
    sCfDecline = applyAction(sCfDecline, { type: 'NO_QUIERO', player: 'p1' });
    expect(sCfDecline.score.p2).toBe(4);

    // Contraflor accepted -> 6 pts to winner (p1 has 38 vs p2 30)
    let sCfAccept = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sCfAccept = applyAction(sCfAccept, { type: 'CALL_FLOR', player: 'p1' });
    sCfAccept = applyAction(sCfAccept, { type: 'CALL_CONTRAFLOR', player: 'p2' });
    sCfAccept = applyAction(sCfAccept, { type: 'QUIERO', player: 'p1' });
    expect(sCfAccept.score.p1).toBe(6);

    // Direct Contraflor al Resto declined -> 4 pts
    let sRestoDirect = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sRestoDirect = applyAction(sRestoDirect, { type: 'CALL_FLOR', player: 'p1' });
    sRestoDirect = applyAction(sRestoDirect, { type: 'CALL_CONTRAFLOR_AL_RESTO', player: 'p2' });
    sRestoDirect = applyAction(sRestoDirect, { type: 'NO_QUIERO', player: 'p1' });
    expect(sRestoDirect.score.p2).toBe(4);

    // Contraflor -> Contraflor al Resto declined -> 6 pts
    let sRestoAfterCf = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sRestoAfterCf = applyAction(sRestoAfterCf, { type: 'CALL_FLOR', player: 'p1' });
    sRestoAfterCf = applyAction(sRestoAfterCf, { type: 'CALL_CONTRAFLOR', player: 'p2' });
    sRestoAfterCf = applyAction(sRestoAfterCf, { type: 'CALL_CONTRAFLOR_AL_RESTO', player: 'p1' });
    sRestoAfterCf = applyAction(sRestoAfterCf, { type: 'NO_QUIERO', player: 'p2' });
    expect(sRestoAfterCf.score.p1).toBe(6);
  });

  it('enforces "La Flor está primero" over pending Truco and resumes Truco after Flor resolves', () => {
    // Solo Flor over pending Truco
    const soloFlorDeck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),
      createCard(5, 'oro'), createCard(6, 'espada'),
      createCard(6, 'basto'), createCard(5, 'espada')
    ];
    let sSolo = createInitialGameState({ maxScore: 30, withFlor: true }, soloFlorDeck);
    sSolo = applyAction(sSolo, { type: 'CALL_TRUCO', player: 'p1' });
    expect(getAvailableActions(sSolo, 'p2')).toContain('CALL_FLOR');
    sSolo = applyAction(sSolo, { type: 'CALL_FLOR', player: 'p2' });
    expect(sSolo.score.p2).toBe(3);
    expect(sSolo.phase).toBe('truco_pending');
    expect(sSolo.turn).toBe('p2');

    // Both have Flor: Truco -> Flor -> Quiero -> resumes Truco!
    const bothFlorDeck = () => [
      createCard(7, 'espada'), createCard(5, 'oro'),
      createCard(6, 'espada'), createCard(4, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];
    let sBothAccept = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sBothAccept = applyAction(sBothAccept, { type: 'CALL_TRUCO', player: 'p1' });
    sBothAccept = applyAction(sBothAccept, { type: 'CALL_FLOR', player: 'p2' });
    expect(sBothAccept.phase).toBe('flor_pending');
    sBothAccept = applyAction(sBothAccept, { type: 'QUIERO', player: 'p1' });
    expect(sBothAccept.score.p1).toBe(4);
    expect(sBothAccept.phase).toBe('truco_pending');
    expect(sBothAccept.turn).toBe('p2');

    // Both have Flor: Truco -> Flor -> No Quiero -> resumes Truco!
    let sBothDecline = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sBothDecline = applyAction(sBothDecline, { type: 'CALL_TRUCO', player: 'p1' });
    sBothDecline = applyAction(sBothDecline, { type: 'CALL_FLOR', player: 'p2' });
    sBothDecline = applyAction(sBothDecline, { type: 'NO_QUIERO', player: 'p1' });
    expect(sBothDecline.score.p2).toBe(3);
    expect(sBothDecline.phase).toBe('truco_pending');
    expect(sBothDecline.turn).toBe('p2');

    // Direct Retruco in trick 1 when challenged player holds unresolved Flor -> CALL_FLOR still allowed & resumes retruco!
    const manoFlorDeck = () => [
      createCard(7, 'espada'), createCard(4, 'copa'),
      createCard(6, 'espada'), createCard(5, 'oro'),
      createCard(5, 'espada'), createCard(6, 'basto')
    ];
    let sRetrucoFlor = createInitialGameState({ maxScore: 30, withFlor: true }, manoFlorDeck);
    sRetrucoFlor = applyAction(sRetrucoFlor, { type: 'CALL_TRUCO', player: 'p1' });
    sRetrucoFlor = applyAction(sRetrucoFlor, { type: 'CALL_RETRUCO', player: 'p2' });
    expect(getAvailableActions(sRetrucoFlor, 'p1')).toContain('CALL_FLOR');
    sRetrucoFlor = applyAction(sRetrucoFlor, { type: 'CALL_FLOR', player: 'p1' });
    expect(sRetrucoFlor.score.p1).toBe(3);
    expect(sRetrucoFlor.phase).toBe('truco_pending');
    expect(sRetrucoFlor.truco.pendingLevel).toBe('retruco');
    expect(sRetrucoFlor.turn).toBe('p1');
  });

  it('awards declined Flor + hand/Truco points and ZERO Envido points when folding during flor_pending', () => {
    const bothFlorDeck = () => [
      createCard(7, 'espada'), createCard(5, 'oro'),
      createCard(6, 'espada'), createCard(4, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];

    // Direct Flor vs Flor fold: 3 Flor + 1 hand = 4 (NO Envido pt!)
    let sFold = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sFold = applyAction(sFold, { type: 'CALL_FLOR', player: 'p1' });
    sFold = applyAction(sFold, { type: 'IRSE_AL_MAZO', player: 'p2' });
    expect(sFold.score.p1).toBe(4);
    expect(sFold.flor.isResolved).toBe(true);
    expect(sFold.flor.winner).toBe('p1');
    expect(sFold.flor.pointsAwarded).toBe(3);
    expect(sFold.flor.currentCall).toBeNull();
    expect(sFold.envido.isResolved).toBe(true);
    expect(sFold.envido.currentCall).toBeNull();

    // Paused Truco + Contraflor fold: 4 Contraflor + 1 declined Truco = 5 (NO Envido pt!)
    let sPaused = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sPaused = applyAction(sPaused, { type: 'CALL_TRUCO', player: 'p1' });
    sPaused = applyAction(sPaused, { type: 'CALL_FLOR', player: 'p2' });
    sPaused = applyAction(sPaused, { type: 'CALL_CONTRAFLOR', player: 'p1' });
    sPaused = applyAction(sPaused, { type: 'IRSE_AL_MAZO', player: 'p2' });
    expect(sPaused.score.p1).toBe(5);
    expect(sPaused.flor.pointsAwarded).toBe(4);
  });

  it('clears envido.currentCall when Flor cancels pending Envido', () => {
    const florDeck = () => [
      createCard(4, 'copa'), createCard(7, 'espada'),
      createCard(5, 'oro'), createCard(6, 'espada'),
      createCard(6, 'basto'), createCard(5, 'espada')
    ];
    let state = createInitialGameState({ maxScore: 30, withFlor: true }, florDeck);
    state = applyAction(state, { type: 'CALL_ENVIDO', player: 'p1' });
    expect(state.envido.currentCall).toBe('envido');

    state = applyAction(state, { type: 'CALL_FLOR', player: 'p2' });
    expect(state.envido.isResolved).toBe(true);
    expect(state.envido.currentCall).toBeNull();
    expect(state.flor.isResolved).toBe(true);

    // Also when both players hold Flor (transitions to flor_pending)
    const bothFlorDeck = () => [
      createCard(7, 'espada'), createCard(5, 'oro'),
      createCard(6, 'espada'), createCard(4, 'oro'),
      createCard(5, 'espada'), createCard(1, 'oro')
    ];
    let sBoth = createInitialGameState({ maxScore: 30, withFlor: true }, bothFlorDeck);
    sBoth = applyAction(sBoth, { type: 'CALL_ENVIDO', player: 'p1' });
    sBoth = applyAction(sBoth, { type: 'CALL_FLOR', player: 'p2' });
    expect(sBoth.phase).toBe('flor_pending');
    expect(sBoth.envido.isResolved).toBe(true);
    expect(sBoth.envido.currentCall).toBeNull();
  });
});
