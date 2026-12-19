import { WebSocket } from 'ws';
import { ClientMessage } from './protocol';
import { RoomManager } from './roomManager';

const ALLOWED_ACTION_TYPES = new Set([
  'PLAY_CARD',
  'CALL_ENVIDO',
  'CALL_REAL_ENVIDO',
  'CALL_FALTA_ENVIDO',
  'CALL_FLOR',
  'CALL_CONTRAFLOR',
  'CALL_CONTRAFLOR_AL_RESTO',
  'CALL_TRUCO',
  'CALL_RETRUCO',
  'CALL_VALE_CUATRO',
  'QUIERO',
  'NO_QUIERO',
  'IRSE_AL_MAZO'
]);

const MAX_MESSAGE_SIZE = 4096; // 4KB max payload size

export function setupSocketHandler(ws: WebSocket, roomManager: RoomManager) {
  ws.on('message', (rawData: string) => {
    try {
      if (rawData.length > MAX_MESSAGE_SIZE) {
        roomManager.send(ws, {
          type: 'ERROR',
          payload: { message: 'Tamaño de mensaje excedido' }
        });
        return;
      }

      const msg: ClientMessage = JSON.parse(rawData.toString());
      if (!msg || typeof msg.type !== 'string') {
        roomManager.send(ws, {
          type: 'ERROR',
          payload: { message: 'Formato de mensaje inválido' }
        });
        return;
      }

      switch (msg.type) {
        case 'FIND_MATCH': {
          const { playerName, config, deviceToken } = msg.payload || {};
          const safeConfig = {
            maxScore: config?.maxScore === 15 ? 15 : 30,
            withFlor: Boolean(config?.withFlor),
            p1Name: (playerName || 'Jugador 1').slice(0, 20),
            p2Name: 'Esperando...'
          };

          roomManager.findMatch(playerName, safeConfig as any, ws, deviceToken);
          break;
        }

        case 'CANCEL_MATCH': {
          roomManager.cancelMatch(ws);
          break;
        }

        case 'CREATE_ROOM': {
          const { playerName, config, deviceToken } = msg.payload || {};
          const safeConfig = {
            maxScore: config?.maxScore === 15 ? 15 : 30,
            withFlor: Boolean(config?.withFlor),
            p1Name: (playerName || 'Jugador 1').slice(0, 20),
            p2Name: 'Esperando...'
          };

          const { room, token } = roomManager.createRoom(playerName, safeConfig as any, ws, true, deviceToken);

          roomManager.send(ws, {
            type: 'ROOM_CREATED',
            payload: {
              roomId: room.id,
              playerId: 'p1',
              token,
              config: room.config,
              p1Name: room.p1.name
            }
          });
          break;
        }

        case 'JOIN_ROOM': {
          const { roomId, playerName, deviceToken } = msg.payload || {};
          if (!roomId || typeof roomId !== 'string') {
            roomManager.send(ws, {
              type: 'ERROR',
              payload: { message: 'Código de sala inválido' }
            });
            return;
          }

          const result = roomManager.joinRoom(roomId.trim(), playerName, ws, deviceToken);
          if (!result) {
            roomManager.send(ws, {
              type: 'ERROR',
              payload: { message: 'No se pudo unir a la sala (sala inexistente o completa)' }
            });
            return;
          }

          roomManager.send(ws, {
            type: 'ROOM_JOINED',
            payload: {
              roomId: result.room.id,
              playerId: result.playerId,
              token: result.token,
              config: result.room.config,
              p1Name: result.room.p1.name,
              p2Name: result.room.p2?.name
            }
          });

          // Broadcast initial state to both players
          roomManager.broadcastState(result.room);
          break;
        }

        case 'RECONNECT': {
          const { roomId, playerId, token, deviceToken } = msg.payload || {};
          if (!roomId || !playerId || !token) {
            roomManager.send(ws, {
              type: 'ERROR',
              payload: { message: 'Datos de reconexión incompletos' }
            });
            return;
          }

          const room = roomManager.reconnect(roomId, playerId, token, ws, deviceToken);
          if (!room) {
            roomManager.send(ws, {
              type: 'ERROR',
              payload: { message: 'Fallo al reconectar (token inválido o expirado)' }
            });
            return;
          }

          roomManager.send(ws, {
            type: 'ROOM_JOINED',
            payload: {
              roomId: room.id,
              playerId,
              token,
              config: room.config,
              p1Name: room.p1.name,
              p2Name: room.p2?.name
            }
          });

          roomManager.broadcastState(room);
          break;
        }

        case 'GAME_ACTION': {
          const session = roomManager.getSessionBySocket(ws);
          if (!session) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: 'No estás en una sala activa' } });
            return;
          }

          const action = msg.payload?.action;
          if (!action || typeof action.type !== 'string' || !ALLOWED_ACTION_TYPES.has(action.type)) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: 'Acción no permitida o inválida' } });
            return;
          }

          if (action.type === 'PLAY_CARD' && (!action.card || typeof action.card.id !== 'string')) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: 'Carta requerida para jugar' } });
            return;
          }

          const res = roomManager.executeAction(session.room.id, session.role, action);

          if (!res.success) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: res.error } });
          }
          break;
        }

        case 'NEXT_HAND': {
          const session = roomManager.getSessionBySocket(ws);
          if (!session) return;
          const res = roomManager.nextHand(session.room.id, session.role);
          if (!res.success) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: res.error } });
          }
          break;
        }

        case 'CHAT_MESSAGE': {
          const session = roomManager.getSessionBySocket(ws);
          if (!session) return;

          // Anti-spam rate limiting: max 5 chat messages per 3s per socket
          const now = Date.now();
          const chatMeta = (ws as any)._chatMeta || { count: 0, resetAt: now + 3000 };
          if (now > chatMeta.resetAt) {
            chatMeta.count = 1;
            chatMeta.resetAt = now + 3000;
          } else {
            chatMeta.count++;
          }
          (ws as any)._chatMeta = chatMeta;

          if (chatMeta.count > 5) {
            roomManager.send(ws, { type: 'ERROR', payload: { message: 'Por favor no envíes mensajes tan rápido.' } });
            return;
          }

          // Strip HTML tags, limit length, prevent control characters
          const rawText = String(msg.payload?.text || '');
          const cleanText = rawText
            .replace(/[<>]/g, '')
            .replace(/[\x00-\x1F\x7F]/g, '')
            .slice(0, 150)
            .trim();

          if (!cleanText) return;

          const senderName = session.role === 'p1' ? session.room.p1.name : (session.room.p2?.name || 'P2');
          roomManager.broadcastChat(session.room, senderName, cleanText);
          roomManager.recordSocialEvent(session.room, session.role, 'send_emote');
          break;
        }

        case 'DRINK_MATE': {
          const session = roomManager.getSessionBySocket(ws);
          if (!session) return;

          const now = Date.now();
          const mateCooldownUntil: number = (ws as any)._mateCooldownUntil || 0;
          if (now < mateCooldownUntil) {
            roomManager.send(ws, {
              type: 'ERROR',
              payload: { message: 'Esperá un momento antes de cebar otro mate.' }
            });
            return;
          }
          (ws as any)._mateCooldownUntil = now + 3000;

          roomManager.recordSocialEvent(session.room, session.role, 'drink_mate');
          break;
        }

        case 'LEAVE_ROOM': {
          roomManager.leaveRoom(ws);
          break;
        }
      }
    } catch (err) {
      console.error('[SocketHandler] Error processing message:', err);
    }
  });

  ws.on('close', () => {
    roomManager.handleDisconnect(ws);
  });
}
