import { useState, useEffect, useRef, useCallback } from 'react';
import {
  applyAction,
  chooseBotAction,
  createInitialGameState,
  GameAction,
  GameState,
  MatchConfig,
  PlayerId,
  startNextHand,
  BotDifficulty
} from '@truco/core';
import {
  loadPlayerStats,
  recordGameResult,
  recordFaltaEnvidoWin,
  didPlayerWinFaltaEnvido
} from '../services/statsService';
import { profileService } from '../services/profileService';
import {
  clearOnlineSession,
  saveOnlineSession,
  type StoredOnlineSession
} from '../services/onlineSessionStorage';

export const DISCONNECT_GRACE_MS = 15_000;

export interface UseGameEngineOptions {
  mode: 'ai' | 'local' | 'online';
  config: MatchConfig;
  aiDifficulty?: BotDifficulty;
  roomId?: string;
  myPlayerId?: PlayerId;
  isMatchmaking?: boolean;
  wsUrl?: string;
  initialSession?: StoredOnlineSession | null;
  onSessionExpired?: (message: string) => void;
}

export function useGameEngine({
  mode,
  config,
  aiDifficulty = 'medio',
  roomId,
  myPlayerId = 'p1',
  isMatchmaking = false,
  wsUrl = import.meta.env.VITE_WS_URL || (
    typeof window !== 'undefined'
      ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.port === '5173' ? `${window.location.hostname}:3001` : window.location.host}`
      : 'ws://localhost:3001'
  ),
  initialSession = null,
  onSessionExpired
}: UseGameEngineOptions) {
  const [gameState, setGameState] = useState<GameState>(() => createInitialGameState(config));
  const [activePlayerId, setActivePlayerId] = useState<PlayerId>(myPlayerId);
  const [connected, setConnected] = useState(false);
  const [onlineRoomId, setOnlineRoomId] = useState<string | undefined>(roomId);
  const [isWaitingForOpponent, setIsWaitingForOpponent] = useState(false);
  const [isSearchingMatch, setIsSearchingMatch] = useState(false);
  const [opponentDisconnected, setOpponentDisconnected] = useState(false);
  const [opponentGraceSeconds, setOpponentGraceSeconds] = useState(15);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectSecondsLeft, setReconnectSecondsLeft] = useState(15);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [matchReward, setMatchReward] = useState<{ coinsEarned: number; capped: boolean; reason?: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const matchInstanceRef = useRef(0);
  const recordedFaltaKeyRef = useRef<string | null>(null);
  const recordedMatchKeyRef = useRef<number | null>(null);
  const activeSessionRef = useRef<StoredOnlineSession | null>(initialSession ?? null);
  const intentionalCloseRef = useRef(false);
  const pendingReconnectRef = useRef(false);
  const reconnectDeadlineRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectCountdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onSessionExpiredRef = useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;
  const configRef = useRef(config);
  configRef.current = config;

  const dismissError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const clearReconnectTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (reconnectCountdownRef.current !== null) {
      clearInterval(reconnectCountdownRef.current);
      reconnectCountdownRef.current = null;
    }
  }, []);

  const resetStatsTracking = useCallback(() => {
    matchInstanceRef.current += 1;
    recordedFaltaKeyRef.current = null;
    recordedMatchKeyRef.current = null;
  }, []);

  // Sync activePlayerId with myPlayerId prop
  useEffect(() => {
    setActivePlayerId(myPlayerId);
  }, [myPlayerId]);

  // Clean reset when switching to a new offline game
  useEffect(() => {
    if (mode === 'ai' || mode === 'local') {
      resetStatsTracking();
      setGameState(createInitialGameState(config));
      setIsWaitingForOpponent(false);
      setIsSearchingMatch(false);
      setOpponentDisconnected(false);
      setMatchReward(null);
    }
  }, [mode, config.maxScore, config.withFlor, config.p1Name, config.p2Name, resetStatsTracking]);

  const hasFaltaEnvido = gameState.envido.history.includes('falta_envido');

  // Track resolved Falta Envido wins once per hand
  useEffect(() => {
    if (didPlayerWinFaltaEnvido(gameState, activePlayerId)) {
      const key = `${matchInstanceRef.current}:${gameState.handNumber}`;
      if (recordedFaltaKeyRef.current !== key) {
        recordedFaltaKeyRef.current = key;
        recordFaltaEnvidoWin(loadPlayerStats());
      }
    }
  }, [
    gameState.envido.isResolved,
    gameState.envido.winner,
    hasFaltaEnvido,
    gameState.handNumber,
    activePlayerId
  ]);

  // Track match end and update stats once per match
  useEffect(() => {
    if (gameState.matchWinner && recordedMatchKeyRef.current !== matchInstanceRef.current) {
      recordedMatchKeyRef.current = matchInstanceRef.current;
      const stats = loadPlayerStats();
      const didWin = gameState.matchWinner === activePlayerId;
      recordGameResult(stats, didWin);
    }
  }, [gameState.matchWinner, activePlayerId]);

  // ----------------------------------------------------
  // ONLINE WEBSOCKET MODE
  // ----------------------------------------------------
  useEffect(() => {
    if (mode !== 'online') return;

    intentionalCloseRef.current = false;
    pendingReconnectRef.current = false;
    reconnectDeadlineRef.current = null;
    reconnectAttemptRef.current = 0;

    const expireReconnectSession = (message: string) => {
      pendingReconnectRef.current = false;
      intentionalCloseRef.current = true;
      clearReconnectTimers();
      reconnectDeadlineRef.current = null;
      reconnectAttemptRef.current = 0;
      clearOnlineSession();
      activeSessionRef.current = null;
      setIsReconnecting(false);
      setIsSearchingMatch(false);
      setErrorMessage(message);
      onSessionExpiredRef.current?.(message);
    };

    const ensureCountdownInterval = () => {
      if (reconnectCountdownRef.current !== null) return;
      reconnectCountdownRef.current = setInterval(() => {
        const deadline = reconnectDeadlineRef.current;
        if (deadline === null) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          if (wsRef.current) {
            const old = wsRef.current;
            wsRef.current = null;
            try {
              old.close();
            } catch {
              // Ignore close error on expired reconnect socket
            }
          }
          expireReconnectSession('Se agotó el tiempo de reconexión (15s). La partida finalizó.');
          return;
        }
        setReconnectSecondsLeft(Math.max(1, Math.ceil(remaining / 1000)));
      }, 500);
    };

    const persistSessionFromPayload = (payload: any, fallbackPlayerId: PlayerId) => {
      if (typeof payload?.roomId === 'string' && typeof payload?.token === 'string') {
        const session: StoredOnlineSession = {
          roomId: payload.roomId,
          playerId: payload.playerId || fallbackPlayerId,
          token: payload.token,
          isMatchmaking,
          config: payload.config || configRef.current
        };
        activeSessionRef.current = session;
        saveOnlineSession(session);
      }
    };

    const connectSocket = (isReconnectAttempt: boolean) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
        wsRef.current = ws;
      } catch (e) {
        console.error('Error creating WebSocket connection to', wsUrl, e);
        const msg = 'No se pudo conectar al servidor de juego.';
        if (isReconnectAttempt) {
          expireReconnectSession(msg);
        } else {
          setErrorMessage(msg);
        }
        return;
      }

      ws.onopen = async () => {
        if (wsRef.current !== ws) return;
        setConnected(true);
        const deviceToken = (await profileService.getOrCreateDeviceToken()) || undefined;
        if (ws.readyState !== WebSocket.OPEN || wsRef.current !== ws) return;

        if (isReconnectAttempt && activeSessionRef.current) {
          const s = activeSessionRef.current;
          pendingReconnectRef.current = true;
          ws.send(
            JSON.stringify({
              type: 'RECONNECT',
              payload: {
                roomId: s.roomId,
                playerId: s.playerId,
                token: s.token,
                deviceToken
              }
            })
          );
          return;
        }

        setMatchReward(null);
        const currentConfig = configRef.current;
        if (isMatchmaking) {
          setIsSearchingMatch(true);
          setIsWaitingForOpponent(false);
          ws.send(
            JSON.stringify({
              type: 'FIND_MATCH',
              payload: { playerName: currentConfig.p1Name || 'Jugador 1', config: currentConfig, deviceToken }
            })
          );
        } else if (roomId) {
          setIsWaitingForOpponent(false);
          setIsSearchingMatch(false);
          ws.send(
            JSON.stringify({
              type: 'JOIN_ROOM',
              payload: { roomId, playerName: currentConfig.p2Name || 'Jugador 2', deviceToken }
            })
          );
        } else {
          setIsWaitingForOpponent(true);
          setIsSearchingMatch(false);
          ws.send(
            JSON.stringify({
              type: 'CREATE_ROOM',
              payload: { playerName: currentConfig.p1Name || 'Jugador 1', config: currentConfig, deviceToken }
            })
          );
        }
      };

      ws.onerror = (event) => {
        console.error('WebSocket connection error on', wsUrl, event);
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'SEARCHING_MATCH') {
            setIsSearchingMatch(true);
            setIsWaitingForOpponent(false);
          } else if (msg.type === 'MATCH_FOUND') {
            const wasReconnect = pendingReconnectRef.current;
            pendingReconnectRef.current = false;
            clearReconnectTimers();
            reconnectDeadlineRef.current = null;
            reconnectAttemptRef.current = 0;
            setIsReconnecting(false);
            setErrorMessage(null);
            if (!wasReconnect) {
              resetStatsTracking();
            }
            setIsSearchingMatch(false);
            setOnlineRoomId(msg.payload.roomId);
            if (msg.payload.playerId) {
              setActivePlayerId(msg.payload.playerId);
            }
            persistSessionFromPayload(msg.payload, 'p1');
          } else if (msg.type === 'ROOM_CREATED') {
            const wasReconnect = pendingReconnectRef.current;
            pendingReconnectRef.current = false;
            clearReconnectTimers();
            reconnectDeadlineRef.current = null;
            reconnectAttemptRef.current = 0;
            setIsReconnecting(false);
            setErrorMessage(null);
            if (!wasReconnect) {
              resetStatsTracking();
            }
            setOnlineRoomId(msg.payload.roomId);
            setActivePlayerId('p1');
            setIsWaitingForOpponent(true);
            persistSessionFromPayload(msg.payload, 'p1');
          } else if (msg.type === 'ROOM_JOINED') {
            const wasReconnect = pendingReconnectRef.current;
            pendingReconnectRef.current = false;
            clearReconnectTimers();
            reconnectDeadlineRef.current = null;
            reconnectAttemptRef.current = 0;
            setIsReconnecting(false);
            setErrorMessage(null);
            if (!wasReconnect) {
              resetStatsTracking();
            }
            setOnlineRoomId(msg.payload.roomId);
            if (msg.payload.playerId) {
              setActivePlayerId(msg.payload.playerId);
            }
            persistSessionFromPayload(msg.payload, msg.payload.playerId || 'p2');
          } else if (msg.type === 'GAME_STATE') {
            pendingReconnectRef.current = false;
            clearReconnectTimers();
            reconnectDeadlineRef.current = null;
            reconnectAttemptRef.current = 0;
            setIsReconnecting(false);
            setIsSearchingMatch(false);
            setIsWaitingForOpponent(false);
            if (msg.payload.yourPlayerId) {
              setActivePlayerId(msg.payload.yourPlayerId);
            }
            if (msg.payload.matchWinner) {
              setOpponentDisconnected(false);
              clearOnlineSession();
              activeSessionRef.current = null;
              intentionalCloseRef.current = true;
            }
            setGameState(msg.payload);
          } else if (msg.type === 'PLAYER_DISCONNECTED') {
            setOpponentDisconnected(true);
            setOpponentGraceSeconds(msg.payload?.graceSeconds || 15);
          } else if (msg.type === 'PLAYER_RECONNECTED') {
            setOpponentDisconnected(false);
          } else if (msg.type === 'CHAT_BROADCAST') {
            setGameState((prev) => ({
              ...prev,
              logs: [...prev.logs, { text: `${msg.payload.sender}: ${msg.payload.text}`, type: 'canto' }]
            }));
          } else if (msg.type === 'MATCH_REWARD') {
            setMatchReward({
              coinsEarned: Number(msg.payload?.coinsEarned || 0),
              capped: Boolean(msg.payload?.capped),
              reason: msg.payload?.reason
            });
            if (msg.payload?.profile) {
              profileService.applyServerProfile(msg.payload.profile);
            }
          } else if (msg.type === 'PROFILE_UPDATED') {
            if (msg.payload?.profile) {
              profileService.applyServerProfile(msg.payload.profile);
            }
          } else if (msg.type === 'ERROR') {
            const errMsg = msg.payload?.message || 'Error en el servidor de juego.';
            if (pendingReconnectRef.current) {
              expireReconnectSession(errMsg);
              try {
                ws.close();
              } catch {
                // Ignore close errors
              }
            } else {
              setErrorMessage(errMsg);
            }
          }
        } catch (e) {
          console.error('Error parsing WS message', e);
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        setConnected(false);

        if (intentionalCloseRef.current || !activeSessionRef.current) {
          setIsSearchingMatch(false);
          return;
        }

        if (reconnectDeadlineRef.current === null) {
          reconnectDeadlineRef.current = Date.now() + DISCONNECT_GRACE_MS;
          reconnectAttemptRef.current = 0;
        }

        const remainingMs = reconnectDeadlineRef.current - Date.now();
        if (remainingMs <= 0) {
          expireReconnectSession('Se agotó el tiempo de reconexión (15s). La partida finalizó.');
          return;
        }

        setIsReconnecting(true);
        setReconnectSecondsLeft(Math.max(1, Math.ceil(remainingMs / 1000)));
        ensureCountdownInterval();

        const backoffMs = Math.min(500 * Math.pow(2, reconnectAttemptRef.current), 3000, remainingMs);
        reconnectAttemptRef.current += 1;
        if (reconnectTimerRef.current !== null) {
          clearTimeout(reconnectTimerRef.current);
        }
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!intentionalCloseRef.current && activeSessionRef.current) {
            connectSocket(true);
          }
        }, backoffMs);
      };
    };

    if (initialSession) {
      activeSessionRef.current = initialSession;
      setOnlineRoomId(initialSession.roomId);
      setActivePlayerId(initialSession.playerId);
      setIsReconnecting(true);
      reconnectDeadlineRef.current = Date.now() + DISCONNECT_GRACE_MS;
      setReconnectSecondsLeft(15);
      ensureCountdownInterval();
      connectSocket(true);
    } else {
      activeSessionRef.current = null;
      connectSocket(false);
    }

    return () => {
      intentionalCloseRef.current = true;
      clearReconnectTimers();
      const current = wsRef.current;
      wsRef.current = null;
      if (current) {
        current.close();
      }
    };
  }, [mode, roomId, isMatchmaking, wsUrl, initialSession, clearReconnectTimers, resetStatsTracking]);

  // ----------------------------------------------------
  // OFFLINE AI TURN LOGIC
  // ----------------------------------------------------
  useEffect(() => {
    if (mode !== 'ai') return;
    if (gameState.phase === 'hand_ended' || gameState.phase === 'match_ended') return;

    // AI is always P2 in AI mode
    if (gameState.turn === 'p2') {
      const timer = setTimeout(() => {
        try {
          const aiAction = chooseBotAction(gameState, 'p2', { difficulty: aiDifficulty });
          setGameState((prev) => applyAction(prev, aiAction));
        } catch (e) {
          console.error('AI error executing action:', e);
        }
      }, 750); // Natural thinking delay

      return () => clearTimeout(timer);
    }
  }, [mode, gameState, aiDifficulty]);

  // Dispatch Action
  const dispatchAction = useCallback(
    (action: GameAction) => {
      if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'GAME_ACTION',
            payload: { action }
          })
        );
      } else {
        setGameState((prev) => applyAction(prev, action));
      }
    },
    [mode]
  );

  // Next Hand
  const handleNextHand = useCallback(() => {
    if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'NEXT_HAND' }));
    } else {
      setGameState((prev) => startNextHand(prev));
    }
  }, [mode]);

  // Restart Match
  const handleRestartMatch = useCallback(() => {
    resetStatsTracking();
    setGameState(createInitialGameState(config));
  }, [config, resetStatsTracking]);

  // Send Chat / Canto
  const handleSendChat = useCallback(
    (text: string) => {
      if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'CHAT_MESSAGE',
            payload: { text }
          })
        );
      } else {
        setGameState((prev) => ({
          ...prev,
          logs: [
            ...prev.logs,
            { text: `${activePlayerId === 'p1' ? config.p1Name || 'P1' : config.p2Name || 'P2'}: ${text}`, type: 'canto' }
          ]
        }));
      }
    },
    [mode, activePlayerId, config]
  );

  // Cancel Matchmaking
  const cancelMatchmaking = useCallback(() => {
    intentionalCloseRef.current = true;
    clearReconnectTimers();
    clearOnlineSession();
    activeSessionRef.current = null;
    setIsReconnecting(false);
    if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'CANCEL_MATCH' }));
    }
    setIsSearchingMatch(false);
  }, [mode, clearReconnectTimers]);

  // Leave Room / Forfeit
  const handleLeaveRoom = useCallback(() => {
    intentionalCloseRef.current = true;
    clearReconnectTimers();
    clearOnlineSession();
    activeSessionRef.current = null;
    setIsReconnecting(false);
    if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'LEAVE_ROOM' }));
      } catch (e) {
        console.error('Error sending LEAVE_ROOM', e);
      }
    }
  }, [mode, clearReconnectTimers]);

  // Drink Mate (authoritative social mission tracking in online public matches)
  const handleDrinkMate = useCallback(() => {
    if (mode === 'online' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'DRINK_MATE' }));
    }
  }, [mode]);

  return {
    gameState,
    activePlayerId,
    connected,
    onlineRoomId,
    isWaitingForOpponent,
    isSearchingMatch,
    opponentDisconnected,
    opponentGraceSeconds,
    isReconnecting,
    reconnectSecondsLeft,
    errorMessage,
    dismissError,
    matchReward,
    cancelMatchmaking,
    handleLeaveRoom,
    dispatchAction,
    handleNextHand,
    handleRestartMatch,
    handleSendChat,
    handleDrinkMate
  };
}
