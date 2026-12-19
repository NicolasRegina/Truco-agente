export interface StoreItem {
  id: string;
  name: string;
  category: 'mate' | 'title' | 'border' | 'cardBack';
  price: number;
  description: string;
}

export interface PlayerMissionState {
  id: string;
  category: string;
  title: string;
  description: string;
  target: number;
  progress: number;
  rewardCoins: number;
  completed: boolean;
  claimed: boolean;
}

export interface PlayerProfile {
  deviceToken: string;
  playerName: string;
  coins: number;
  coinsEarnedToday: number;
  dailyCapRemaining: number;
  equippedTitle: string;
  equippedBorder: string;
  equippedMate: string;
  equippedCardBack: string;
  unlockedItems: string[];
  syncCode: string;
  missions: PlayerMissionState[];
  allMissionsClaimedToday: boolean;
  catalog: StoreItem[];
}

const TOKEN_KEY = 'truco_device_token_v1';
const CACHED_PROFILE_KEY = 'truco_cached_profile_v1';
const SAVED_PLAYER_NAME_KEY = 'truco_saved_player_name';

function loadStoredDeviceToken(): string | null {
  if (typeof window === 'undefined') return null;

  // Request storage persistence
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  return localStorage.getItem(TOKEN_KEY);
}

function resolveServerUrl(): string {
  if (import.meta.env.VITE_SERVER_URL) {
    return import.meta.env.VITE_SERVER_URL;
  }
  const wsUrl = import.meta.env.VITE_WS_URL;
  if (wsUrl) {
    return wsUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
  }
  if (typeof window !== 'undefined' && window.location.host) {
    if (window.location.port === '5173') {
      return `${window.location.protocol}//${window.location.hostname}:3001`;
    }
    return window.location.origin;
  }
  if (import.meta.env.PROD) {
    return 'https://truquero.onrender.com';
  }
  return 'http://localhost:3001';
}

const SERVER_URL = resolveServerUrl();

type ProfileListener = (profile: PlayerProfile) => void;

export const DEFAULT_CATALOG: StoreItem[] = [
  { id: 'mate_calabaza', name: 'Calabaza Tradicional', category: 'mate', price: 0, description: 'El clásico porongo criollo con virola de aluminio.' },
  { id: 'mate_algarrobo', name: 'Algarrobo Tallado', category: 'mate', price: 12, description: 'Madera noble pulida a mano con vetas doradas. ¡Tu primer gran logro!' },
  { id: 'mate_camionero', name: 'Camionero de Cuero', category: 'mate', price: 35, description: 'Boca ancha, forrado en cuero vacuno rústico con costuras gruesas.' },
  { id: 'mate_imperial', name: 'Imperial con Alpaca', category: 'mate', price: 80, description: 'Lujo criollo con virola de alpaca cincelada y cuero labrado.' },
  { id: 'mate_stanley', name: 'Térmico Moderno', category: 'mate', price: 110, description: 'Acero inoxidable doble capa para que la yerba nunca se lave.' },
  { id: 'title_novato', name: 'Novato de Pulpería', category: 'title', price: 0, description: 'Primeros pasos en la mesa criolla.' },
  { id: 'title_mentiroso', name: 'Mentiroso Profesional', category: 'title', price: 25, description: 'Para los que juegan el 4 como si fuera el As de Espadas.' },
  { id: 'title_canchero', name: 'Canchero de Barrio', category: 'title', price: 50, description: 'Conocedor de mañas, guiños y señas rápidas.' },
  { id: 'title_rey_envido', name: 'Rey del Envido', category: 'title', price: 75, description: 'Siempre con 31 de mano o cara de piedra.' },
  { id: 'title_terror_falta', name: 'El Terror de la Falta Envido', category: 'title', price: 120, description: 'No titubea al poner la partida entera en juego.' },
  { id: 'title_patron', name: 'Patrón de Estancia', category: 'title', price: 250, description: 'El máximo respeto en cualquier pulpería del país.' },
  { id: 'border_default', name: 'Madera Rústica', category: 'border', price: 0, description: 'Borde de lapacho envejecido.' },
  { id: 'border_silver', name: 'Alpaca y Plata Cincelada', category: 'border', price: 60, description: 'Relieve metálico tradicional con brillo plateado pulido.' },
  { id: 'border_gold', name: 'Oro Sol de Mayo', category: 'border', price: 140, description: 'Biselado dorado con resplandor lumínico de campeón.' },
  { id: 'border_fire', name: 'Racha Ardiente', category: 'border', price: 200, description: 'Flama viva criolla que impone respeto en la mesa.' },
  { id: 'card_clasico', name: 'Cuero & Sol de Mayo', category: 'cardBack', price: 0, description: 'El clásico dorso de cuero legítimo con el Sol de Mayo patrio grabado en oro.' },
  { id: 'card_pampa', name: 'Guarda Pampa Auténtica', category: 'cardBack', price: 30, description: 'Cuero curtido con guarda pampa geométrica en marfil, terracota y oro.' },
  { id: 'card_sol', name: 'Albiceleste & Oro Fino', category: 'cardBack', price: 70, description: 'Seda celeste y marfil con filigrana dorada y el gran Sol de Mayo radiante.' },
  { id: 'card_gold', name: 'Carbón & Oro Imperial', category: 'cardBack', price: 130, description: 'Cuero azabache obsidian con filigrana barroca en oro puro 24k.' },
  { id: 'card_rojo', name: 'Borgogna & Escudo Real', category: 'cardBack', price: 180, description: 'Rojo carmesí de época con ornatos dorados y el blasón tradicional.' }
];

function createDefaultFallbackProfile(deviceToken: string): PlayerProfile {
  const savedName = typeof localStorage !== 'undefined' ? localStorage.getItem('truco_saved_player_name') || 'Nico' : 'Nico';
  return {
    deviceToken,
    playerName: savedName,
    coins: 5,
    coinsEarnedToday: 0,
    dailyCapRemaining: 20,
    equippedTitle: 'Novato de Pulpería',
    equippedBorder: 'default',
    equippedMate: 'calabaza',
    equippedCardBack: 'clasico',
    unlockedItems: ['mate_calabaza', 'title_novato', 'border_default', 'card_clasico'],
    syncCode: '',
    missions: [
      { id: 'play_3_matches', category: 'Partidas', title: 'Bautismo de Pulpería', description: 'Jugá 3 partidas completas de Truco', target: 3, progress: 0, rewardCoins: 3, completed: false, claimed: false },
      { id: 'win_envido_28', category: 'Envido', title: 'El Secreto del Tanto', description: 'Cantá y ganá un tanto de Envido', target: 1, progress: 0, rewardCoins: 3, completed: false, claimed: false },
      { id: 'win_retruco', category: 'Astucia', title: 'Grito Retruquero', description: 'Ganá una mano con Retruco o Vale Cuatro', target: 1, progress: 0, rewardCoins: 3, completed: false, claimed: false }
    ],
    allMissionsClaimedToday: false,
    catalog: DEFAULT_CATALOG
  };
}

class ProfileClientService {
  private listeners: Set<ProfileListener> = new Set();
  private currentProfile: PlayerProfile;
  private token: string | null = loadStoredDeviceToken();
  private sessionPromise: Promise<string | null> | null = null;

  constructor() {
    let cachedProfile: PlayerProfile | null = null;
    // Load local cached profile first for instantaneous UI render
    if (typeof localStorage !== 'undefined') {
      const cached = localStorage.getItem(CACHED_PROFILE_KEY);
      if (cached) {
        try {
          cachedProfile = JSON.parse(cached);
        } catch {}
      }
    }
    this.currentProfile = cachedProfile || createDefaultFallbackProfile(this.token || '');

    // Fetch fresh authoritative state from server
    this.refresh();
  }

  private getAuthHeaders(includeJson = false): Record<string, string> {
    const headers: Record<string, string> = {};
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  private async ensureSession(preferredName?: string): Promise<string | null> {
    if (this.token) return this.token;
    if (this.sessionPromise) return this.sessionPromise;

    this.sessionPromise = (async () => {
      try {
        const res = await fetch(`${SERVER_URL}/api/profile/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: preferredName })
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.deviceToken) {
            this.token = data.deviceToken;
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(TOKEN_KEY, data.deviceToken);
            }
            if (data.profile) {
              this.setAndBroadcast(data.profile);
            }
            return this.token;
          }
        }
      } catch (e) {
        console.warn('Could not create server session, staying in offline fallback', e);
      } finally {
        this.sessionPromise = null;
      }
      return null;
    })();

    return this.sessionPromise;
  }

  public subscribe(listener: ProfileListener): () => void {
    this.listeners.add(listener);
    listener(this.currentProfile);
    return () => this.listeners.delete(listener);
  }

  private setAndBroadcast(profile: PlayerProfile) {
    this.currentProfile = profile;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CACHED_PROFILE_KEY, JSON.stringify(profile));
    }
    this.listeners.forEach(fn => fn(profile));
  }

  public getCached(): PlayerProfile {
    return this.currentProfile;
  }

  public getDeviceToken(): string | null {
    return this.token;
  }

  public async getOrCreateDeviceToken(): Promise<string | null> {
    return this.ensureSession();
  }

  public applyServerProfile(profile: PlayerProfile): void {
    this.setAndBroadcast(profile);
  }

  public async refresh(): Promise<PlayerProfile> {
    try {
      const savedName = (typeof localStorage !== 'undefined' && localStorage.getItem('truco_saved_player_name')) || this.currentProfile.playerName || 'Nico';
      if (!this.token) {
        await this.ensureSession(savedName);
        return this.currentProfile;
      }

      const res = await fetch(`${SERVER_URL}/api/profile?name=${encodeURIComponent(savedName)}`, {
        headers: this.getAuthHeaders()
      });

      if (res.status === 401) {
        this.token = null;
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(TOKEN_KEY);
        }
        await this.ensureSession(savedName);
        return this.currentProfile;
      }

      if (res.ok) {
        const serverData: PlayerProfile = await res.json();
        const cleanSavedName = (savedName && savedName !== 'Gaucho' && savedName !== 'Leo Messi' && savedName !== 'Jugador 1') ? savedName : '';
        const effectiveName = cleanSavedName || (serverData.playerName && serverData.playerName !== 'Leo Messi' && serverData.playerName !== 'Gaucho' ? serverData.playerName : (this.currentProfile.playerName || 'Nico'));

        if (effectiveName) {
          serverData.playerName = effectiveName;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('truco_saved_player_name', effectiveName);
          }
        }

        this.setAndBroadcast(serverData);
        return serverData;
      }
    } catch (e) {
      console.warn('Could not refresh profile from server, using local cache / offline fallback', e);
    }
    return this.currentProfile;
  }

  public async claimMission(missionId: string): Promise<boolean> {
    try {
      const token = await this.ensureSession();
      if (!token) return false;
      const res = await fetch(`${SERVER_URL}/api/profile/claim-mission`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ missionId })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          this.setAndBroadcast(data.profile);
          return true;
        }
      }
    } catch (e) {
      console.error('Failed to claim mission:', e);
    }
    return false;
  }

  public async buyItem(itemId: string): Promise<{ success: boolean; error?: string }> {
    const catalogItem = (this.currentProfile.catalog || DEFAULT_CATALOG).find(i => i.id === itemId) ||
      DEFAULT_CATALOG.find(i => i.id === itemId);

    if (!catalogItem) {
      return { success: false, error: 'Artículo no encontrado en el catálogo' };
    }

    if (this.currentProfile.unlockedItems.includes(itemId)) {
      return { success: false, error: 'Ya compraste este artículo' };
    }

    if (this.currentProfile.coins < catalogItem.price) {
      return { success: false, error: 'Monedas insuficientes para esta compra' };
    }

    try {
      const token = await this.ensureSession();
      if (!token) return { success: false, error: 'No se pudo iniciar sesión con el servidor' };
      const res = await fetch(`${SERVER_URL}/api/profile/buy-item`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ itemId })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          this.setAndBroadcast(data.profile);
          return { success: true };
        }
        return { success: false, error: data.error };
      }
    } catch {
      // Purchases are server-authoritative (ADR-0002): never deduct coins or unlock items locally
      return { success: false, error: 'Sin conexión con el servidor. Intentá de nuevo más tarde.' };
    }
    return { success: false, error: 'No se pudo completar la compra' };
  }

  public async equipItem(itemId: string): Promise<boolean> {
    const catalogItem = (this.currentProfile.catalog || DEFAULT_CATALOG).find(i => i.id === itemId) ||
      DEFAULT_CATALOG.find(i => i.id === itemId);

    if (!catalogItem) return false;

    // Must be unlocked
    if (!this.currentProfile.unlockedItems.includes(itemId)) return false;

    // Apply equip changes locally immediately (0ms UI latency & offline support)
    const updatedProfile = { ...this.currentProfile };
    if (catalogItem.category === 'title') {
      updatedProfile.equippedTitle = catalogItem.name;
    } else if (catalogItem.category === 'mate') {
      updatedProfile.equippedMate = catalogItem.id.replace('mate_', '');
    } else if (catalogItem.category === 'border') {
      updatedProfile.equippedBorder = catalogItem.id.replace('border_', '');
    } else if (catalogItem.category === 'cardBack') {
      updatedProfile.equippedCardBack = catalogItem.id.replace('card_', '');
    }
    this.setAndBroadcast(updatedProfile);

    // Sync to server in background if online
    try {
      const token = await this.ensureSession();
      if (!token) return true;
      const res = await fetch(`${SERVER_URL}/api/profile/equip-item`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ itemId })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.profile) {
          this.setAndBroadcast(data.profile);
        }
      }
    } catch {
      // Offline mode: already applied locally
      console.warn('Artículo equipado localmente (Modo Offline):', itemId);
    }
    return true;
  }

  public async updatePlayerName(newName: string): Promise<{ success: boolean; error?: string }> {
    const trimmed = (newName || '').trim();
    if (!trimmed || trimmed.length < 2) {
      return { success: false, error: 'El apodo debe tener al menos 2 caracteres' };
    }
    if (trimmed.length > 20) {
      return { success: false, error: 'El apodo no puede exceder 20 caracteres' };
    }

    // 1. Persist to localStorage immediately
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('truco_saved_player_name', trimmed);
    }

    // 2. Optimistic local profile update & broadcast to all components
    const updated: PlayerProfile = {
      ...this.currentProfile,
      playerName: trimmed
    };
    this.setAndBroadcast(updated);

    // 3. Persist to backend database in background
    try {
      const token = await this.ensureSession(trimmed);
      if (!token) return { success: true };
      const res = await fetch(`${SERVER_URL}/api/profile/update-name`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ name: trimmed })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.profile) {
          this.setAndBroadcast(data.profile);
        }
      }
    } catch (e) {
      console.warn('Apodo guardado localmente (Modo Offline):', trimmed, e);
    }

    return { success: true };
  }

  public async generateSyncCode(): Promise<{ success: boolean; code?: string; expiresAt?: number; error?: string }> {
    try {
      const token = await this.ensureSession();
      if (!token) return { success: false, error: 'Error de conexión con el servidor' };
      const res = await fetch(`${SERVER_URL}/api/profile/generate-sync-code`, {
        method: 'POST',
        headers: this.getAuthHeaders(true)
      });

      if (res.ok) {
        return await res.json();
      }
    } catch (e: any) {
      return { success: false, error: 'Error de conexión con el servidor' };
    }
    return { success: false, error: 'No se pudo generar el código' };
  }

  public async requestDeviceLink(code: string): Promise<{ success: boolean; error?: string; status?: string }> {
    try {
      const token = await this.ensureSession();
      if (!token) return { success: false, error: 'Error de conexión con el servidor' };
      const res = await fetch(`${SERVER_URL}/api/profile/request-link`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ code })
      });

      if (res.ok) {
        return await res.json();
      }
    } catch (e: any) {
      return { success: false, error: 'Error de conexión con el servidor' };
    }
    return { success: false, error: 'No se pudo enviar la solicitud de vinculación' };
  }

  public async checkSyncStatus(code: string): Promise<{
    status: string;
    targetName?: string;
    expiresAt?: number;
    linkedDeviceToken?: string;
    profile?: PlayerProfile;
  }> {
    try {
      const token = await this.ensureSession();
      if (!token) return { status: 'unknown' };
      const res = await fetch(`${SERVER_URL}/api/profile/sync-status?code=${encodeURIComponent(code)}`, {
        headers: this.getAuthHeaders()
      });
      if (res.status === 401) {
        this.token = null;
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(TOKEN_KEY);
        }
        return { status: 'unauthorized' };
      }
      if (res.ok) {
        const data = await res.json();
        if (typeof data.linkedDeviceToken === 'string' && data.linkedDeviceToken.length > 0) {
          this.token = data.linkedDeviceToken;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(TOKEN_KEY, data.linkedDeviceToken);
            if (data.profile?.playerName) {
              localStorage.setItem(SAVED_PLAYER_NAME_KEY, data.profile.playerName);
            }
          }
        }
        if (data.profile) {
          this.setAndBroadcast(data.profile);
        }
        return data;
      }
    } catch (e) {
      console.warn('Failed to check sync status', e);
    }
    return { status: 'unknown' };
  }

  public async resolveSyncRequest(code: string, action: 'mirror' | 'transfer' | 'reject'): Promise<{ success: boolean; error?: string }> {
    try {
      const token = await this.ensureSession();
      if (!token) return { success: false, error: 'Error al responder a la vinculación' };
      const res = await fetch(`${SERVER_URL}/api/profile/resolve-sync`, {
        method: 'POST',
        headers: this.getAuthHeaders(true),
        body: JSON.stringify({ code, action })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.profile) {
          this.setAndBroadcast(data.profile);
        }
        return { success: Boolean(data.success), error: data.error };
      }
    } catch (e: any) {
      return { success: false, error: 'Error al responder a la vinculación' };
    }
    return { success: false, error: 'No se pudo completar la operación' };
  }

  public async claimDailyLoginBonus(): Promise<{ awarded: boolean; coins: number; streak: number }> {
    try {
      const token = await this.ensureSession();
      if (!token) {
        return { awarded: false, coins: 0, streak: 0 };
      }
      const res = await fetch(`${SERVER_URL}/api/profile/daily-bonus`, {
        method: 'POST',
        headers: this.getAuthHeaders(true)
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.profile) {
          this.setAndBroadcast(data.profile);
        }
        return {
          awarded: Boolean(data?.awarded),
          coins: Number(data?.coins || 0),
          streak: Number(data?.streak || 0)
        };
      }
    } catch (e) {
      console.warn('Could not claim daily login bonus from server', e);
    }
    return { awarded: false, coins: 0, streak: 0 };
  }
}

export const profileService = new ProfileClientService();
