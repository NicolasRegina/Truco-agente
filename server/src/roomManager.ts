import {
  applyAction,
  canPlayCovered,
  createInitialGameState,
  GameAction,
  GameState,
  isValidAction,
  MatchConfig,
  PlayerId,
  startNextHand
} from '@truco/core';
import { WebSocket } from 'ws';
import { ServerMessage } from './protocol';
import { generateRoomId as createRoomId, generateReconnectToken } from './cryptoTokens';

export interface PlayerSession {
  id: PlayerId;
  name: string;
  token: string;
  socket?: WebSocket;
  connected: boolean;
  disconnectTimeout?: NodeJS.Timeout;
}

export interface GameRoom {
  id: string;
  config: MatchConfig;
  createdAt: number;
  lastActivity: number;
  p1: PlayerSession;
  p2?: PlayerSession;
  gameState?: GameState;
  spectators: { id: string; socket: WebSocket }[];
  turnTimer?: NodeJS.Timeout;
  turnExpiresAt?: number;
  endedAt?: number;
}

const TURN_TIMEOUT_MS = 30000; // 30s per turn
export const DISCONNECT_GRACE_MS = 15000; // 15s canonical grace period for Desconexión
export const FINISHED_ROOM_TTL_MS = 5 * 60 * 1000; // 5m TTL for match_ended rooms
const ROOM_MAX_IDLE_MS = 1000 * 60 * 60; // 1 hour room GC

export interface QueuedPlayer {
  socket: WebSocket;
  playerName: string;
  config: MatchConfig;
  joinedAt: number;
}

export class RoomManager {
  private rooms: Map<string, GameRoom> = new Map();
  private matchmakingQueue: QueuedPlayer[] = [];
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    // Background garbage collection for inactive rooms
    this.cleanupInterval = setInterval(() => this.cleanupInactiveRooms(), 60000);
    this.cleanupInterval.unref();
  }

  public destroy(): void {
    clearInterval(this.cleanupInterval);
    this.closeAllRooms();
  }

  public findMatch(playerName: string, config: MatchConfig, socket: WebSocket): { matched: boolean; room?: GameRoom } {
    // Clean queue of disconnected sockets
    this.matchmakingQueue = this.matchmakingQueue.filter(
      q => q.socket.readyState === WebSocket.OPEN && q.socket !== socket
    );

    if (this.matchmakingQueue.length > 0) {
      const waiting = this.matchmakingQueue.shift()!;

      const matchConfig: MatchConfig = {
        maxScore: config.maxScore === 15 ? 15 : 30,
        withFlor: Boolean(config.withFlor),
        p1Name: waiting.playerName,
        p2Name: (playerName || 'Jugador 2').slice(0, 20),
        isPrivate: false
      };

      const { room, token: p1Token } = this.createRoom(waiting.playerName, matchConfig, waiting.socket, false);
      const joinRes = this.joinRoom(room.id, playerName, socket);

      (waiting.socket as any).currentRoomId = room.id;
      (waiting.socket as any).currentRole = 'p1';
      (socket as any).currentRoomId = room.id;
      (socket as any).currentRole = 'p2';

      // Notify Player 1
      this.send(waiting.socket, {
        type: 'MATCH_FOUND',
        payload: {
          roomId: room.id,
          playerId: 'p1',
          token: p1Token,
          config: room.config,
          p1Name: room.p1.name,
          p2Name: joinRes?.room.p2?.name
        }
      });

      // Notify Player 2
      this.send(socket, {
        type: 'MATCH_FOUND',
        payload: {
          roomId: room.id,
          playerId: 'p2',
          token: joinRes!.token,
          config: room.config,
          p1Name: room.p1.name,
          p2Name: joinRes?.room.p2?.name
        }
      });

      // Start state for both players
      this.broadcastState(room);

      return { matched: true, room };
    } else {
      this.matchmakingQueue.push({
        socket,
        playerName: (playerName || 'Jugador 1').slice(0, 20),
        config: { ...config, isPrivate: false },
        joinedAt: Date.now()
      });

      this.send(socket, {
        type: 'SEARCHING_MATCH',
        payload: { message: 'Buscando rival online...' }
      });

      return { matched: false };
    }
  }

  public cancelMatch(socket: WebSocket) {
    this.matchmakingQueue = this.matchmakingQueue.filter(q => q.socket !== socket);
  }

  public createRoom(p1Name: string, config: MatchConfig, socket: WebSocket, isPrivate = true): { room: GameRoom; token: string } {
    const roomId = this.generateRoomId();
    const token = this.generateToken();

    const roomConfig: MatchConfig = {
      ...config,
      isPrivate
    };

    const room: GameRoom = {
      id: roomId,
      config: roomConfig,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      p1: {
        id: 'p1',
        name: (p1Name || 'Jugador 1').slice(0, 20),
        token,
        socket,
        connected: true
      },
      spectators: []
    };

    (socket as any).currentRoomId = roomId;
    (socket as any).currentRole = 'p1';

    this.rooms.set(roomId, room);
    return { room, token };
  }

  public joinRoom(roomId: string, p2Name: string, socket: WebSocket): { room: GameRoom; token: string; playerId: PlayerId } | null {
    const room = this.rooms.get(roomId.toUpperCase());
    if (!room) return null;

    if (!room.p2) {
      const token = this.generateToken();
      room.p2 = {
        id: 'p2',
        name: (p2Name || 'Jugador 2').slice(0, 20),
        token,
        socket,
        connected: true
      };
      room.lastActivity = Date.now();

      (socket as any).currentRoomId = room.id;
      (socket as any).currentRole = 'p2';

      // Auto start game when 2nd player joins
      room.config.p1Name = room.p1.name;
      room.config.p2Name = room.p2.name;
      room.gameState = createInitialGameState(room.config);

      this.resetTurnTimer(room);

      return { room, token, playerId: 'p2' };
    }

    return null;
  }

  private detachSocket(socket?: WebSocket) {
    if (!socket) return;
    delete (socket as any).currentRoomId;
    delete (socket as any).currentRole;
  }

  public reconnect(roomId: string, playerId: PlayerId, token: string, socket: WebSocket): GameRoom | null {
    const room = this.rooms.get(roomId.toUpperCase());
    if (!room) return null;

    const player = playerId === 'p1' ? room.p1 : room.p2;
    if (!player || player.token !== token) return null;

    if (player.disconnectTimeout) {
      clearTimeout(player.disconnectTimeout);
      player.disconnectTimeout = undefined;
    }

    const previousSocket = player.socket;
    player.socket = socket;
    player.connected = true;
    (socket as any).currentRoomId = room.id;
    (socket as any).currentRole = playerId;
    room.lastActivity = Date.now();

    if (previousSocket && previousSocket !== socket) {
      this.detachSocket(previousSocket);
      if (
        previousSocket.readyState === WebSocket.OPEN ||
        previousSocket.readyState === WebSocket.CONNECTING
      ) {
        previousSocket.close(1000, 'Reemplazado por nueva conexión');
      }
    }

    // Notify opponent of reconnection
    this.notifyPlayerReconnected(room, playerId);

    if (
      room.gameState &&
      !room.gameState.matchWinner &&
      room.gameState.phase !== 'hand_ended' &&
      room.p1.connected &&
      Boolean(room.p2?.connected)
    ) {
      this.resetTurnTimer(room);
    }

    return room;
  }

  public leaveRoom(socket: WebSocket): { success: boolean } {
    this.cancelMatch(socket);
    const session = this.getSessionBySocket(socket);
    if (!session) {
      this.detachSocket(socket);
      return { success: false };
    }

    const { room, role } = session;
    const leaver = role === 'p1' ? room.p1 : room.p2;
    const otherRole: PlayerId = role === 'p1' ? 'p2' : 'p1';
    const otherPlayer = role === 'p1' ? room.p2 : room.p1;

    this.detachSocket(socket);
    if (leaver) {
      leaver.connected = false;
      leaver.socket = undefined;
      if (leaver.disconnectTimeout) {
        clearTimeout(leaver.disconnectTimeout);
        leaver.disconnectTimeout = undefined;
      }
    }

    // If waiting in room before match start
    if (!room.gameState || !room.p2) {
      this.deleteRoom(room.id);
      return { success: true };
    }

    // Active match: immediate forfeiture for the leaver
    if (!room.gameState.matchWinner) {
      room.gameState.matchWinner = otherRole;
      room.gameState.phase = 'match_ended';
      room.gameState.forfeitWinner = otherRole;
      room.gameState.forfeitReason = 'abandonment';
      room.endedAt = room.endedAt ?? Date.now();
      room.gameState.logs.push({
        text: `¡${leaver?.name || 'El rival'} abandonó la partida! Ganaste por abandono.`,
        type: 'info'
      });
      this.clearTurnTimer(room);
      this.broadcastState(room);
    }

    // Clean up room if other player is not connected
    if (!otherPlayer || !otherPlayer.connected) {
      this.deleteRoom(room.id);
    }

    return { success: true };
  }

  public handleDisconnect(socket: WebSocket): { room?: GameRoom; player?: PlayerSession } {
    this.cancelMatch(socket);
    this.detachSocket(socket);
    for (const room of this.rooms.values()) {
      if (room.p1.socket === socket) {
        room.p1.connected = false;
        room.p1.socket = undefined;

        // Waiting room: no P2 yet, clean up immediately
        if (!room.p2) {
          this.deleteRoom(room.id);
          return { room, player: room.p1 };
        }

        // Active game: pause timer, notify P2 and schedule 15s forfeit grace
        if (room.gameState && !room.gameState.matchWinner) {
          this.clearTurnTimer(room);
          this.notifyPlayerDisconnected(room, 'p1', DISCONNECT_GRACE_MS / 1000);
          this.scheduleDisconnectForfeit(room, 'p1', DISCONNECT_GRACE_MS);
          return { room, player: room.p1 };
        }

        // Match already finished
        if (!room.p2 || !room.p2.connected) {
          this.deleteRoom(room.id);
        }
        return { room, player: room.p1 };
      }

      if (room.p2 && room.p2.socket === socket) {
        room.p2.connected = false;
        room.p2.socket = undefined;

        // Active game: pause timer, notify P1 and schedule 15s forfeit grace
        if (room.gameState && !room.gameState.matchWinner) {
          this.clearTurnTimer(room);
          this.notifyPlayerDisconnected(room, 'p2', DISCONNECT_GRACE_MS / 1000);
          this.scheduleDisconnectForfeit(room, 'p2', DISCONNECT_GRACE_MS);
          return { room, player: room.p2 };
        }

        // Match already finished
        if (!room.p1.connected) {
          this.deleteRoom(room.id);
        }
        return { room, player: room.p2 };
      }
    }
    return {};
  }

  private notifyPlayerDisconnected(room: GameRoom, disconnectedPlayer: PlayerId, graceSeconds: number) {
    const otherPlayer = disconnectedPlayer === 'p1' ? room.p2 : room.p1;
    const player = disconnectedPlayer === 'p1' ? room.p1 : room.p2;
    if (otherPlayer?.socket && otherPlayer.connected) {
      this.send(otherPlayer.socket, {
        type: 'PLAYER_DISCONNECTED',
        payload: {
          disconnectedPlayer,
          playerName: player?.name || 'Oponente',
          graceSeconds
        }
      });
    }
  }

  private notifyPlayerReconnected(room: GameRoom, reconnectedPlayer: PlayerId) {
    const otherPlayer = reconnectedPlayer === 'p1' ? room.p2 : room.p1;
    const player = reconnectedPlayer === 'p1' ? room.p1 : room.p2;
    if (otherPlayer?.socket && otherPlayer.connected) {
      this.send(otherPlayer.socket, {
        type: 'PLAYER_RECONNECTED',
        payload: {
          reconnectedPlayer,
          playerName: player?.name || 'Oponente'
        }
      });
    }
  }

  private scheduleDisconnectForfeit(room: GameRoom, disconnectedPlayer: PlayerId, graceMs = DISCONNECT_GRACE_MS) {
    const player = disconnectedPlayer === 'p1' ? room.p1 : room.p2!;
    const otherPlayer = disconnectedPlayer === 'p1' ? room.p2 : room.p1;
    const winner: PlayerId = disconnectedPlayer === 'p1' ? 'p2' : 'p1';

    if (player.disconnectTimeout) {
      clearTimeout(player.disconnectTimeout);
    }

    player.disconnectTimeout = setTimeout(() => {
      player.disconnectTimeout = undefined;
      if (!player.connected && room.gameState && !room.gameState.matchWinner) {
        room.gameState.matchWinner = winner;
        room.gameState.phase = 'match_ended';
        room.gameState.forfeitWinner = winner;
        room.gameState.forfeitReason = 'disconnect';
        room.endedAt = room.endedAt ?? Date.now();
        room.gameState.logs.push({
          text: `Partida finalizada por desconexión de ${player.name}. Ganador: ${otherPlayer?.name || 'Oponente'}.`,
          type: 'info'
        });
        this.clearTurnTimer(room);
        this.broadcastState(room);
      }
      if (!room.p1.connected && (!room.p2 || !room.p2.connected)) {
        this.deleteRoom(room.id);
      }
    }, graceMs);
  }

  public executeAction(roomId: string, playerId: PlayerId, action: GameAction): { success: boolean; error?: string } {
    const room = this.rooms.get(roomId);
    if (!room || !room.gameState) {
      return { success: false, error: 'Partida no iniciada' };
    }

    if (room.gameState.phase === 'hand_ended' || room.gameState.phase === 'match_ended') {
      return { success: false, error: 'La mano o partida ya finalizó' };
    }

    if (room.gameState.turn !== playerId) {
      return { success: false, error: 'No es tu turno' };
    }

    const authoritativeAction: GameAction = {
      ...action,
      player: playerId,
      ...(action.type === 'PLAY_CARD' ? { isCovered: Boolean(action.isCovered) } : {})
    };

    // Authoritative validation via @truco/core (ADR-0001: applyAction is a pure no-op on invalid actions)
    if (!isValidAction(room.gameState, authoritativeAction)) {
      if (
        authoritativeAction.type === 'PLAY_CARD' &&
        authoritativeAction.isCovered &&
        !canPlayCovered(room.gameState, playerId)
      ) {
        return {
          success: false,
          error: 'No podés jugar carta tapada en la primera baza antes de resolver Envido y Flor'
        };
      }

      if (
        authoritativeAction.type === 'PLAY_CARD' &&
        (!authoritativeAction.card || !room.gameState.hands[playerId].some(c => c.id === authoritativeAction.card!.id))
      ) {
        return { success: false, error: 'Carta inválida o no pertenece a tu mano' };
      }

      return { success: false, error: `Acción ilegal (${authoritativeAction.type}) en este momento` };
    }

    try {
      room.gameState = applyAction(room.gameState, authoritativeAction);
      room.lastActivity = Date.now();

      if (room.gameState.phase === 'hand_ended' || room.gameState.phase === 'match_ended') {
        if (room.gameState.phase === 'match_ended') {
          room.endedAt = room.endedAt ?? Date.now();
        }
        this.clearTurnTimer(room);
      } else {
        this.resetTurnTimer(room);
      }

      this.broadcastState(room);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message || 'Jugada inválida' };
    }
  }

  public nextHand(roomId: string, _playerId: PlayerId): { success: boolean; error?: string } {
    const room = this.rooms.get(roomId);
    if (!room || !room.gameState) return { success: false, error: 'Partida no encontrada' };

    if (room.gameState.phase !== 'hand_ended') {
      return { success: false, error: 'La mano actual todavía no ha terminado' };
    }

    try {
      room.gameState = startNextHand(room.gameState);
      room.lastActivity = Date.now();
      this.resetTurnTimer(room);
      this.broadcastState(room);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  private resetTurnTimer(room: GameRoom) {
    this.clearTurnTimer(room);

    if (!room.gameState || room.gameState.phase === 'hand_ended' || room.gameState.phase === 'match_ended') {
      return;
    }

    const currentTurn = room.gameState.turn;
    room.turnExpiresAt = Date.now() + TURN_TIMEOUT_MS;

    room.turnTimer = setTimeout(() => {
      // Auto-fold (irse al mazo) on timeout
      if (room.gameState && room.gameState.turn === currentTurn && room.gameState.phase !== 'hand_ended' && room.gameState.phase !== 'match_ended') {
        const actingName = currentTurn === 'p1' ? room.p1.name : (room.p2?.name || 'P2');
        room.gameState.logs.push({
          text: `Tiempo agotado para ${actingName}. Se va al mazo automáticamente.`,
          type: 'info'
        });

        try {
          room.gameState = applyAction(room.gameState, { type: 'IRSE_AL_MAZO', player: currentTurn });
          if (room.gameState.phase === 'match_ended') {
            room.endedAt = room.endedAt ?? Date.now();
          }
          this.clearTurnTimer(room);
          this.broadcastState(room);
        } catch (e) {
          console.error('Error handling turn timeout fold', e);
        }
      }
    }, TURN_TIMEOUT_MS);
  }

  private clearTurnTimer(room: GameRoom) {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = undefined;
      room.turnExpiresAt = undefined;
    }
  }

  public getSessionBySocket(socket: WebSocket): { room: GameRoom; role: PlayerId } | null {
    // 1. Direct socket metadata verified against active room ownership
    const metaRoomId = (socket as any).currentRoomId;
    const metaRole: PlayerId | undefined = (socket as any).currentRole;
    if (metaRoomId && (metaRole === 'p1' || metaRole === 'p2')) {
      const room = this.rooms.get(String(metaRoomId).toUpperCase());
      if (room) {
        const sessionPlayer = metaRole === 'p1' ? room.p1 : room.p2;
        if (sessionPlayer && sessionPlayer.socket === socket && sessionPlayer.connected) {
          return { room, role: metaRole };
        }
      }
      this.detachSocket(socket);
    }

    // 2. Authoritative room scan (only active connected owners)
    for (const room of this.rooms.values()) {
      if (room.p1.socket === socket && room.p1.connected) {
        (socket as any).currentRoomId = room.id;
        (socket as any).currentRole = 'p1';
        return { room, role: 'p1' };
      }
      if (room.p2 && room.p2.socket === socket && room.p2.connected) {
        (socket as any).currentRoomId = room.id;
        (socket as any).currentRole = 'p2';
        return { room, role: 'p2' };
      }
    }
    return null;
  }

  public broadcastState(room: GameRoom) {
    if (!room.gameState) return;

    // Send personalized state to P1 (hiding P2's hidden hand cards)
    if (room.p1.socket && room.p1.connected) {
      const p1View = this.sanitizeStateForPlayer(room.gameState, 'p1');
      this.send(room.p1.socket, { type: 'GAME_STATE', payload: { ...p1View, yourPlayerId: 'p1' } });
    }

    // Send personalized state to P2 (hiding P1's hidden hand cards)
    if (room.p2?.socket && room.p2.connected) {
      const p2View = this.sanitizeStateForPlayer(room.gameState, 'p2');
      this.send(room.p2.socket, { type: 'GAME_STATE', payload: { ...p2View, yourPlayerId: 'p2' } });
    }
  }

  public sanitizeStateForPlayer(gameState: GameState, viewingPlayer: PlayerId): GameState {
    const copy: GameState = JSON.parse(JSON.stringify(gameState));
    const opponent: PlayerId = viewingPlayer === 'p1' ? 'p2' : 'p1';

    // Always mask opponent's unplayed hand cards across all phases (including hand_ended / match_ended)
    copy.hands[opponent] = copy.hands[opponent].map((_, idx) => ({
      id: `hidden_card_${idx}`,
      suit: 'copa',
      value: 4,
      rank: 1,
      envidoValue: 0
    }));

    // Always mask opponent's Carta tapada in playedCards
    copy.playedCards[opponent] = copy.playedCards[opponent].map((card, idx) =>
      card.isCovered
        ? {
            id: `hidden_covered_${idx}`,
            suit: 'copa',
            value: 4,
            rank: 1,
            envidoValue: 0,
            isCovered: true
          }
        : card
    );

    // Always mask opponent's Carta tapada in tricks[].cards
    copy.tricks = copy.tricks.map((trick) => ({
      ...trick,
      cards: trick.cards.map((played, idx) =>
        played.player === opponent && (played.isCovered || played.card.isCovered)
          ? {
              ...played,
              isCovered: true,
              card: {
                id: `hidden_covered_t${trick.number}_${idx}`,
                suit: 'copa',
                value: 4,
                rank: 1,
                envidoValue: 0,
                isCovered: true
              }
            }
          : played
      )
    }));

    return copy;
  }

  public broadcastChat(room: GameRoom, senderName: string, text: string) {
    // Sanitize chat string
    const cleanText = text.slice(0, 150).trim();
    if (!cleanText) return;

    const msg: ServerMessage = {
      type: 'CHAT_BROADCAST',
      payload: { sender: senderName, text: cleanText, timestamp: Date.now() }
    };

    if (room.p1.socket && room.p1.connected) this.send(room.p1.socket, msg);
    if (room.p2?.socket && room.p2.connected) this.send(room.p2.socket, msg);
  }

  public send(socket: WebSocket, message: ServerMessage) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  }

  public getRoom(roomId: string): GameRoom | undefined {
    return this.rooms.get(roomId.toUpperCase());
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  public closeAllRooms(reason = 'El servidor se está reiniciando'): void {
    for (const room of this.rooms.values()) {
      this.clearTurnTimer(room);
      if (room.p1.disconnectTimeout) clearTimeout(room.p1.disconnectTimeout);
      if (room.p2?.disconnectTimeout) clearTimeout(room.p2.disconnectTimeout);
      const msg: ServerMessage = {
        type: 'ERROR',
        payload: { message: reason }
      };
      if (room.p1.socket && room.p1.connected) this.send(room.p1.socket, msg);
      if (room.p2?.socket && room.p2.connected) this.send(room.p2.socket, msg);
    }
    this.rooms.clear();
    this.matchmakingQueue = [];
  }


  private deleteRoom(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    this.clearTurnTimer(room);
    if (room.p1.disconnectTimeout) {
      clearTimeout(room.p1.disconnectTimeout);
      room.p1.disconnectTimeout = undefined;
    }
    if (room.p2?.disconnectTimeout) {
      clearTimeout(room.p2.disconnectTimeout);
      room.p2.disconnectTimeout = undefined;
    }
    this.detachSocket(room.p1.socket);
    this.detachSocket(room.p2?.socket);
    this.rooms.delete(roomId);
  }

  private cleanupInactiveRooms() {
    const now = Date.now();
    for (const [id, room] of this.rooms.entries()) {
      if (room.gameState?.phase === 'match_ended') {
        const bothDisconnected = !room.p1.connected && (!room.p2 || !room.p2.connected);
        const ttlExpired = now - (room.endedAt ?? room.lastActivity) >= FINISHED_ROOM_TTL_MS;
        if (bothDisconnected || ttlExpired) {
          this.deleteRoom(id);
        }
        continue;
      }
      if (now - room.lastActivity > ROOM_MAX_IDLE_MS) {
        this.deleteRoom(id);
      }
    }
  }

  private generateRoomId(): string {
    let code = createRoomId();
    while (this.rooms.has(code)) {
      code = createRoomId();
    }
    return code;
  }

  private generateToken(): string {
    return generateReconnectToken();
  }
}
