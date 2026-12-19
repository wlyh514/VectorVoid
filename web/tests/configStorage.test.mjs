import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MATCH_CONFIG,
  loadStoredSessionSettings,
  saveStoredSessionSettings,
} from '../src/configStorage.ts';

test('session config storage never remembers galaxy seeds in the client', (t) => {
  const store = new Map();
  const mockStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      store.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockStorage },
  });
  t.after(() => {
    delete globalThis.window;
  });

  saveStoredSessionSettings({
    mode: 'wasm',
    remoteUrl: 'ws://localhost:8787/ws',
    config: {
      ...DEFAULT_MATCH_CONFIG,
      seed: 123456,
      player_name: 'Nova',
      ai_count: 9,
      years_per_second: 0.5,
      research_progress_multiplier: 2.5,
    },
  });

  // Serialized payload must not contain a seed property.
  const raw = JSON.parse(store.get('vv.sessionConfig.v1'));
  assert.equal('seed' in raw.config, false);
  assert.equal(raw.config.player_name, 'Nova');
  assert.equal(raw.config.ai_count, 9);
  assert.equal(raw.config.years_per_second, 0.5);
  assert.equal(loadStoredSessionSettings().config.research_progress_multiplier, 2.5);

  // Even if legacy storage contains a seed, loading ignores it and generates fresh seeds.
  store.set(
    'vv.sessionConfig.v1',
    JSON.stringify({
      mode: 'wasm',
      remoteUrl: 'ws://localhost:8787/ws',
      config: { ...DEFAULT_MATCH_CONFIG, seed: 777777, player_name: 'Legacy', research_progress_multiplier: undefined },
    }),
  );

  const loadedSeeds = new Set();
  for (let i = 0; i < 6; i += 1) {
    const loaded = loadStoredSessionSettings();
    assert.equal(loaded.config.player_name, 'Legacy');
    assert.equal(loaded.config.research_progress_multiplier, 1);
    assert.ok(loaded.config.seed >= 10000 && loaded.config.seed <= 9999999);
    loadedSeeds.add(loaded.config.seed);
  }
  assert.ok(loadedSeeds.size > 1, 'loading config must generate fresh seeds instead of remembering 777777');
  assert.equal(loadedSeeds.has(777777), false);
});
