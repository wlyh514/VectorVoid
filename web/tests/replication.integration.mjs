// Run against a disposable vv-server: this test resets the match.
import assert from 'node:assert/strict';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { DEFAULT_MATCH_CONFIG } from '../src/configStorage.ts';
import { RemoteWsKernel } from '../src/kernel/remoteKernel.ts';
import { ClientFrameSchema, ServerFrameSchema } from '../src/kernel/wire_pb.ts';

const url = process.argv[2];
assert.ok(url, 'Expected the WebSocket URL of a disposable server');
// A missing or obsolete protocol must never receive state or claim a slot.
await Promise.all([[], ['vv.protobuf.v3']].map(protocols => new Promise((resolve, reject) => {
  const old = new WebSocket(url, protocols);
  const timeout = setTimeout(() => {
    old.close();
    reject(new Error('Legacy connection was not rejected'));
  }, 3000);
  old.onmessage = () => reject(new Error('State delivered without protocol negotiation'));
  old.onerror = old.onclose = () => {
    clearTimeout(timeout);
    resolve();
  };
})));
let drop = null;
const snapshots = new Map();
const sockets = [];
// Lose one decoded WebSocket message between the transport and the kernel.
// The following delta must trigger a real resync round trip, not a partial view.
globalThis.WebSocket = class extends WebSocket {
  constructor(...args) {
    super(...args);
    sockets.push(this);
    this.addEventListener('message', (event) => {
      const { body } = fromBinary(ServerFrameSchema, new Uint8Array(event.data));
      if (body.case === 'snapshot') snapshots.set(this, (snapshots.get(this) ?? 0) + 1);
      if (body.case === 'delta' && drop === this) {
        drop = null;
        event.stopImmediatePropagation();
      }
    });
  }
};

const kernel = new RemoteWsKernel(url);
const inspector = new RemoteWsKernel(url, true);
const peers = [new RemoteWsKernel(url), new RemoteWsKernel(url), new RemoteWsKernel(url)];
function until(matches, source = kernel) {
  const current = source.getLatestView();
  if (current && matches(current)) return Promise.resolve(current);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out: ${matches}`));
    }, 3000);
    const unsubscribe = source.onSnapshot((view) => {
      if (!matches(view)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(view);
    });
  });
}

const send = (socket, body) => socket.send(toBinary(ClientFrameSchema, create(ClientFrameSchema, { body })));
const map = { case: 'map', value: {} };
const civ = (value) => ({ case: 'civ', value });
const inspect = (socket, kind) => send(socket, { case: 'inspect', value: { kind } });
const cruise = (socket, speed) => send(socket, { case: 'command', value: { action: { case: 'setCruiseSpeed', value: { speed } } } });

try {
  await inspector.connect({ ...DEFAULT_MATCH_CONFIG, map_half_size: 7800 });
  const inspectorSocket = sockets.at(-1);
  const overview = await until(() => inspector.inspectTarget === 'map', inspector);
  assert.equal(inspector.isHost, true);
  assert.equal(overview.map_half_size, 7800);
  const { shipId, catalog } = await kernel.connect(DEFAULT_MATCH_CONFIG);
  const pilotSocket = sockets.at(-1);
  assert.equal(shipId, 0);
  assert.equal(kernel.isHost, false);
  assert.equal(catalog.facility_slots, 6);
  assert.ok(catalog.blueprints.length > 0);
  const first = await until((v) => v.tick > 0);
  const next = await until((v) => v.tick > first.tick);
  assert.equal(next.self_ship.id, shipId);
  assert.equal(snapshots.get(pilotSocket), 1);
  inspector.sendCommand({ type: 'set_paused', paused: true });
  await until((v) => v.match_state.phase === 'paused');
  kernel.sendCommand({ type: 'set_manual_thrust', x: 0.5, y: -0.25 });
  const paused = await until((v) => v.self_ship.thrust.x === 0.5);
  assert.equal(paused.self_ship.thrust.y, -0.25);

  // A live pilot cannot request omniscience or another civ POV, even with raw frames.
  inspect(pilotSocket, map);
  inspect(pilotSocket, civ(1));
  cruise(pilotSocket, 67);
  const isolated = await until((v) => v.self_ship.cruise_speed === 67);
  assert.equal(kernel.inspectTarget, null);
  assert.equal(isolated.self_ship.id, shipId);
  const omniscient = await until((v) => v.match_state.phase === 'paused', inspector);
  assert.ok(omniscient.planets.length > isolated.planets.length);

  const mapSnapshots = snapshots.get(inspectorSocket);
  inspector.inspect(0);
  const pov = await until(() => inspector.inspectTarget === 0, inspector);
  assert.equal(snapshots.get(inspectorSocket), mapSnapshots + 1);
  assert.deepEqual(pov.planets, isolated.planets);
  assert.deepEqual(pov.self_ship.resources, isolated.self_ship.resources);
  assert.equal(pov.self_ship.cruise_speed, 67);

  // The spectator cannot take the selected pilot's controls or change roles by sending another Join.
  send(inspectorSocket, { case: 'join', value: { config: { playerName: 'Forged' }, spectator: false } });
  cruise(inspectorSocket, 105);
  inspect(inspectorSocket, map); // Same ordered socket: confirms the prior requests were handled.
  await until(() => inspector.inspectTarget === 'map', inspector);
  inspector.inspect(0);
  const unchanged = await until(() => inspector.inspectTarget === 0, inspector);
  assert.equal(unchanged.self_ship.cruise_speed, 67);
  assert.equal(unchanged.self_ship.name, isolated.self_ship.name);

  drop = pilotSocket;
  kernel.sendCommand({ type: 'set_cruise_speed', speed: 91 });
  const recovered = await until(() => snapshots.get(pilotSocket) === 2);
  assert.equal(drop, null);
  assert.equal(recovered.self_ship.cruise_speed, 91);
  assert.equal(recovered.tick, paused.tick);
  inspector.resetMatch({ ...DEFAULT_MATCH_CONFIG, ai_count: 2, map_half_size: 7200 });
  const reset = await until((v) => v.map_half_size === 7200);
  assert.equal(snapshots.get(pilotSocket), 3);
  assert.equal(reset.civs.length, 3);
  assert.equal(reset.match_state.phase, 'running');
  await until((v) => v.map_half_size === 7200 && inspector.inspectTarget === 'map', inspector);
  assert.equal(inspector.isHost, true);
  for (const [index, peer] of peers.slice(0, 2).entries()) {
    const joined = await peer.connect({ ...DEFAULT_MATCH_CONFIG, player_name: `Peer ${index}` });
    assert.equal(joined.shipId, index + 1);
  }
  await assert.rejects(peers[2].connect(DEFAULT_MATCH_CONFIG), /Match full/);
  inspector.resetMatch({ ...DEFAULT_MATCH_CONFIG, ai_count: 1, map_half_size: 6400 });
  await until((v) => v.map_half_size === 6400);
  await until((v) => v.map_half_size === 6400, peers[1]);
  assert.equal(peers[1].getLatestView().self_ship.id, 2);
  assert.equal(kernel.getLatestView().self_ship.id, 0);
  assert.equal(peers[1].getLatestView().self_ship.name, 'Peer 1');
  // Ship zero still isn't host while the spectator host is connected.
  send(pilotSocket, { case: 'resetMatch', value: { mapHalfSize: 8100, aiCount: 3 } });
  send(pilotSocket, { case: 'command', value: { action: { case: 'setPaused', value: { paused: true } } } });
  cruise(pilotSocket, 81);
  const guest = await until((v) => v.self_ship.cruise_speed === 81);
  assert.equal(guest.map_half_size, 6400);
  assert.equal(guest.match_state.phase, 'running');
  const endpoint = new URL('/metrics', url);
  endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
  const metrics = await (await fetch(endpoint)).json();
  assert.equal(metrics.clients, 4);
  assert.equal(metrics.resync_requests_total, 1);
  assert.ok(metrics.state_frames_total > 3 && metrics.state_payload_bytes_total > metrics.state_frames_total);
  assert.ok(metrics.simulation_step_ns_total > 0 && metrics.view_build_ns_total > 0);

  inspector.disconnect();
  await until(() => kernel.isHost);
  kernel.sendCommand({ type: 'set_paused', paused: true });
  await until((v) => v.match_state.phase === 'paused');
  console.log('PASS: delta recovery, resets, spectator and pilot isolation, host authority, full lobby, metrics');
} finally {
  for (const peer of peers) peer.disconnect();
  inspector.disconnect();
  kernel.disconnect();
}
