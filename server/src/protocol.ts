import { GameAction, GameState, MatchConfig, PlayerId } from '@truco/core';

export type ClientMessageType =
  | 'CREATE_ROOM'
  | 'JOIN_ROOM'
  | 'FIND_MATCH'
  | 'CANCEL_MATCH'
  | 'RECONNECT'
  | 'GAME_ACTION'
  | 'START_GAME'
  | 'NEXT_HAND'
  | 'CHAT_MESSAGE'
  | 'DRINK_MATE'
  | 'LEAVE_ROOM';

export interface FindMatchPayload {
  playerName: string;
  config: MatchConfig;
  deviceToken?: string;
}

export interface CreateRoomPayload {
  playerName: string;
  config: MatchConfig;
  deviceToken?: string;
}

export interface JoinRoomPayload {
  roomId: string;
  playerName: string;
  deviceToken?: string;
}

export interface ReconnectPayload {
  roomId: string;
  playerId: PlayerId;
  token: string;
  deviceToken?: string;
}

export interface GameActionPayload {
  action: GameAction;
}

export interface ChatMessagePayload {
  text: string;
}

export interface ClientMessage {
  type: ClientMessageType;
  payload?: any;
}

export type ServerMessageType =
  | 'ROOM_CREATED'
  | 'ROOM_JOINED'
  | 'SEARCHING_MATCH'
  | 'MATCH_FOUND'
  | 'GAME_STATE'
  | 'PLAYER_DISCONNECTED'
  | 'PLAYER_RECONNECTED'
  | 'CHAT_BROADCAST'
  | 'ERROR'
  | 'TURN_TIMER'
  | 'MATCH_REWARD'
  | 'PROFILE_UPDATED';

export interface RoomJoinedPayload {
  roomId: string;
  playerId: PlayerId;
  token: string;
  config: MatchConfig;
  p1Name: string;
  p2Name?: string;
}

export interface ServerMessage {
  type: ServerMessageType;
  payload: any;
}
