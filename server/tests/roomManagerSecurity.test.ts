import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { GameAction, Card } from '@truco/core';
import { RoomManager } from '../src/roomManager';
import { setupSocketHandler } from '../src/socketHandler';

class MockWebSocket extends EventEmitter {
  public readyState = 1; // OPEN
  public sent: any[] = [];
  public closedWith: { code?: number; reason?: string } | null = null;
  public currentRoomId?: string;
  public currentRole?: string;

  public send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  public close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    this.readyState = 3; // CLOSED
  }

  public emitClientMessage(msg: any) {
    this.emit('message', JSON.stringify(msg));
  }

  public lastMessageOfType(type: string) {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      if (this.sent[i].type === type) return this.sent[i];
    }
    return undefined;
  }

  public messagesOfType(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

function asWs(mock: MockWebSocket): WebSocket {
  return mock as unknown as WebSocket;
}

function setupActiveMatch(roomManager: RoomManager, config = { maxScore: 30 as 15 | 30, withFlor: false }) {
  const p1 = new MockWebSocket();
  const p2 = new MockWebSocket();
  setupSocketHandler(asWs(p1), roomManager);
  setupSocketHandler(asWs(p2), roomManager);

  const { room, token: p1Token } = roomManager.createRoom('Ana', config, asWs(p1));
  const joinRes = roomManager.joinRoom(room.id, 'Luis', asWs(p2))!;
  roomManager.broadcastState(room);

  return { room, p1, p2, p1Token, p2Token: joinRes.token };
}

function advanceToBaza2(roomManager: RoomManager, roomId: string) {
  const room = roomManager.getRoom(roomId)!;
  const firstTurn = room.gameState!.turn;
  const firstCard = room.gameState!.hands[firstTurn][0];
  expect(roomManager.executeAction(roomId, firstTurn, { type: 'PLAY_CARD', player: firstTurn, card: firstCard }).success).toBe(true);

  const secondTurn = room.gameState!.turn;
  const secondCard = room.gameState!.hands[secondTurn][0];
  expect(roomManager.executeAction(roomId, secondTurn, { type: 'PLAY_CARD', player: secondTurn, card: secondCard }).success).toBe(true);

  expect(room.gameState!.currentTrickIndex).toBe(1);
}

describe('RoomManager security & strict validation (#9)', () => {
  let roomManager: RoomManager;

  beforeEach(() => {
    roomManager = new RoomManager();
  });

  afterEach(() => {
    roomManager.destroy();
    vi.useRealTimers();
  });

  describe('Slice 1: strict isValidAction validation and explicit ERROR responses', () => {
    it('rejects playing a card that does not belong to the player hand without mutating state', () => {
      const { room, p1, p2 } = setupActiveMatch(roomManager);
      const foreignCard: Card = room.gameState!.hands.p2[0];
      const beforeStates = p2.messagesOfType('GAME_STATE').length;
      const beforeHandCount = room.gameState!.hands.p1.length;

      const res = roomManager.executeAction(room.id, 'p1', {
        type: 'PLAY_CARD',
        player: 'p1',
        card: foreignCard
      });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/carta/i);
      expect(room.gameState!.hands.p1).toHaveLength(beforeHandCount);

      // Via WebSocket GAME_ACTION
      p1.emitClientMessage({
        type: 'GAME_ACTION',
        payload: { action: { type: 'PLAY_CARD', player: 'p1', card: foreignCard } }
      });
      const errMsg = p1.lastMessageOfType('ERROR');
      expect(errMsg).toBeDefined();
      expect(errMsg.payload.message).toMatch(/carta/i);
      expect(p2.messagesOfType('GAME_STATE')).toHaveLength(beforeStates);
    });

    it('rejects Carta tapada in 1st Baza before Envido/Flor are resolved, and allows it in 2nd Baza', () => {
      const { room, p1 } = setupActiveMatch(roomManager, { maxScore: 30, withFlor: true });
      const card = room.gameState!.hands.p1[0];

      const res = roomManager.executeAction(room.id, 'p1', {
        type: 'PLAY_CARD',
        player: 'p1',
        card,
        isCovered: true
      });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/tapada/i);
      expect(room.gameState!.playedCards.p1).toHaveLength(0);

      // Via WebSocket
      p1.emitClientMessage({
        type: 'GAME_ACTION',
        payload: { action: { type: 'PLAY_CARD', player: 'p1', card, isCovered: true } }
      });
      expect(p1.lastMessageOfType('ERROR')?.payload.message).toMatch(/tapada/i);

      // Advance to 2nd Baza and play covered -> must succeed
      advanceToBaza2(roomManager, room.id);
      const leader = room.gameState!.turn;
      const leaderCard = room.gameState!.hands[leader][0];
      const ok = roomManager.executeAction(room.id, leader, {
        type: 'PLAY_CARD',
        player: leader,
        card: leaderCard,
        isCovered: true
      });
      expect(ok.success).toBe(true);
      expect(room.gameState!.playedCards[leader][1].isCovered).toBe(true);
    });

    it('allows Carta tapada in 1st Baza once Envido is resolved (without Flor)', () => {
      const { room } = setupActiveMatch(roomManager, { maxScore: 30, withFlor: false });
      expect(roomManager.executeAction(room.id, 'p1', { type: 'CALL_ENVIDO', player: 'p1' }).success).toBe(true);
      expect(roomManager.executeAction(room.id, 'p2', { type: 'NO_QUIERO', player: 'p2' }).success).toBe(true);
      expect(room.gameState!.envido.isResolved).toBe(true);

      const p1Card = room.gameState!.hands.p1[0];
      const res = roomManager.executeAction(room.id, 'p1', {
        type: 'PLAY_CARD',
        player: 'p1',
        card: p1Card,
        isCovered: true
      });
      expect(res.success).toBe(true);
    });

    it('rejects out-of-turn actions and actions during hand_ended / match_ended', () => {
      const { room } = setupActiveMatch(roomManager);
      const outOfTurn = roomManager.executeAction(room.id, 'p2', {
        type: 'PLAY_CARD',
        player: 'p2',
        card: room.gameState!.hands.p2[0]
      });
      expect(outOfTurn.success).toBe(false);
      expect(outOfTurn.error).toMatch(/turno/i);

      // Foreign card played covered in 1st Baza reports card error, not covered-card error
      const foreignCard = room.gameState!.hands.p2[0];
      const foreignCovered = roomManager.executeAction(room.id, 'p1', {
        type: 'PLAY_CARD',
        player: 'p1',
        card: foreignCard,
        isCovered: true
      });
      expect(foreignCovered.success).toBe(false);
      expect(foreignCovered.error).toMatch(/carta/i);

      // Irse al mazo -> hand_ended
      expect(roomManager.executeAction(room.id, 'p1', { type: 'IRSE_AL_MAZO', player: 'p1' }).success).toBe(true);
      expect(room.gameState!.phase).toBe('hand_ended');

      const afterHandEnd = roomManager.executeAction(room.id, 'p2', { type: 'CALL_TRUCO', player: 'p2' });
      expect(afterHandEnd.success).toBe(false);
      expect(afterHandEnd.error).toMatch(/finaliz/i);

      // Irse de la sala -> match_ended
      room.gameState!.phase = 'match_ended';
      room.gameState!.matchWinner = 'p2';
      const afterMatchEnd = roomManager.executeAction(room.id, 'p2', { type: 'CALL_TRUCO', player: 'p2' });
      expect(afterMatchEnd.success).toBe(false);
      expect(afterMatchEnd.error).toMatch(/finaliz/i);
    });

    it('ignores spoofed action.player on executeAction and WS GAME_ACTION', () => {
      const { room, p2 } = setupActiveMatch(roomManager);
      const spoofedAction: GameAction = {
        type: 'IRSE_AL_MAZO',
        player: 'p1'
      };
      // p2 tries to irse al mazo as p1
      const res = roomManager.executeAction(room.id, 'p2', spoofedAction);
      expect(res.success).toBe(false);
      expect(room.gameState!.phase).toBe('waiting_action');

      p2.emitClientMessage({
        type: 'GAME_ACTION',
        payload: { action: spoofedAction }
      });
      expect(p2.lastMessageOfType('ERROR')).toBeDefined();
      expect(room.gameState!.phase).toBe('waiting_action');
    });
  });

  describe('Slice 2: masking Carta tapada and unplayed opponent cards', () => {
    it('masks opponent Carta tapada in playedCards and tricks[].cards while keeping owner view intact', () => {
      const { room, p1, p2 } = setupActiveMatch(roomManager);
      advanceToBaza2(roomManager, room.id);

      const leader = room.gameState!.turn;
      const viewer = leader === 'p1' ? 'p2' : 'p1';
      const leaderWs = leader === 'p1' ? p1 : p2;
      const viewerWs = viewer === 'p1' ? p1 : p2;
      const realCard = room.gameState!.hands[leader][0];

      expect(
        roomManager.executeAction(room.id, leader, {
          type: 'PLAY_CARD',
          player: leader,
          card: realCard,
          isCovered: true
        }).success
      ).toBe(true);

      const viewerState = viewerWs.lastMessageOfType('GAME_STATE').payload;
      const ownerState = leaderWs.lastMessageOfType('GAME_STATE').payload;

      const viewerPlayed = viewerState.playedCards[leader][1];
      expect(viewerPlayed.isCovered).toBe(true);
      expect(viewerPlayed.id).toMatch(/^hidden_covered_/);
      expect(viewerPlayed.id).not.toBe(realCard.id);
      expect(viewerPlayed.suit).not.toBe(realCard.suit);
      expect(viewerPlayed.value).not.toBe(realCard.value);
      expect(viewerPlayed.rank).not.toBe(realCard.rank);
      expect(viewerPlayed.envidoValue).not.toBe(realCard.envidoValue);

      const viewerTrickCard = viewerState.tricks[1].cards[0];
      expect(viewerTrickCard.isCovered).toBe(true);
      expect(viewerTrickCard.card.isCovered).toBe(true);
      expect(viewerTrickCard.card.id).toMatch(/^hidden_covered_/);
      expect(viewerTrickCard.card.id).not.toBe(realCard.id);
      expect(viewerTrickCard.card.suit).not.toBe(realCard.suit);
      expect(viewerTrickCard.card.value).not.toBe(realCard.value);
      expect(viewerTrickCard.card.rank).not.toBe(realCard.rank);
      expect(viewerTrickCard.card.envidoValue).not.toBe(realCard.envidoValue);

      // Owner keeps seeing their own covered card identity
      const ownerPlayed = ownerState.playedCards[leader][1];
      expect(ownerPlayed.isCovered).toBe(true);
      expect(ownerPlayed.id).toBe(realCard.id);
      expect(ownerState.tricks[1].cards[0].card.id).toBe(realCard.id);
    });

    it('keeps opponent Carta tapada and unplayed hands masked in hand_ended and match_ended', () => {
      const { room } = setupActiveMatch(roomManager);
      advanceToBaza2(roomManager, room.id);

      const leader = room.gameState!.turn;
      const viewer = leader === 'p1' ? 'p2' : 'p1';
      const coveredCard = room.gameState!.hands[leader][0];
      const unplayedCard = room.gameState!.hands[leader][1];

      expect(
        roomManager.executeAction(room.id, leader, {
          type: 'PLAY_CARD',
          player: leader,
          card: coveredCard,
          isCovered: true
        }).success
      ).toBe(true);

      // Viewer chooses irse al mazo -> hand_ended
      expect(roomManager.executeAction(room.id, viewer, { type: 'IRSE_AL_MAZO', player: viewer }).success).toBe(true);
      expect(room.gameState!.phase).toBe('hand_ended');

      const handEndedView = roomManager.sanitizeStateForPlayer(room.gameState!, viewer);
      expect(handEndedView.hands[leader]).toHaveLength(1);
      expect(handEndedView.hands[leader][0].id).toMatch(/^hidden_card_/);
      expect(handEndedView.hands[leader][0].id).not.toBe(unplayedCard.id);
      expect(handEndedView.playedCards[leader][1].id).toMatch(/^hidden_covered_/);
      expect(handEndedView.playedCards[leader][1].isCovered).toBe(true);
      expect(handEndedView.tricks[1].cards[0].card.id).toMatch(/^hidden_covered_/);
      expect(handEndedView.tricks[1].cards[0].card.isCovered).toBe(true);

      // Force match_ended state check
      room.gameState!.phase = 'match_ended';
      room.gameState!.matchWinner = leader;
      const matchEndedView = roomManager.sanitizeStateForPlayer(room.gameState!, viewer);
      expect(matchEndedView.hands[leader][0].id).toMatch(/^hidden_card_/);
      expect(matchEndedView.playedCards[leader][1].id).toMatch(/^hidden_covered_/);
      expect(matchEndedView.tricks[1].cards[0].card.id).toMatch(/^hidden_covered_/);

      // Owner still sees their own unplayed card
      const ownerMatchEndedView = roomManager.sanitizeStateForPlayer(room.gameState!, leader);
      expect(ownerMatchEndedView.hands[leader][0].id).toBe(unplayedCard.id);
    });
  });

  describe('Slice 3: stale socket detachment and active-socket verification', () => {
    it('detaches and closes previous socket on reconnect so it cannot act, chat, or disconnect the new socket', () => {
      const { room, p1: oldP1, p2, p1Token } = setupActiveMatch(roomManager);
      const newP1 = new MockWebSocket();
      setupSocketHandler(asWs(newP1), roomManager);

      const reconnected = roomManager.reconnect(room.id, 'p1', p1Token, asWs(newP1));
      expect(reconnected).not.toBeNull();

      // Previous socket closed and detached
      expect(oldP1.closedWith).not.toBeNull();
      expect(roomManager.getSessionBySocket(asWs(oldP1))).toBeNull();
      expect(roomManager.getSessionBySocket(asWs(newP1))?.role).toBe('p1');

      // Stale socket cannot play or chat
      const beforeChat = p2.messagesOfType('CHAT_BROADCAST').length;
      oldP1.emitClientMessage({
        type: 'GAME_ACTION',
        payload: { action: { type: 'IRSE_AL_MAZO', player: 'p1' } }
      });
      oldP1.emitClientMessage({
        type: 'CHAT_MESSAGE',
        payload: { text: 'Mensaje fantasma' }
      });
      expect(oldP1.readyState).toBe(3);
      expect(room.gameState!.phase).toBe('waiting_action');
      expect(p2.messagesOfType('CHAT_BROADCAST')).toHaveLength(beforeChat);

      // Late close event from old socket must NOT disconnect new socket
      const beforeDisconnectMsgs = p2.messagesOfType('PLAYER_DISCONNECTED').length;
      oldP1.emit('close');
      expect(room.p1.connected).toBe(true);
      expect(room.p1.socket).toBe(asWs(newP1));
      expect(p2.messagesOfType('PLAYER_DISCONNECTED')).toHaveLength(beforeDisconnectMsgs);

      // New socket can act normally
      const p1Card = room.gameState!.hands.p1[0];
      expect(roomManager.executeAction(room.id, 'p1', { type: 'PLAY_CARD', player: 'p1', card: p1Card }).success).toBe(true);
    });

    it('detaches socket on leaveRoom so it cannot act or send chat afterward', () => {
      const { room, p1, p2 } = setupActiveMatch(roomManager);

      expect(roomManager.leaveRoom(asWs(p1)).success).toBe(true);
      expect(roomManager.getSessionBySocket(asWs(p1))).toBeNull();

      const beforeChat = p2.messagesOfType('CHAT_BROADCAST').length;
      p1.emitClientMessage({ type: 'CHAT_MESSAGE', payload: { text: 'Ya me fui' } });
      p1.emitClientMessage({
        type: 'GAME_ACTION',
        payload: { action: { type: 'CALL_TRUCO', player: 'p1' } }
      });
      expect(p2.messagesOfType('CHAT_BROADCAST')).toHaveLength(beforeChat);
      expect(p1.lastMessageOfType('ERROR')?.payload.message).toMatch(/sala activa/i);
      expect(room.gameState!.matchWinner).toBe('p2');
    });
  });

  describe('Slice 4: canonical 15s disconnect grace, abandonment, and match_ended TTL', () => {
    it('notifies 15s grace on Desconexión, cancels forfeit on reconnect, and forfeits at 15s otherwise', () => {
      vi.useFakeTimers();
      const rm = new RoomManager();
      try {
        const { room, p1, p2, p1Token } = setupActiveMatch(rm);

        // First disconnect -> reconnect at 14.9s cancels forfeit
        rm.handleDisconnect(asWs(p1));
        expect(p2.lastMessageOfType('PLAYER_DISCONNECTED')?.payload.graceSeconds).toBe(15);

        vi.advanceTimersByTime(14900);
        expect(room.gameState!.matchWinner).toBeNull();

        const p1Back = new MockWebSocket();
        setupSocketHandler(asWs(p1Back), rm);
        expect(rm.reconnect(room.id, 'p1', p1Token, asWs(p1Back))).not.toBeNull();
        expect(p2.lastMessageOfType('PLAYER_RECONNECTED')).toBeDefined();

        vi.advanceTimersByTime(5000);
        expect(room.gameState!.matchWinner).toBeNull();

        // Second disconnect without reconnect -> forfeit at exactly 15s
        rm.handleDisconnect(asWs(p1Back));
        vi.advanceTimersByTime(14999);
        expect(room.gameState!.matchWinner).toBeNull();

        vi.advanceTimersByTime(1);
        expect(room.gameState!.phase).toBe('match_ended');
        expect(room.gameState!.matchWinner).toBe('p2');
        expect(room.gameState!.forfeitReason).toBe('disconnect');
      } finally {
        rm.destroy();
      }
    });

    it('purges room immediately when both players disconnect before forfeit fires', () => {
      vi.useFakeTimers();
      const rm = new RoomManager();
      try {
        const { room, p1, p2 } = setupActiveMatch(rm);
        expect(rm.getActiveRoomCount()).toBe(1);

        rm.handleDisconnect(asWs(p1));
        rm.handleDisconnect(asWs(p2));

        vi.advanceTimersByTime(15000);
        expect(rm.getActiveRoomCount()).toBe(0);
        expect(rm.getRoom(room.id)).toBeUndefined();
      } finally {
        rm.destroy();
      }
    });

    it('purges match_ended room immediately when the remaining connected player disconnects', () => {
      const { room, p1, p2 } = setupActiveMatch(roomManager);
      roomManager.leaveRoom(asWs(p1));
      expect(room.gameState!.phase).toBe('match_ended');
      expect(roomManager.getActiveRoomCount()).toBe(1);

      roomManager.handleDisconnect(asWs(p2));
      expect(roomManager.getActiveRoomCount()).toBe(0);
      expect(roomManager.getRoom(room.id)).toBeUndefined();
    });

    it('purges match_ended room after 5-minute TTL even while players remain connected', () => {
      vi.useFakeTimers();
      const rm = new RoomManager();
      try {
        const { room, p1 } = setupActiveMatch(rm);
        rm.leaveRoom(asWs(p1)); // p2 stays connected, match_ended
        expect(room.gameState!.phase).toBe('match_ended');
        expect(room.gameState!.forfeitReason).toBe('abandonment');
        expect(rm.getActiveRoomCount()).toBe(1);

        // At 4 minutes, room is still alive
        vi.advanceTimersByTime(4 * 60 * 1000);
        expect(rm.getActiveRoomCount()).toBe(1);

        // Past 5-minute TTL (next cleanup tick at 5 min) -> purged
        vi.advanceTimersByTime(60 * 1000);
        expect(rm.getActiveRoomCount()).toBe(0);
        expect(rm.getRoom(room.id)).toBeUndefined();
      } finally {
        rm.destroy();
      }
    });
  });
});
