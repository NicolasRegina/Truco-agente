import type { MatchConfig, PlayerId } from '@truco/core';

export const ONLINE_SESSION_KEY = 'truco_online_session_v1';

export interface StoredOnlineSession {
  roomId: string;
  playerId: PlayerId;
  token: string;
  isMatchmaking: boolean;
  config: MatchConfig;
}

function isValidStoredSession(value: unknown): value is StoredOnlineSession {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  const cfg = s.config as Record<string, unknown> | undefined;
  return (
    typeof s.roomId === 'string' &&
    s.roomId.length > 0 &&
    (s.playerId === 'p1' || s.playerId === 'p2') &&
    typeof s.token === 'string' &&
    s.token.length > 0 &&
    typeof s.isMatchmaking === 'boolean' &&
    Boolean(cfg) &&
    (cfg!.maxScore === 15 || cfg!.maxScore === 30) &&
    typeof cfg!.withFlor === 'boolean'
  );
}

export function saveOnlineSession(session: StoredOnlineSession): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(ONLINE_SESSION_KEY, JSON.stringify(session));
    }
  } catch (e) {
    console.warn('Could not save online session:', e);
  }
}

export function loadOnlineSession(): StoredOnlineSession | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(ONLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isValidStoredSession(parsed)) {
      return parsed;
    }
    sessionStorage.removeItem(ONLINE_SESSION_KEY);
  } catch {
    try {
      sessionStorage.removeItem(ONLINE_SESSION_KEY);
    } catch {
      // Ignore storage cleanup errors
    }
  }
  return null;
}

export function clearOnlineSession(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(ONLINE_SESSION_KEY);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}
