// Run against a disposable vv-server: this test resets the match.
import assert from 'node:assert/strict';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { DEFAULT_MATCH_CONFIG } from '../src/configStorage.ts';
import { RemoteWsKernel } from '../src/kernel/remoteKernel.ts';
import { ClientFrameSchema, ServerFrameSchema } from '../src/kernel/wire_pb.ts';

const url = process.argv[2];
assert.ok(url, 'Expected the WebSocket URL of a disposable server');
// A client using the previous patch format must never receive state or claim a slot.
await new Promise((resolve, reject) => {
  const old = new WebSocket(url);
  const timeout = setTimeout(() => {
    old.close();
    reject(new Error('Legacy connection was not rejected'));
  }, 3000);
  old.onmessage = () => reject(new Error('State delivered without protocol negotiation'));
  old.onclose = () => {
    clearTimeout(timeout);
    resolve();
  };
});
let drop = false;
let snapshots = 0;
const sockets = [];
// Lose one decoded WebSocket message between the transport and the kernel.
// The following delta must trigger a real resync round trip, not a partial view.
globalThis.WebSocket = class extends WebSocket {
  constructor(...args) {
    super(...args);
    sockets.push(this);
    this.addEventListener('message', (event) => {
      const { body } = fromBinary(ServerFrameSchema, new Uint8Array(event.data));
      if (body.case === 'snapshot') snapshots++;
      if (body.case === 'delta' && drop) {
        drop = false;
        event.stopImmediatePropagation();
      }
    });
  }
};

const kernel = new RemoteWsKernel(url);
function until(matches) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out: ${matches}`));
    }, 3000);
    const unsubscribe = kernel.onSnapshot((view) => {
      if (!matches(view)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(view);
    });
  });
}

try {
  const { shipId, catalog } = await kernel.connect(DEFAULT_MATCH_CONFIG);
  assert.equal(shipId, 0);
  assert.equal(catalog.facility_slots, 16);
  assert.ok(catalog.blueprints.length > 0);
  const first = await until((v) => v.tick > 0);
  const next = await until((v) => v.tick > first.tick);
  assert.equal(next.self_ship.id, shipId);
  assert.equal(snapshots, 1);
  kernel.sendCommand({ type: 'set_paused', paused: true });
  await until((v) => v.match_state.phase === 'paused');
  kernel.sendCommand({ type: 'set_manual_thrust', x: 0.5, y: -0.25 });
  const paused = await until((v) => v.self_ship.thrust.x === 0.5);
  assert.equal(paused.self_ship.thrust.y, -0.25);
  drop = true;
  kernel.sendCommand({ type: 'set_cruise_speed', speed: 91 });
  const recovered = await until(() => snapshots === 2);
  assert.equal(drop, false);
  assert.equal(recovered.self_ship.cruise_speed, 91);
  assert.equal(recovered.tick, paused.tick);
  kernel.resetMatch({ ...DEFAULT_MATCH_CONFIG, ai_count: 2, map_half_size: 7200 });
  const reset = await until((v) => v.map_half_size === 7200);
  assert.equal(snapshots, 3);
  assert.equal(reset.civs.length, 3);
  assert.equal(reset.match_state.phase, 'running');
  const peers = [new RemoteWsKernel(url), new RemoteWsKernel(url), new RemoteWsKernel(url)];
  try {
    for (const [index, peer] of peers.slice(0, 2).entries()) {
      const joined = await peer.connect({ ...DEFAULT_MATCH_CONFIG, player_name: `Peer ${index}` });
      assert.equal(joined.shipId, index + 1);
    }
    await assert.rejects(peers[2].connect(DEFAULT_MATCH_CONFIG), /Match full/);
    kernel.resetMatch({ ...DEFAULT_MATCH_CONFIG, ai_count: 1, map_half_size: 6400 });
    await until((v) => v.map_half_size === 6400);
    await until(() => peers[1].getLatestView()?.map_half_size === 6400);
    assert.equal(peers[1].getLatestView().self_ship.id, 2);
    assert.equal(kernel.getLatestView().self_ship.id, 0);
    assert.equal(peers[1].getLatestView().self_ship.name, 'Peer 1');
    // Bypass UI permission checks. A valid command on the same ordered socket
    // establishes that the server has already handled both forbidden requests.
    const send = (body) => sockets[1].send(toBinary(ClientFrameSchema, create(ClientFrameSchema, { body })));
    send({ case: 'resetMatch', value: { mapHalfSize: 8100, aiCount: 3 } });
    send({ case: 'command', value: { action: { case: 'setPaused', value: { paused: true } } } });
    send({ case: 'command', value: { action: { case: 'setCruiseSpeed', value: { speed: 81 } } } });
    await until(() => peers[0].getLatestView()?.self_ship.cruise_speed === 81);
    const guest = peers[0].getLatestView();
    assert.equal(guest.map_half_size, 6400);
    assert.equal(guest.match_state.phase, 'running');
    const endpoint = new URL('/metrics', url);
    endpoint.protocol = endpoint.protocol === 'wss:' ? 'https:' : 'http:';
    const metrics = await (await fetch(endpoint)).json();
    assert.equal(metrics.clients, 3);
    assert.equal(metrics.resync_requests_total, 1);
    assert.ok(metrics.state_frames_total > 3 && metrics.state_payload_bytes_total > metrics.state_frames_total);
    assert.ok(metrics.simulation_step_ns_total > 0 && metrics.view_build_ns_total > 0);
  } finally {
    for (const peer of peers) peer.disconnect();
  }
  console.log('PASS: delta recovery, reset, full lobby, viewer isolation, host permissions, metrics');
} finally {
  kernel.disconnect();
}
