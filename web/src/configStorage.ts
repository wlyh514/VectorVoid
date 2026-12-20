import type { KernelMode } from './kernel/types.ts';
import type { MatchConfig } from './protocol.ts';

const STORAGE_KEY = 'vv.sessionConfig.v1';

export interface StoredSessionSettings {
  readonly mode: KernelMode;
  readonly remoteUrl: string;
  readonly config: MatchConfig;
}

export function generateRandomSeed(): number {
  return Math.floor(Math.random() * 900000) + 10000;
}

export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  seed: 42071,
  player_name: 'Vanguard',
  player_color: '#74e2f2',
  ai_count: 12,
  map_half_size: 5600,
  star_density: 1.0,
  planet_rarity: 1.0,
  pulsar_count: 3,
  gate_count: 1,
  wall_close_speed: 8.5,
  years_per_second: 0.5,
  research_progress_multiplier: 1,
};

export const DEFAULT_SESSION_SETTINGS: StoredSessionSettings = {
  mode: 'wasm',
  remoteUrl: 'ws://localhost:8787/ws',
  config: DEFAULT_MATCH_CONFIG,
};

function clampNum(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, raw));
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clampNum(raw, fallback, min, max));
}

export function sanitizeMatchConfig(raw: Partial<Record<keyof MatchConfig, unknown>>): MatchConfig {
  const nameRaw = typeof raw.player_name === 'string' ? raw.player_name.trim() : '';
  const colorRaw =
    typeof raw.player_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.player_color)
      ? raw.player_color
      : DEFAULT_MATCH_CONFIG.player_color;

  return {
    seed: clampInt(raw.seed, generateRandomSeed(), 1, 9999999),
    player_name: nameRaw.slice(0, 24) || DEFAULT_MATCH_CONFIG.player_name,
    player_color: colorRaw,
    ai_count: clampInt(raw.ai_count, DEFAULT_MATCH_CONFIG.ai_count, 1, 40),
    map_half_size: clampInt(raw.map_half_size, DEFAULT_MATCH_CONFIG.map_half_size, 3200, 24000),
    star_density: Math.round(clampNum(raw.star_density, DEFAULT_MATCH_CONFIG.star_density, 0.25, 2.5) * 100) / 100,
    planet_rarity: Math.round(clampNum(raw.planet_rarity, DEFAULT_MATCH_CONFIG.planet_rarity, 0.4, 3.0) * 10) / 10,
    pulsar_count: clampInt(raw.pulsar_count, DEFAULT_MATCH_CONFIG.pulsar_count, 0, 16),
    gate_count: clampInt(raw.gate_count, DEFAULT_MATCH_CONFIG.gate_count, 1, 12),
    wall_close_speed: Math.round(clampNum(raw.wall_close_speed, DEFAULT_MATCH_CONFIG.wall_close_speed, 0, 50) * 10) / 10,
    years_per_second: Math.round(clampNum(raw.years_per_second, DEFAULT_MATCH_CONFIG.years_per_second, 0.1, 12.0) * 100) / 100,
    research_progress_multiplier: Math.round(clampNum(raw.research_progress_multiplier, DEFAULT_MATCH_CONFIG.research_progress_multiplier, 0.1, 10) * 10) / 10,
  };
}

export function loadStoredSessionSettings(): StoredSessionSettings {
  const freshDefault = (): StoredSessionSettings => ({
    ...DEFAULT_SESSION_SETTINGS,
    config: { ...DEFAULT_MATCH_CONFIG, seed: generateRandomSeed() },
  });
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return freshDefault();
    }
    const rawText = window.localStorage.getItem(STORAGE_KEY);
    if (!rawText) return freshDefault();
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const mode: KernelMode = parsed['mode'] === 'remote' ? 'remote' : 'wasm';
    const remoteUrl =
      typeof parsed['remoteUrl'] === 'string' && parsed['remoteUrl'].trim().length > 0
        ? parsed['remoteUrl'].trim()
        : DEFAULT_SESSION_SETTINGS.remoteUrl;
    const rawCfg =
      parsed['config'] && typeof parsed['config'] === 'object'
        ? ({ ...(parsed['config'] as Partial<Record<keyof MatchConfig, unknown>>) })
        : {};
    // Never restore a saved galaxy seed from client storage.
    delete rawCfg.seed;
    return {
      mode,
      remoteUrl,
      config: sanitizeMatchConfig(rawCfg),
    };
  } catch {
    return freshDefault();
  }
}

export function saveStoredSessionSettings(settings: StoredSessionSettings): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Persist all user preferences except the galaxy seed.
    const { seed: _omittedSeed, ...persistedConfig } = settings.config;
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        mode: settings.mode,
        remoteUrl: settings.remoteUrl,
        config: persistedConfig,
      }),
    );
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}
