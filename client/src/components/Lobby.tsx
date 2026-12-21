import React, { useEffect, useState } from 'react';
import { MatchConfig, BotDifficulty } from '@truco/core';
import {
  Bot,
  Globe,
  Play,
  Trophy,
  GraduationCap,
  Zap,
  User,
  Key,
  Swords,
  Coins,
  ShoppingBag,
  WifiOff,
  Sparkles,
  X,
  BookOpen
} from 'lucide-react';
import { StatsModal } from './StatsModal';
import { ProfileBazarModal } from './ProfileBazarModal';
import { RulesModal } from './RulesModal';
import { usePlayerProfile } from '../hooks/usePlayerProfile';
import { profileService } from '../services/profileService';
import { loadPlayerStats, type PlayerStats } from '../services/statsService';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { ThemeId } from '../themes/types';

export type GameMode = 'ai' | 'public' | 'online_create' | 'online_join';

interface LobbyProps {
  onStartAiGame: (config: MatchConfig, difficulty: BotDifficulty, playerName: string) => void;
  onStartMatchmaking: (config: MatchConfig, playerName: string) => void;
  onCreateOnlineRoom: (config: MatchConfig, playerName: string) => void;
  onJoinOnlineRoom: (roomId: string, playerName: string) => void;
  currentThemeId?: ThemeId;
  notice?: string | null;
  onDismissNotice?: () => void;
}

export const Lobby: React.FC<LobbyProps> = ({
  onStartAiGame,
  onStartMatchmaking,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  currentThemeId: _currentThemeId,
  notice = null,
  onDismissNotice
}) => {
  const [selectedMode, setSelectedMode] = useState<GameMode>('ai');
  const [playerName, setPlayerName] = useState(() => {
    return profileService.getCached()?.playerName || (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || 'Nico';
  });
  const [roomCode, setRoomCode] = useState('');
  const [maxScore, setMaxScore] = useState<15 | 30>(30);
  const [withFlor, setWithFlor] = useState<boolean>(false);
  const [aiDifficulty, setAiDifficulty] = useState<BotDifficulty>('medio');
  const [showStats, setShowStats] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [stats, setStats] = useState<PlayerStats>(loadPlayerStats());

  // Profile & Bazar modal state
  const profile = usePlayerProfile();
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileModalTab, setProfileModalTab] = useState<'profile' | 'missions' | 'bazar'>('profile');
  const hasClaimableMissions = profile?.missions.some(m => m.completed && !m.claimed);

  // Modo Aprendiz setting (persisted)
  const [coachMode, setCoachMode] = useState(() => {
    return typeof localStorage !== 'undefined' && localStorage.getItem('truco_coach_mode') === 'true';
  });

  const isOnline = useNetworkStatus();

  // If player goes offline and had an online mode selected, switch to vs Bot
  useEffect(() => {
    if (!isOnline && selectedMode !== 'ai') {
      setSelectedMode('ai');
    }
    if (isOnline) {
      setModeError(null);
    }
  }, [isOnline, selectedMode]);

  // Auto-detect invitation URL query parameter (?room=ABC123)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const urlRoom = params.get('room');
      if (urlRoom) {
        setRoomCode(urlRoom.toUpperCase());
        setSelectedMode('online_join');
      }
    }
  }, []);

  const [dailyBonus, setDailyBonus] = useState<{ coins: number; streak: number } | null>(null);

  // Daily retention login bonus (server-authoritative)
  useEffect(() => {
    let cancelled = false;
    profileService.claimDailyLoginBonus().then((res) => {
      if (!cancelled && res.awarded) {
        setDailyBonus({ coins: res.coins, streak: res.streak });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [nameError, setNameError] = useState<string | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [roomCodeError, setRoomCodeError] = useState<string | null>(null);

  // Sync playerName when profile loads or updates (e.g. from Mi Perfil modal)
  useEffect(() => {
    if (profile?.playerName && profile.playerName !== 'Gaucho' && profile.playerName !== playerName) {
      setPlayerName(profile.playerName);
      setNameError(null);
    }
  }, [profile?.playerName]);

  const handlePlayerNameChange = (val: string) => {
    setPlayerName(val);
    const trimmed = val.trim();
    if (!trimmed) {
      setNameError('El apodo es obligatorio');
    } else if (trimmed.length < 2) {
      setNameError('Mínimo 2 caracteres');
    } else {
      setNameError(null);
      profileService.updatePlayerName(trimmed);
    }
  };

  const handlePlayerNameBlur = () => {
    const trimmed = playerName.trim();
    if (!trimmed || trimmed.length < 2) {
      const fallback = profile?.playerName || (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || 'Nico';
      setPlayerName(fallback);
      setNameError(null);
    }
  };

  const handleCoachToggle = () => {
    const next = !coachMode;
    setCoachMode(next);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('truco_coach_mode', String(next));
    }
  };

  const handleStart = () => {
    const trimmedName = playerName.trim();
    if (!trimmedName || trimmedName.length < 2) {
      setNameError('El apodo es obligatorio (mínimo 2 caracteres)');
      return;
    }

    if (!isOnline && selectedMode !== 'ai') {
      setModeError('Esta modalidad requiere conexión a internet. Para jugar sin conexión seleccioná el modo "vs Bot".');
      setSelectedMode('ai');
      return;
    }

    const isDif = aiDifficulty === 'dificil' || aiDifficulty === 'canchero';
    const isMed = aiDifficulty === 'medio' || aiDifficulty === 'intermedio';
    const botLabel = isDif ? 'Difícil' : isMed ? 'Medio' : 'Fácil';

    const config: MatchConfig = {
      maxScore,
      withFlor,
      p1Name: trimmedName,
      p2Name: selectedMode === 'ai'
        ? `Bot ${botLabel}`
        : 'Rival'
    };

    if (selectedMode === 'ai') {
      onStartAiGame(config, aiDifficulty, trimmedName);
    } else if (selectedMode === 'public') {
      onStartMatchmaking(config, trimmedName);
    } else if (selectedMode === 'online_create') {
      onCreateOnlineRoom(config, trimmedName);
    } else if (selectedMode === 'online_join') {
      if (!roomCode.trim()) {
        setRoomCodeError('Por favor ingresá un código de sala');
        return;
      }
      setRoomCodeError(null);
      onJoinOnlineRoom(roomCode.trim().toUpperCase(), trimmedName);
    }
  };

  return (
    <div
      style={{
        backgroundColor: '#0a0503',
        backgroundImage: 'radial-gradient(ellipse at 50% 18%, rgba(35, 18, 5, 0.65), rgba(8, 4, 2, 0.95)), url(/themes/gaucho/table_bg.jpg)',
        backgroundSize: 'cover',
        backgroundPosition: 'center'
      }}
      className="w-full max-w-full h-full min-h-[100dvh] flex-1 flex flex-col items-center justify-between p-2.5 sm:p-6 overflow-x-hidden overflow-y-auto relative text-amber-100 safe-top safe-bottom safe-px selection:bg-amber-500 selection:text-stone-950 bg-[#0a0503]"
    >
      {/* Overhead Tavern Ambient Spotlight (Constrained to screen bounds) */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-[500px] sm:max-w-[700px] h-[350px] sm:h-[400px] bg-amber-500/12 blur-[100px] sm:blur-[130px] pointer-events-none rounded-full"></div>

      {/* Top Utility Header Bar - Dynamically fits 360px - 430px mobile screens without overflow */}
      <header className="w-full max-w-md sm:max-w-lg flex items-center justify-between z-20 mb-1.5 sm:mb-2 px-0.5 sm:px-1 gap-1.5 shrink-0">
        {/* Profile & Coins Badge */}
        <button
          onClick={() => {
            setProfileModalTab('profile');
            setShowProfileModal(true);
          }}
          className="px-2 py-1 sm:px-3 sm:py-1 rounded-full bg-stone-900/90 hover:bg-stone-800 border border-amber-500/50 text-amber-200 shadow-xl flex items-center gap-1.5 sm:gap-2 text-xs font-bold transition-all active:scale-95 group relative shrink min-w-0"
          title="Ver perfil y misiones"
        >
          <div className="flex items-center gap-1 font-mono text-amber-300 shrink-0">
            <Coins className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
            <span>{profile?.coins ?? 5}</span>
          </div>
          <span className="w-px h-3 bg-amber-900/80 shrink-0"></span>
          <span className="truncate max-w-[65px] min-[370px]:max-w-[85px] min-[410px]:max-w-[120px] text-amber-100 text-[10px] sm:text-xs">
            {profile?.equippedTitle || 'Gaucho'}
          </span>
          {hasClaimableMissions && (
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping absolute -top-0.5 -right-0.5"></span>
          )}
        </button>

        {/* Right Buttons: Bazar, Récords & Reglas */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            onClick={() => {
              setProfileModalTab('bazar');
              setShowProfileModal(true);
            }}
            className="px-2 py-1 sm:px-2.5 sm:py-1 rounded-full bg-amber-950/80 hover:bg-amber-900/90 border border-amber-500/60 text-amber-300 shadow-xl flex items-center gap-1 text-xs font-bold transition-all active:scale-95"
            title="Tienda"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-[10px] sm:text-xs">Tienda</span>
          </button>

          <button
            onClick={() => {
              setStats(loadPlayerStats());
              setShowStats(true);
            }}
            className="px-2 py-1 sm:px-2.5 sm:py-1 rounded-full bg-stone-900/90 hover:bg-stone-800 border border-amber-500/50 text-amber-300 shadow-xl flex items-center gap-1 text-xs font-bold transition-all active:scale-95"
            title="Ver estadísticas y récords"
          >
            <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="font-mono text-[10px] sm:text-xs hidden min-[360px]:inline">Récords</span>
          </button>

          <button
            onClick={() => setShowRules(true)}
            className="px-2 py-1 sm:px-2.5 sm:py-1 rounded-full bg-stone-900/90 hover:bg-stone-800 border border-amber-500/50 text-amber-300 shadow-xl flex items-center gap-1 text-xs font-bold transition-all active:scale-95"
            title="Manual de reglas y jerarquía del Truco"
          >
            <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-[10px] sm:text-xs">Reglas</span>
          </button>
        </div>
      </header>

      {/* Central Game Setup Hub - Fills and balances vertical space across tall devices (19.5:9 / 20:9) */}
      <div className="w-full max-w-md flex-1 flex flex-col justify-center my-auto z-10 py-1 sm:py-2 gap-1.5 sm:gap-2.5">
        {/* Hero Brand Section: Grand Title */}
        <div className="text-center my-1 sm:my-2 max-w-lg z-10 flex flex-col items-center">
          {/* Grand Chiseled Golden Title */}
          <h1 className="text-3xl sm:text-5xl font-black text-transparent bg-clip-text bg-gradient-to-b from-amber-100 via-amber-300 to-amber-500 tracking-wider font-headline drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)]">
            TRUCO ARGENTINO
          </h1>
          <p className="text-[11px] sm:text-xs text-amber-200/80 font-medium max-w-sm mt-0.5">
            Picardía, señas, mentiras criollas y tanteador tradicional
          </p>
        </div>

      {/* Session / Recovery Notice Banner */}
      {notice && (
        <div
          role="alert"
          className="w-full max-w-md mb-2 bg-red-950/95 border border-red-500/80 rounded-2xl px-3.5 py-2.5 text-xs text-red-100 flex items-center justify-between gap-2.5 shadow-xl z-20"
        >
          <span className="leading-snug">{notice}</span>
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              aria-label="Cerrar aviso"
              className="p-1 rounded-lg hover:bg-red-900/70 text-red-200 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Offline Mode Banner */}
      {!isOnline && (
        <div className="w-full max-w-md mb-2 bg-gradient-to-r from-amber-950/95 via-stone-900/95 to-amber-950/95 border-2 border-amber-500/60 rounded-2xl px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2.5 shadow-xl z-20 animate-speech">
          <div className="p-1.5 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-400/40 shrink-0">
            <WifiOff className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <span className="font-black text-amber-300 block text-xs">Modo Sin Conexión (Offline)</span>
            <span className="text-[10px] text-stone-300 leading-tight block">
              Podés jugar contra el Bot con todas las cartas, sonidos e IA de forma 100% offline.
            </span>
          </div>
        </div>
      )}

      {/* Daily Login Reward Banner */}
      {dailyBonus && (
        <div className="w-full max-w-md mb-2 bg-gradient-to-r from-amber-950 via-stone-900 to-amber-950 border-2 border-amber-400/80 rounded-2xl p-3 text-xs text-amber-200 flex items-center justify-between gap-2 shadow-2xl z-20 animate-speech">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/40 shrink-0">
              <Sparkles className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <span className="font-black text-amber-300 block text-xs">
                ¡Bienvenido a la Pulpería! (+{dailyBonus.coins} 🪙)
              </span>
              <span className="text-[10px] text-stone-300 leading-tight block">
                Propina diaria por volver hoy • Racha: <strong className="text-amber-200">{dailyBonus.streak} días seguidos 🔥</strong>
              </span>
            </div>
          </div>
          <button
            onClick={() => setDailyBonus(null)}
            className="p-1 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition-colors shrink-0"
            title="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Luxury Wooden-Leather Form Card */}
      <div className="w-full max-w-md bg-stone-950/90 backdrop-blur-2xl rounded-3xl p-4 sm:p-5 shadow-[0_25px_60px_rgba(0,0,0,0.85)] border-2 border-amber-500/40 flex flex-col gap-3.5 z-10 relative ring-1 ring-amber-400/20">
        {/* Section 1: Mode Selector (Mano a mano vs Bot, Pública en Línea, Mesa Privada) */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/90 flex items-center gap-1">
              <Swords className="w-3 h-3 text-amber-400" />
              <span>Modalidad de Partida</span>
            </label>
            <span className="text-[9px] text-stone-400 font-mono">1 vs 1</span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {/* Mode 1: vs Bot */}
            <button
              onClick={() => setSelectedMode('ai')}
              className={`p-2 sm:p-2.5 rounded-2xl flex flex-col items-center gap-1 border font-extrabold text-xs transition-all relative ${
                selectedMode === 'ai'
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 text-stone-950 border-amber-200 shadow-[0_4px_15px_rgba(245,158,11,0.35)] scale-[1.02]'
                  : 'bg-stone-900/70 text-stone-300 border-stone-800 hover:border-amber-700/60 hover:bg-stone-800/80'
              }`}
            >
              <div className={`p-1 rounded-xl ${selectedMode === 'ai' ? 'bg-stone-950/20' : 'bg-stone-800 text-amber-400'}`}>
                <Bot className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span className="text-[11px] sm:text-xs font-black">vs Bot</span>
              <span className={`text-[8px] sm:text-[9px] uppercase font-bold tracking-tight ${selectedMode === 'ai' ? 'text-stone-900' : isOnline ? 'text-stone-400' : 'text-amber-400 font-black'}`}>
                {isOnline ? 'Práctica IA' : '100% Offline'}
              </span>
            </button>

            {/* Mode 2: Partida Pública */}
            <button
              aria-describedby={modeError ? 'lobby-mode-error' : undefined}
              onClick={() => {
                if (!isOnline) {
                  setModeError('El modo multijugador online requiere internet. Podés jugar sin conexión contra el Bot.');
                  return;
                }
                setModeError(null);
                setSelectedMode('public');
              }}
              className={`p-2 sm:p-2.5 rounded-2xl flex flex-col items-center gap-1 border font-extrabold text-xs transition-all relative ${
                !isOnline ? 'opacity-50 cursor-not-allowed' : ''
              } ${
                selectedMode === 'public'
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 text-stone-950 border-amber-200 shadow-[0_4px_15px_rgba(245,158,11,0.35)] scale-[1.02]'
                  : 'bg-stone-900/70 text-stone-300 border-stone-800 hover:border-amber-700/60 hover:bg-stone-800/80'
              }`}
              title={!isOnline ? 'Requiere conexión a internet' : 'Buscar partida online rápida'}
            >
              {isOnline ? (
                <div className="absolute top-1.5 right-1.5 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </div>
              ) : (
                <span className="absolute top-1 right-1 text-[7px] px-1 py-0.2 rounded bg-stone-800 text-stone-400 font-bold border border-stone-700">
                  Offline
                </span>
              )}

              <div className={`p-1 rounded-xl ${selectedMode === 'public' ? 'bg-stone-950/20' : 'bg-stone-800 text-amber-400'}`}>
                <Zap className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
              </div>
              <span className="text-[11px] sm:text-xs font-black">Pública</span>
              <span className={`text-[8px] sm:text-[9px] uppercase font-bold tracking-tight ${selectedMode === 'public' ? 'text-stone-900' : isOnline ? 'text-emerald-400' : 'text-stone-500'}`}>
                {isOnline ? 'Cola Rápida' : 'Sin Internet'}
              </span>
            </button>

            {/* Mode 3: Mesa Privada */}
            <button
              aria-describedby={modeError ? 'lobby-mode-error' : undefined}
              onClick={() => {
                if (!isOnline) {
                  setModeError('El modo de sala privada requiere internet. Podés jugar sin conexión contra el Bot.');
                  return;
                }
                setModeError(null);
                setSelectedMode(selectedMode.startsWith('online') ? selectedMode : 'online_create');
              }}
              className={`p-2 sm:p-2.5 rounded-2xl flex flex-col items-center gap-1 border font-extrabold text-xs transition-all relative ${
                !isOnline ? 'opacity-50 cursor-not-allowed' : ''
              } ${
                selectedMode.startsWith('online')
                  ? 'bg-gradient-to-b from-amber-400 to-amber-600 text-stone-950 border-amber-200 shadow-[0_4px_15px_rgba(245,158,11,0.35)] scale-[1.02]'
                  : 'bg-stone-900/70 text-stone-300 border-stone-800 hover:border-amber-700/60 hover:bg-stone-800/80'
              }`}
              title={!isOnline ? 'Requiere conexión a internet' : 'Crear o unirse a sala privada'}
            >
              {!isOnline && (
                <span className="absolute top-1 right-1 text-[7px] px-1 py-0.2 rounded bg-stone-800 text-stone-400 font-bold border border-stone-700">
                  Offline
                </span>
              )}
              <div className={`p-1 rounded-xl ${selectedMode.startsWith('online') ? 'bg-stone-950/20' : 'bg-stone-800 text-amber-400'}`}>
                <Globe className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span className="text-[11px] sm:text-xs font-black">Privada</span>
              <span className={`text-[8px] sm:text-[9px] uppercase font-bold tracking-tight ${selectedMode.startsWith('online') ? 'text-stone-900' : isOnline ? 'text-stone-400' : 'text-stone-500'}`}>
                {isOnline ? 'Con Amigos' : 'Sin Internet'}
              </span>
            </button>
          </div>
          {modeError && (
            <p
              id="lobby-mode-error"
              role="alert"
              className="mt-1.5 text-[11px] font-semibold text-red-300 bg-red-950/50 border border-red-500/50 rounded-xl px-2.5 py-1.5"
            >
              {modeError}
            </p>
          )}
        </div>

        {/* Public Match info banner */}
        {selectedMode === 'public' && (
          <div className="p-2.5 rounded-2xl bg-amber-950/35 border border-amber-500/40 text-xs text-amber-200 animate-speech flex items-center gap-2.5 shadow-inner">
            <div className="p-1.5 rounded-xl bg-amber-500/20 text-amber-300 shrink-0">
              <Zap className="w-4 h-4 fill-current" />
            </div>
            <span className="text-[11px] leading-tight">
              <strong>Matchmaking en la pulpería:</strong> Se te emparejará de inmediato con el próximo jugador que busque partida.
            </span>
          </div>
        )}

        {/* Online Private sub-tabs (Crear vs Unirse) */}
        {selectedMode.startsWith('online') && (
          <div className="flex bg-black/65 p-1 rounded-2xl border border-amber-900/60 animate-speech shadow-inner">
            <button
              onClick={() => setSelectedMode('online_create')}
              className={`flex-1 py-1.5 text-xs font-black rounded-xl transition-all ${
                selectedMode === 'online_create'
                  ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-stone-950 shadow-md font-extrabold'
                  : 'text-stone-400 hover:text-amber-200'
              }`}
            >
              Crear Sala Privada
            </button>
            <button
              onClick={() => setSelectedMode('online_join')}
              className={`flex-1 py-1.5 text-xs font-black rounded-xl transition-all ${
                selectedMode === 'online_join'
                  ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-stone-950 shadow-md font-extrabold'
                  : 'text-stone-400 hover:text-amber-200'
              }`}
            >
              Unirse con Código
            </button>
          </div>
        )}

        {/* Player Name Input */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <label
              htmlFor="lobby-player-name"
              className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/80 flex items-center gap-1"
            >
              <User className="w-3 h-3 text-amber-400" />
              <span>Tu Apodo en la Mesa <span className="text-red-400">*</span></span>
            </label>
            {nameError && (
              <span id="lobby-player-name-error" role="alert" className="text-[10px] font-bold text-red-400 animate-pulse">
                ⚠️ {nameError}
              </span>
            )}
          </div>
          <div className="relative">
            <input
              id="lobby-player-name"
              type="text"
              required
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'lobby-player-name-error' : undefined}
              value={playerName}
              onChange={(e) => handlePlayerNameChange(e.target.value)}
              onBlur={handlePlayerNameBlur}
              placeholder="Ingresá tu apodo"
              maxLength={15}
              className={`w-full bg-black/60 border rounded-xl px-3.5 py-2 text-amber-100 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 focus:ring-2 shadow-inner transition-colors ${
                nameError
                  ? 'border-red-500/90 focus:ring-red-500/80 bg-red-950/20'
                  : 'border-amber-700/60 focus:ring-amber-400 focus:border-transparent placeholder:text-stone-500'
              }`}
            />
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-500 text-[10px] font-mono select-none">
              {playerName.length}/15
            </div>
          </div>
        </div>

        {/* Room Code for Online Join */}
        {selectedMode === 'online_join' && (
          <div className="flex flex-col gap-1 animate-speech">
            <label
              htmlFor="lobby-room-code"
              className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/80 flex items-center gap-1"
            >
              <Key className="w-3 h-3 text-amber-400" />
              <span>Código de Sala (6 letras)</span>
            </label>
            <input
              id="lobby-room-code"
              type="text"
              aria-invalid={Boolean(roomCodeError)}
              aria-describedby={roomCodeError ? 'lobby-room-code-error' : undefined}
              value={roomCode}
              onChange={(e) => {
                setRoomCode(e.target.value.toUpperCase());
                if (roomCodeError) setRoomCodeError(null);
              }}
              placeholder="EJ: ABC123"
              maxLength={6}
              className={`w-full bg-black/70 border-2 rounded-xl px-3.5 py-2 text-amber-200 text-center font-mono text-base sm:text-lg tracking-widest font-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 focus:ring-2 placeholder:text-stone-600 shadow-inner ${
                roomCodeError ? 'border-red-500 focus:ring-red-400' : 'border-amber-500/70 focus:ring-amber-400'
              }`}
            />
            {roomCodeError && (
              <span id="lobby-room-code-error" role="alert" className="text-[11px] font-bold text-red-400">
                {roomCodeError}
              </span>
            )}
          </div>
        )}

        {/* AI Difficulty Selector (When vs AI is selected) */}
        {selectedMode === 'ai' && (
          <div className="animate-speech">
            <label className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/80 mb-1 block">
              Dificultad del Rival
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['facil', 'medio', 'dificil'] as BotDifficulty[]).map((dif) => {
                const isSelected =
                  aiDifficulty === dif ||
                  (dif === 'facil' && aiDifficulty === 'novato') ||
                  (dif === 'medio' && aiDifficulty === 'intermedio') ||
                  (dif === 'dificil' && aiDifficulty === 'canchero');

                return (
                  <button
                    key={dif}
                    onClick={() => setAiDifficulty(dif)}
                    className={`py-2 px-1.5 rounded-2xl text-xs font-black border transition-all flex flex-col items-center gap-0.5 ${
                      isSelected
                        ? 'bg-gradient-to-b from-amber-600 to-amber-700 text-white border-amber-300 shadow-md ring-1 ring-amber-300 scale-[1.02]'
                        : 'bg-stone-900/60 text-stone-300 border-stone-800 hover:border-amber-700/50 hover:bg-stone-800/80'
                    }`}
                  >
                    <span className="text-base sm:text-lg">
                      {dif === 'dificil' ? '⚔️' : dif === 'medio' ? '🤠' : '🌱'}
                    </span>
                    <span className="capitalize font-black text-[11px] sm:text-xs">
                      {dif === 'dificil' ? 'Difícil' : dif === 'medio' ? 'Medio' : 'Fácil'}
                    </span>
                    <span className="text-[8px] text-amber-200/60 font-normal">
                      {dif === 'dificil' ? 'Picante y bife' : dif === 'medio' ? 'Sereno' : 'Tranqui'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Match Settings: Points (30 vs 15) & Flor */}
        {selectedMode !== 'online_join' && (
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-amber-900/50">
            {/* Puntos (30 vs 15) */}
            <div>
              <label className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/80 mb-1 block">
                Objetivo
              </label>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setMaxScore(30)}
                  className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-black border transition-all flex flex-col items-center ${
                    maxScore === 30
                      ? 'bg-amber-600 text-stone-950 border-amber-300 font-extrabold shadow-md'
                      : 'bg-stone-900/60 text-stone-400 border-stone-800 hover:border-stone-700'
                  }`}
                >
                  <span>30 Pts</span>
                  <span className="text-[8px] font-normal opacity-80">Completa</span>
                </button>
                <button
                  onClick={() => setMaxScore(15)}
                  className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-black border transition-all flex flex-col items-center ${
                    maxScore === 15
                      ? 'bg-amber-600 text-stone-950 border-amber-300 font-extrabold shadow-md'
                      : 'bg-stone-900/60 text-stone-400 border-stone-800 hover:border-stone-700'
                  }`}
                >
                  <span>15 Pts</span>
                  <span className="text-[8px] font-normal opacity-80">Malas</span>
                </button>
              </div>
            </div>

            {/* Flor Criolla */}
            <div>
              <label className="text-[10px] sm:text-xs font-black uppercase tracking-wider text-amber-300/80 mb-1 block">
                Flor Criolla
              </label>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setWithFlor(true)}
                  className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-black border transition-all flex flex-col items-center ${
                    withFlor
                      ? 'bg-amber-600 text-stone-950 border-amber-300 font-extrabold shadow-md'
                      : 'bg-stone-900/60 text-stone-400 border-stone-800 hover:border-stone-700'
                  }`}
                >
                  <span>Con Flor</span>
                  <span className="text-[8px] font-normal opacity-80">3 del palo</span>
                </button>
                <button
                  onClick={() => setWithFlor(false)}
                  className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-black border transition-all flex flex-col items-center ${
                    !withFlor
                      ? 'bg-amber-600 text-stone-950 border-amber-300 font-extrabold shadow-md'
                      : 'bg-stone-900/60 text-stone-400 border-stone-800 hover:border-stone-700'
                  }`}
                >
                  <span>Sin Flor</span>
                  <span className="text-[8px] font-normal opacity-80">A cara perro</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modo Aprendiz Toggle Box */}
        <div
          onClick={handleCoachToggle}
          className={`p-2.5 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${
            coachMode
              ? 'bg-amber-950/40 border-amber-400/80 ring-1 ring-amber-400/40 shadow-inner'
              : 'bg-stone-900/50 border-stone-800 hover:border-stone-700'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-xl transition-colors ${coachMode ? 'bg-amber-500 text-stone-950 font-bold shadow' : 'bg-stone-800 text-stone-400'}`}>
              <GraduationCap className="w-4 h-4" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-black text-amber-200">Modo Aprendiz</span>
                <span className="text-[8px] px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 font-bold uppercase tracking-wider">
                  Consejos en vivo
                </span>
              </div>
              <span className="text-[10px] text-stone-400 leading-tight">
                Glow en cartas recomendadas y sugerencias de Envido / Truco
              </span>
            </div>
          </div>

          {/* Toggle switch */}
          <div className={`w-9 h-5 rounded-full p-0.5 transition-colors relative ${coachMode ? 'bg-amber-500' : 'bg-stone-700'}`}>
            <div className={`w-4 h-4 rounded-full bg-stone-950 shadow-md transform transition-transform ${coachMode ? 'translate-x-4' : 'translate-x-0'}`}></div>
          </div>
        </div>

        {/* Primary CTA Play Button with 3D Emboss & Dynamic Action text */}
        <button
          onClick={handleStart}
          disabled={!playerName.trim() || playerName.trim().length < 2}
          className={`w-full py-3.5 px-6 mt-1 text-stone-950 font-black text-base sm:text-lg rounded-2xl border-2 transition-all flex items-center justify-center gap-2.5 ${
            !playerName.trim() || playerName.trim().length < 2
              ? 'bg-stone-800 text-stone-500 border-stone-700 cursor-not-allowed opacity-60 shadow-none'
              : 'bg-gradient-to-r from-amber-400 via-amber-500 to-amber-600 hover:from-amber-300 hover:to-amber-500 active:scale-98 border-amber-200 shadow-[0_10px_25px_rgba(245,158,11,0.35)] cursor-pointer'
          }`}
        >
          {selectedMode === 'public' ? (
            <>
              <Zap className="w-5 h-5 fill-current" />
              <span>Buscar Rival en Línea</span>
            </>
          ) : selectedMode === 'online_join' ? (
            <>
              <Key className="w-5 h-5 fill-current" />
              <span>Unirse a la Mesa</span>
            </>
          ) : selectedMode === 'online_create' ? (
            <>
              <Globe className="w-5 h-5" />
              <span>Crear Mesa Privada</span>
            </>
          ) : (
            <>
              <Play className="w-5 h-5 fill-current" />
              <span>Sentarse a la Mesa</span>
            </>
          )}
        </button>
      </div>
      </div>

      {/* Footer - Positioned cleanly at the safe base of the screen */}
      <footer className="w-full shrink-0 pt-2 pb-1 text-center text-[11px] text-amber-200/60 font-medium flex items-center justify-center gap-2 select-none z-10">
        <span>Mano a mano sin 8s ni 9s</span>
        <span className="text-amber-500/40">•</span>
        <span>Desarrollado por <strong className="text-amber-300/90 font-semibold tracking-wide">nicosmico</strong></span>
      </footer>

      {/* Stats Modal */}
      {showStats && (
        <StatsModal stats={stats} onClose={() => setShowStats(false)} />
      )}

      {/* Profile & Bazar Modal */}
      {showProfileModal && profile && (
        <ProfileBazarModal
          profile={profile}
          initialTab={profileModalTab}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {/* Rules & Hierarchy Modal */}
      {showRules && (
        <RulesModal onClose={() => setShowRules(false)} />
      )}
    </div>
  );
};
