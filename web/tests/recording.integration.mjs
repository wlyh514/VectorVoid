// Run against an idle disposable vv-server with the matching web/public WASM build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_MATCH_CONFIG } from '../src/configStorage.ts';
import { RemoteWsKernel } from '../src/kernel/remoteKernel.ts';
import { WasmKernel } from '../src/kernel/wasmKernel.ts';

const url = process.argv[2];
assert.ok(url, 'Expected WebSocket URL');
const config = { ...DEFAULT_MATCH_CONFIG, ai_count: 1, map_half_size: 3200, star_density: 0.4,
  pulsar_count: 0, wall_close_speed: 30, years_per_second: 8 };
function until(kernel, match, timeout = 4000) {
  const current = kernel.getLatestView();
  if (current && match(current)) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(`Timed out: ${match}`)); }, timeout);
    const off = kernel.onSnapshot(view => {
      if (match(view)) { clearTimeout(timer); off(); resolve(view); }
    });
  });
}

const host = new RemoteWsKernel(url, true);
const first = new RemoteWsKernel(url);
const second = new RemoteWsKernel(url);
const late = new RemoteWsKernel(url);
const wasm = await readFile(new URL('../public/vv_wasm.wasm', import.meta.url));
const replay = new WasmKernel(`data:application/wasm;base64,${wasm.toString('base64')}`);
try {
  await host.connect(config);
  host.sendCommand({ type: 'set_paused', paused: true });
  const map = await until(host, v => v.match_state.phase === 'paused');
  assert.equal(host.inspectTarget, 'map');
  const { shipId } = await first.connect({ ...config, player_name: 'Pilot One' });
  await second.connect({ ...config, player_name: 'Pilot Two' });
  assert.equal(shipId, 0, 'spectator did not take a pilot slot');
  host.inspect(shipId);
  await until(host, v => host.inspectTarget === shipId && v.self_ship.name === 'Pilot One');
  first.sendCommand({ type: 'set_active_pop_ratio', ratio: 0.375 });
  const pov = await until(host, v => v.self_ship.active_ratio === 0.375);
  assert.ok(pov.planets.length < map.planets.length);
  assert.equal(host.getRecording(), null);
  host.sendCommand({ type: 'set_paused', paused: false });
  const terminal = await until(first, () => first.getRecording() !== null, 30000);
  const bytes = first.getRecording();
  assert.ok(terminal.civs.every(c => !c.alive || c.extracted));
  await late.connect(config);
  await until(late, () => late.getRecording() !== null);
  assert.deepEqual(late.getRecording(), bytes, 'grace reconnect received the same archive');
  host.disconnect(); first.disconnect(); second.disconnect();

  await replay.connectReplay(bytes);
  assert.equal(replay.inspectTarget, 'map');
  assert.equal(replay.getLatestView().tick, 0);
  replay.inspect(shipId);
  replay.seek(pov.tick);
  // Tick 0's unpause also applies at tick 0 in playback; everything else must be bit-identical.
  assert.deepEqual(
    { ...replay.getLatestView(), match_state: pov.match_state },
    pov,
    'native POV snapshot matches offline WASM bit-for-bit',
  );
  replay.seek(terminal.tick);
  replay.inspect('map');
  assert.deepEqual(
    replay.getLatestView(),
    terminal,
    'native terminal snapshot matches offline WASM bit-for-bit',
  );

  await delay(15500); // Real server deadline; keeping 'late' open must not extend it.
  const metricsUrl = new URL('/metrics', url);
  metricsUrl.protocol = url.startsWith('wss:') ? 'https:' : 'http:';
  const metrics = await (await fetch(metricsUrl)).json();
  assert.equal(metrics.clients, 0);
  assert.deepEqual(late.getRecording(), bytes, 'archive survived server release');
  replay.seek(0);
  assert.equal(replay.getLatestView().self_ship.alive, true);
  await first.connect({ ...config, player_name: 'Fresh match' });
  await until(first, v => v.self_ship.name === 'Fresh match' && v.tick < terminal.tick);
  console.log('PASS: native match → grace download/reconnect → offline WASM POV/seek; server released and reused');
} finally {
  for (const kernel of [host, first, second, late, replay]) kernel.disconnect();
}

