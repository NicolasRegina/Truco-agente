import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import { createInitialGameState, type MatchConfig } from '@truco/core';
import {
  ONLINE_SESSION_KEY,
  loadOnlineSession,
  saveOnlineSession,
  type StoredOnlineSession
} from '../src/services/onlineSessionStorage';
import { profileService } from '../src/services/profileService';
import { DISCONNECT_GRACE_MS, useGameEngine } from '../src/hooks/useGameEngine';
import { Lobby } from '../src/components/Lobby';
import { TrucoTable } from '../src/components/TrucoTable';
import { App } from '../src/App';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: Array<{ type: string; payload?: any }> = [];
  onopen: ((ev?: any) => any) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((ev?: any) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  async simulateOpen() {
    this.readyState = MockWebSocket.OPEN;
    await this.onopen?.();
  }

  simulateMessage(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  simulateUnexpectedClose() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
}

const baseConfig: MatchConfig = {
  maxScore: 30,
  withFlor: false,
  p1Name: 'Nico',
  p2Name: 'Rival'
};

describe('Ticket #17: online reconnect (sessionStorage) and non-blocking accessible errors', () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalAlert = window.alert;

  beforeEach(() => {
    MockWebSocket.instances = [];
    sessionStorage.clear();
    localStorage.clear();
    vi.useFakeTimers();
    (globalThis as any).WebSocket = MockWebSocket;
    window.alert = vi.fn();
    vi.spyOn(profileService, 'getOrCreateDeviceToken').mockResolvedValue('dev-tok-123');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    globalThis.WebSocket = originalWebSocket;
    window.alert = originalAlert;
  });

  it('persists active online session strictly in sessionStorage (not localStorage)', async () => {
    renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        isMatchmaking: true,
        wsUrl: 'ws://test.local'
      })
    );

    const ws = MockWebSocket.instances[0];
    await act(async () => {
      await ws.simulateOpen();
    });
    expect(ws.sent[0]).toMatchObject({
      type: 'FIND_MATCH',
      payload: { deviceToken: 'dev-tok-123' }
    });

    act(() => {
      ws.simulateMessage({
        type: 'MATCH_FOUND',
        payload: {
          roomId: 'ROOM42',
          playerId: 'p1',
          token: 'rec-tok-xyz',
          config: baseConfig
        }
      });
    });

    expect(loadOnlineSession()).toEqual({
      roomId: 'ROOM42',
      playerId: 'p1',
      token: 'rec-tok-xyz',
      isMatchmaking: true,
      config: baseConfig
    });
    expect(localStorage.getItem(ONLINE_SESSION_KEY)).toBeNull();
  });

  it('automatically reconnects within 15s grace window after unexpected WS close', async () => {
    const { result } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        isMatchmaking: false,
        wsUrl: 'ws://test.local'
      })
    );

    const ws1 = MockWebSocket.instances[0];
    await act(async () => {
      await ws1.simulateOpen();
    });
    act(() => {
      ws1.simulateMessage({
        type: 'ROOM_CREATED',
        payload: { roomId: 'PRIV11', playerId: 'p1', token: 'tok-11', config: baseConfig }
      });
      ws1.simulateMessage({
        type: 'GAME_STATE',
        payload: { ...createInitialGameState(baseConfig), yourPlayerId: 'p1' }
      });
    });

    // Desconexión inesperada
    act(() => {
      ws1.simulateUnexpectedClose();
    });
    expect(result.current.isReconnecting).toBe(true);
    expect(MockWebSocket.instances.length).toBe(1);

    // Backoff fires reconnect attempt
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(MockWebSocket.instances.length).toBe(2);

    const ws2 = MockWebSocket.instances[1];
    await act(async () => {
      await ws2.simulateOpen();
    });
    expect(ws2.sent[0]).toEqual({
      type: 'RECONNECT',
      payload: {
        roomId: 'PRIV11',
        playerId: 'p1',
        token: 'tok-11',
        deviceToken: 'dev-tok-123'
      }
    });

    // Server confirms reconnect; banner stays visible until GAME_STATE arrives
    act(() => {
      ws2.simulateMessage({
        type: 'ROOM_JOINED',
        payload: { roomId: 'PRIV11', playerId: 'p1', token: 'tok-11', config: baseConfig, p2Name: 'Rival' }
      });
    });
    expect(result.current.isReconnecting).toBe(true);

    act(() => {
      ws2.simulateMessage({
        type: 'GAME_STATE',
        payload: { ...createInitialGameState(baseConfig), yourPlayerId: 'p1' }
      });
    });
    expect(result.current.isReconnecting).toBe(false);
    expect(result.current.errorMessage).toBeNull();
  });

  it('recovers an active session from sessionStorage after F5 reload', async () => {
    const saved: StoredOnlineSession = {
      roomId: 'F5ROOM',
      playerId: 'p2',
      token: 'f5-tok',
      isMatchmaking: false,
      config: baseConfig
    };
    saveOnlineSession(saved);

    const { result } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        roomId: saved.roomId,
        myPlayerId: saved.playerId,
        isMatchmaking: false,
        initialSession: saved,
        wsUrl: 'ws://test.local'
      })
    );

    expect(result.current.isReconnecting).toBe(true);
    const ws = MockWebSocket.instances[0];
    await act(async () => {
      await ws.simulateOpen();
    });
    expect(ws.sent[0]).toEqual({
      type: 'RECONNECT',
      payload: {
        roomId: 'F5ROOM',
        playerId: 'p2',
        token: 'f5-tok',
        deviceToken: 'dev-tok-123'
      }
    });
  });

  it('clears sessionStorage and calls onSessionExpired on server rejection or 15s timeout', async () => {
    const onExpired = vi.fn();
    const saved: StoredOnlineSession = {
      roomId: 'EXPIRE',
      playerId: 'p1',
      token: 'tok-exp',
      isMatchmaking: true,
      config: baseConfig
    };
    saveOnlineSession(saved);

    // Transient non-fatal ERROR during reconnect does NOT wipe sessionStorage
    const { result: resTransient, unmount: unmountTransient } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        roomId: saved.roomId,
        myPlayerId: saved.playerId,
        isMatchmaking: true,
        initialSession: saved,
        onSessionExpired: onExpired,
        wsUrl: 'ws://test.local'
      })
    );
    const wsTransient = MockWebSocket.instances[0];
    await act(async () => {
      await wsTransient.simulateOpen();
    });
    act(() => {
      wsTransient.simulateMessage({
        type: 'ERROR',
        payload: { message: 'Demasiadas acciones. Bajá un cambio.' }
      });
    });
    expect(loadOnlineSession()).toEqual(saved);
    expect(resTransient.current.errorMessage).toBe('Demasiadas acciones. Bajá un cambio.');
    unmountTransient();
    MockWebSocket.instances = [];

    // Fatal server rejection clears sessionStorage and calls onSessionExpired
    const { unmount } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        roomId: saved.roomId,
        myPlayerId: saved.playerId,
        isMatchmaking: true,
        initialSession: saved,
        onSessionExpired: onExpired,
        wsUrl: 'ws://test.local'
      })
    );

    const ws = MockWebSocket.instances[0];
    await act(async () => {
      await ws.simulateOpen();
    });
    act(() => {
      ws.simulateMessage({
        type: 'ERROR',
        payload: { message: 'Fallo al reconectar (token inválido o expirado)' }
      });
    });

    expect(loadOnlineSession()).toBeNull();
    expect(onExpired).toHaveBeenCalledWith('Fallo al reconectar (token inválido o expirado)');
    expect(window.alert).not.toHaveBeenCalled();
    unmount();

    // Timeout after 15s grace window
    MockWebSocket.instances = [];
    const onTimeout = vi.fn();
    saveOnlineSession(saved);
    renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        roomId: saved.roomId,
        myPlayerId: saved.playerId,
        isMatchmaking: true,
        initialSession: saved,
        onSessionExpired: onTimeout,
        wsUrl: 'ws://test.local'
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + 1000);
    });
    expect(loadOnlineSession()).toBeNull();
    expect(onTimeout).toHaveBeenCalledTimes(1);
    expect(onTimeout.mock.calls[0][0]).toContain('15s');
  });

  it('clears sessionStorage and does not reconnect on Abandono or fin de partida', async () => {
    const { result } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        wsUrl: 'ws://test.local'
      })
    );

    const ws1 = MockWebSocket.instances[0];
    await act(async () => {
      await ws1.simulateOpen();
    });
    act(() => {
      ws1.simulateMessage({
        type: 'ROOM_CREATED',
        payload: { roomId: 'LEAVE1', playerId: 'p1', token: 'tok-l1', config: baseConfig }
      });
    });
    expect(loadOnlineSession()).not.toBeNull();

    // Abandono
    act(() => {
      result.current.handleLeaveRoom();
      ws1.simulateUnexpectedClose();
    });
    expect(loadOnlineSession()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(MockWebSocket.instances.length).toBe(1);
    expect(result.current.isReconnecting).toBe(false);

    // matchWinner clears sessionStorage
    const { result: res2 } = renderHook(() =>
      useGameEngine({
        mode: 'online',
        config: baseConfig,
        wsUrl: 'ws://test.local'
      })
    );
    const ws2 = MockWebSocket.instances[1];
    await act(async () => {
      await ws2.simulateOpen();
    });
    act(() => {
      ws2.simulateMessage({
        type: 'ROOM_CREATED',
        payload: { roomId: 'END1', playerId: 'p1', token: 'tok-e1', config: baseConfig }
      });
      ws2.simulateMessage({
        type: 'GAME_STATE',
        payload: { ...createInitialGameState(baseConfig), matchWinner: 'p1', phase: 'match_ended' }
      });
    });
    expect(loadOnlineSession()).toBeNull();
    expect(res2.current.isReconnecting).toBe(false);
  });

  it('replaces Lobby alerts with inline accessible validation and renders TrucoTable alerts/aria-live', () => {
    vi.useRealTimers();
    const { unmount } = render(
      <Lobby
        onStartAiGame={() => {}}
        onStartMatchmaking={() => {}}
        onCreateOnlineRoom={() => {}}
        onJoinOnlineRoom={() => {}}
        notice="Sesión expirada"
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Sesión expirada');

    // Join room without code shows inline aria-describedby error instead of alert()
    fireEvent.click(screen.getByRole('button', { name: /privada/i }));
    fireEvent.click(screen.getByRole('button', { name: /unirse con código/i }));
    const codeInput = screen.getByLabelText(/código de sala/i);
    fireEvent.click(screen.getByRole('button', { name: /jugar|entrar|unirse a la mesa|iniciar/i }));
    expect(codeInput).toHaveAttribute('aria-invalid', 'true');
    expect(codeInput).toHaveAttribute('aria-describedby', 'lobby-room-code-error');
    expect(window.alert).not.toHaveBeenCalled();
    unmount();

    // TrucoTable renders non-blocking reconnecting/error alerts and aria-live="polite"
    const state = createInitialGameState(baseConfig);
    state.logs.push({ text: 'Nico: ¡Envido!', player: 'p1', type: 'canto' });
    const { container } = render(
      <TrucoTable
        state={state}
        myPlayerId="p1"
        onAction={() => {}}
        onNextHand={() => {}}
        onRestartMatch={() => {}}
        onBackToLobby={() => {}}
        onSendChat={() => {}}
        isOnlineMultiplayer
        isReconnecting
        reconnectSecondsLeft={11}
        errorMessage="Acción inválida"
        onDismissError={() => {}}
        themeId="gaucho"
      />
    );

    const alerts = screen.getAllByRole('alert');
    expect(alerts.some(el => el.textContent?.includes('Reconectando... (11s)'))).toBe(true);
    expect(alerts.some(el => el.textContent?.includes('Acción inválida'))).toBe(true);

    const liveRegion = container.querySelector('[aria-live="polite"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.textContent).toContain('Nico: ¡Envido!');
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('recovers App straight into the active Partida when sessionStorage has a session and surfaces offline modeError via aria-describedby', async () => {
    const saved: StoredOnlineSession = {
      roomId: 'APPRCV',
      playerId: 'p1',
      token: 'app-tok',
      isMatchmaking: true,
      config: baseConfig
    };
    saveOnlineSession(saved);

    const { unmount } = render(<App />);
    expect(screen.getByRole('alert')).toHaveTextContent(/Reconectando/i);

    const ws = MockWebSocket.instances[0];
    await act(async () => {
      await ws.simulateOpen();
    });
    expect(ws.sent[0]).toMatchObject({
      type: 'RECONNECT',
      payload: { roomId: 'APPRCV', playerId: 'p1', token: 'app-tok', deviceToken: 'dev-tok-123' }
    });
    unmount();

    // Offline mode button links inline modeError via aria-describedby
    const origOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    try {
      render(
        <Lobby
          onStartAiGame={() => {}}
          onStartMatchmaking={() => {}}
          onCreateOnlineRoom={() => {}}
          onJoinOnlineRoom={() => {}}
        />
      );
      const publicBtn = screen.getByRole('button', { name: /pública/i });
      fireEvent.click(publicBtn);
      expect(publicBtn).toHaveAttribute('aria-describedby', 'lobby-mode-error');
      expect(screen.getByRole('alert')).toHaveTextContent(/requiere internet/i);
      expect(window.alert).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: origOnLine, configurable: true });
    }
  });
});
