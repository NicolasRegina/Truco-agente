import React, { useCallback, useState } from 'react';
import { MatchConfig, BotDifficulty, PlayerId } from '@truco/core';
import { Lobby } from './components/Lobby';
import { TrucoTable } from './components/TrucoTable';
import { WaitingRoom } from './components/WaitingRoom';
import { MatchmakingModal } from './components/MatchmakingModal';
import { ModalDialog } from './components/ModalDialog';
import { ThemeId } from './themes/types';
import { useGameEngine } from './hooks/useGameEngine';
import { profileService } from './services/profileService';
import {
  clearOnlineSession,
  loadOnlineSession,
  type StoredOnlineSession
} from './services/onlineSessionStorage';

type Screen = 'lobby' | 'game';

function readInitialInviteRoom(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const room = params.get('room') || params.get('mesa');
  return room ? room.trim().toUpperCase() : null;
}

export const App: React.FC = () => {
  const [invitedRoomId, setInvitedRoomId] = useState<string | null>(readInitialInviteRoom);
  const [recoverySession, setRecoverySession] = useState<StoredOnlineSession | null>(() => {
    if (invitedRoomId) return null;
    return loadOnlineSession();
  });
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>(() => (recoverySession ? 'game' : 'lobby'));
  const [gameMode, setGameMode] = useState<'ai' | 'online'>(() => (recoverySession ? 'online' : 'ai'));
  const [isMatchmaking, setIsMatchmaking] = useState<boolean>(() => Boolean(recoverySession?.isMatchmaking));
  // Enforce authentic gaucho criollo deck until other themes have complete 40-card illustrations
  const [themeId] = useState<ThemeId>('gaucho');
  const [config, setConfig] = useState<MatchConfig>(() =>
    recoverySession?.config || {
      maxScore: 30,
      withFlor: false,
      p1Name: (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || profileService.getCached()?.playerName || 'Jugador 1',
      p2Name: 'Rodri De Paul'
    }
  );
  const [aiDifficulty, setAiDifficulty] = useState<BotDifficulty>('medio');
  const [onlineRoomId, setOnlineRoomId] = useState<string | undefined>(() => recoverySession?.roomId);
  const [myPlayerId, setMyPlayerId] = useState<PlayerId>(() => recoverySession?.playerId || 'p1');
  const [inviteName, setInviteName] = useState<string>(() => {
    return (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || profileService.getCached()?.playerName || 'Nico';
  });

  const handleSessionExpired = useCallback((message: string) => {
    setRecoverySession(null);
    setIsMatchmaking(false);
    setOnlineRoomId(undefined);
    setScreen('lobby');
    setLobbyNotice(message);
  }, []);

  const {
    gameState,
    activePlayerId,
    onlineRoomId: serverRoomId,
    isWaitingForOpponent,
    isSearchingMatch,
    opponentDisconnected,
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
  } = useGameEngine({
    mode: gameMode,
    config,
    aiDifficulty,
    roomId: onlineRoomId,
    myPlayerId,
    isMatchmaking,
    initialSession: recoverySession,
    onSessionExpired: handleSessionExpired
  });

  const getEffectivePlayerName = (name?: string) => {
    return (name && name.trim()) || (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || profileService.getCached()?.playerName || 'Jugador 1';
  };

  const resetBeforeNewGame = useCallback(() => {
    clearOnlineSession();
    setRecoverySession(null);
    setLobbyNotice(null);
    dismissError();
  }, [dismissError]);

  const handleStartAiGame = (matchConfig: MatchConfig, difficulty: BotDifficulty, playerName: string) => {
    resetBeforeNewGame();
    const isDif = difficulty === 'dificil' || difficulty === 'canchero';
    const isMed = difficulty === 'medio' || difficulty === 'intermedio';
    const botLabel = isDif ? 'Difícil' : isMed ? 'Medio' : 'Fácil';
    const effectiveName = getEffectivePlayerName(playerName);

    setConfig({
      ...matchConfig,
      p1Name: effectiveName,
      p2Name: `Bot ${botLabel}`
    });
    setAiDifficulty(difficulty);
    setGameMode('ai');
    setIsMatchmaking(false);
    setMyPlayerId('p1');
    setScreen('game');
  };

  const handleStartMatchmaking = (matchConfig: MatchConfig, playerName: string) => {
    resetBeforeNewGame();
    const effectiveName = getEffectivePlayerName(playerName);
    setConfig({
      ...matchConfig,
      p1Name: effectiveName,
      p2Name: 'Buscando rival...'
    });
    setGameMode('online');
    setIsMatchmaking(true);
    setOnlineRoomId(undefined);
    setMyPlayerId('p1');
    setScreen('game');
  };

  const handleCreateOnlineRoom = (matchConfig: MatchConfig, playerName: string) => {
    resetBeforeNewGame();
    const effectiveName = getEffectivePlayerName(playerName);
    setConfig({
      ...matchConfig,
      p1Name: effectiveName,
      p2Name: 'Esperando rival...'
    });
    setGameMode('online');
    setIsMatchmaking(false);
    setOnlineRoomId(undefined);
    setMyPlayerId('p1');
    setScreen('game');
  };

  const handleJoinOnlineRoom = (roomId: string, playerName: string) => {
    resetBeforeNewGame();
    setConfig((prev) => ({
      ...prev,
      p2Name: playerName
    }));
    setGameMode('online');
    setIsMatchmaking(false);
    setOnlineRoomId(roomId);
    setMyPlayerId('p2');
    setScreen('game');
  };

  const handleBackToLobby = () => {
    clearOnlineSession();
    setRecoverySession(null);
    dismissError();
    if (isMatchmaking && !serverRoomId) {
      cancelMatchmaking();
    } else if (gameMode === 'online') {
      handleLeaveRoom();
    }
    setIsMatchmaking(false);
    setScreen('lobby');
    setOnlineRoomId(undefined);
  };

  if (screen === 'lobby') {
    return (
      <div className="w-full h-full min-h-[100dvh] flex flex-col flex-1 overflow-hidden bg-[#0a0503]">
        <Lobby
          onStartAiGame={handleStartAiGame}
          onStartMatchmaking={handleStartMatchmaking}
          onCreateOnlineRoom={handleCreateOnlineRoom}
          onJoinOnlineRoom={handleJoinOnlineRoom}
          currentThemeId={themeId}
          notice={lobbyNotice}
          onDismissNotice={() => setLobbyNotice(null)}
        />

        {invitedRoomId && (() => {
          const handleRejectInvite = () => {
            setInvitedRoomId(null);
            if (typeof window !== 'undefined' && window.history.replaceState) {
              window.history.replaceState({}, document.title, window.location.pathname);
            }
          };

          return (
            <ModalDialog
              onClose={handleRejectInvite}
              labelledBy="invite-modal-title"
              lightDismiss={false}
              className="w-full max-w-sm"
            >
              <div className="bg-stone-950 border-2 border-amber-500/80 rounded-3xl max-w-sm w-full p-6 text-center text-amber-100 shadow-[0_20px_50px_rgba(0,0,0,0.9)] flex flex-col items-center gap-4 animate-speech">
                <div className="w-16 h-16 rounded-2xl bg-amber-500/20 border-2 border-amber-400 flex items-center justify-center text-3xl shadow-lg">
                  🧉
                </div>
                <div>
                  <span className="text-[10px] font-black tracking-wider uppercase text-amber-400 block mb-1">
                    Desafío Criollo Recibido
                  </span>
                  <h2 id="invite-modal-title" className="text-xl font-black text-amber-200 font-headline">
                    ¡Te invitaron a una mesa!
                  </h2>
                  <p className="text-xs text-stone-300 mt-1">
                    Mesa de juego: <strong className="text-amber-400 font-mono tracking-wider">{invitedRoomId}</strong>
                  </p>
                </div>

                <div className="w-full text-left">
                  <label htmlFor="invite-player-name" className="text-[11px] font-bold text-amber-300/90 block mb-1">
                    Tu apodo para la mesa:
                  </label>
                  <input
                    id="invite-player-name"
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    maxLength={15}
                    className="w-full bg-black/60 border border-amber-900/60 rounded-xl px-3 py-2 text-sm font-bold text-amber-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 focus-visible:border-amber-400"
                  />
                </div>

                <div className="w-full flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const effective = inviteName.trim() || 'Jugador 2';
                      if (typeof localStorage !== 'undefined') {
                        localStorage.setItem('truco_saved_player_name', effective);
                      }
                      profileService.updatePlayerName(effective);
                      const room = invitedRoomId;
                      handleRejectInvite();
                      handleJoinOnlineRoom(room, effective);
                    }}
                    className="w-full py-3 px-4 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 text-stone-950 font-black text-sm rounded-xl shadow-xl transition-transform active:scale-95 flex items-center justify-center gap-2"
                  >
                    <span>¡Aceptar y Entrar a Jugar!</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRejectInvite}
                    className="w-full py-2 text-xs text-stone-400 hover:text-stone-200 transition-colors"
                  >
                    Rechazar e ir al Menú
                  </button>
                </div>
              </div>
            </ModalDialog>
          );
        })()}
      </div>
    );
  }

  const overlayStatusBanners = (isReconnecting || errorMessage) ? (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[calc(100%-2rem)] flex flex-col items-center gap-2 pointer-events-none">
      {isReconnecting && (
        <div
          role="alert"
          className="pointer-events-auto w-full bg-amber-950/95 border border-amber-400 text-amber-100 rounded-2xl px-4 py-2 text-xs font-bold shadow-2xl text-center"
        >
          Reconectando... ({reconnectSecondsLeft}s)
        </div>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="pointer-events-auto w-full bg-red-950/95 border border-red-500/80 text-red-100 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-2xl flex items-center justify-between gap-3"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Cerrar error"
            className="px-2 py-0.5 rounded-lg bg-red-900/70 hover:bg-red-800 text-red-100 font-bold"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  ) : null;

  // If in online mode and searching for a public match, show MatchmakingModal!
  if (gameMode === 'online' && isMatchmaking && !recoverySession && (isSearchingMatch || !serverRoomId)) {
    return (
      <>
        {overlayStatusBanners}
        <MatchmakingModal
          playerName={config.p1Name || 'Jugador 1'}
          config={config}
          onCancel={handleBackToLobby}
        />
      </>
    );
  }

  // If in online private room and waiting for second player to connect, show Waiting Room screen!
  if (gameMode === 'online' && !isMatchmaking && isWaitingForOpponent) {
    return (
      <>
        {overlayStatusBanners}
        <WaitingRoom
          roomId={serverRoomId || onlineRoomId || '...'}
          config={config}
          playerName={config.p1Name || 'Jugador 1'}
          onCancel={handleBackToLobby}
        />
      </>
    );
  }

  return (
    <TrucoTable
      state={gameState}
      myPlayerId={activePlayerId}
      onAction={dispatchAction}
      onNextHand={handleNextHand}
      onRestartMatch={handleRestartMatch}
      onBackToLobby={handleBackToLobby}
      onLeaveRoom={handleLeaveRoom}
      onSendChat={handleSendChat}
      onDrinkMate={handleDrinkMate}
      onlineMatchReward={matchReward}
      isOnlineMultiplayer={gameMode === 'online'}
      opponentDisconnected={opponentDisconnected}
      isReconnecting={isReconnecting}
      reconnectSecondsLeft={reconnectSecondsLeft}
      errorMessage={errorMessage}
      onDismissError={dismissError}
      roomId={serverRoomId || onlineRoomId}
      themeId={themeId}
    />
  );
};
