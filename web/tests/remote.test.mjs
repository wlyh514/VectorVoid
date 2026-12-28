import assert from 'node:assert/strict';
import test from 'node:test';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { RemoteWsKernel } from '../src/kernel/remoteKernel.ts';
import { ClientFrameSchema, ServerFrameSchema } from '../src/kernel/wire_pb.ts';

const config = {
  seed: 42071, player_name: 'Vanguard', player_color: '#74e2f2', ai_count: 5,
  map_half_size: 7200, star_density: 1.3, planet_rarity: 0.8, pulsar_count: 4,
  gate_count: 5, wall_close_speed: 6.5, years_per_second: 2,
  research_progress_multiplier: 2.5,
};

class Socket extends EventTarget {
  static OPEN = 1;
  static last;
  readyState = 0;
  sent = [];

  constructor(_url, protocol) {
    super();
    this.protocol = protocol;
    Socket.last = this;
  }

  open() {
    this.readyState = Socket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }

  send(bytes) {
    this.sent.push(fromBinary(ClientFrameSchema, bytes).body);
  }

  server(body) {
    const bytes = toBinary(ServerFrameSchema, create(ServerFrameSchema, { body }));
    this.dispatchEvent(new MessageEvent('message', { data: bytes.buffer }));
  }
}

globalThis.WebSocket = Socket;

const emptyView = {
  matchState: { phase: { case: 'running', value: {} } },
  walls: {},
  selfShip: {
    id: 12, pos: {}, vel: {}, thrust: {}, gravity: {}, drivePenalty: {}, netAccel: {},
    resources: {}, caps: {}, rates: { flows: {} },
  },
  routePreview: {},
};

const welcome = (socket, shipId = 12, host = false) => socket.server({
  case: 'welcome', value: { shipId, host, catalog: { facilitySlots: 6 } },
});
const snapshot = (socket, epoch, seq, view = {}, viewer = {}, recording) => socket.server({
  case: 'snapshot', value: { epoch, seq, view: { ...emptyView, ...view }, viewer, recording },
});
const delta = (socket, epoch, baseSeq, seq, patch) => socket.server({
  case: 'delta', value: { epoch, baseSeq, seq, patch },
});

async function connect(kernel, shipId = 12, onDisconnect, host = false) {
  const pending = kernel.connect(config, onDisconnect);
  const socket = Socket.last;
  assert.equal(socket.protocol, 'vv.protobuf.v4');
  socket.open();
  welcome(socket, shipId, host);
  const session = await pending;
  assert.equal(session.shipId, shipId);
  assert.equal(session.catalog.facility_slots, 6);
  return socket;
}

test('remote chart blends accepted deltas but snaps across full-snapshot stream discontinuities', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel);
  const publish = (epoch, seq, tick, x) => snapshot(socket, epoch, seq, {
    tick, selfShip: { ...emptyView.selfShip, pos: { x } },
  });

  publish(2, 1, 1n, 0);
  now += 50;
  delta(socket, 2, 1, 2, { tick: 2n, selfShip: { pos: { x: 10 } } });
  assert.equal(kernel.getLatestView().self_ship.pos.x, 10);
  assert.equal(kernel.sampleChartView(now).self_ship.pos.x, 0);

  now += 50;
  publish(2, 4, 3n, 20);
  assert.equal(kernel.sampleChartView(now).self_ship.pos.x, 20);
  now += 50;
  publish(3, 5, 4n, 30);
  assert.equal(kernel.sampleChartView(now).self_ship.pos.x, 30);
});

test('remote delta applies keyed visibility, explicit order, and present empty replacements without mutating prior views', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel);
  const seen = [];
  kernel.onSnapshot((view) => seen.push(view));
  snapshot(socket, 4, 1, {
    tick: 50n,
    time: 1,
    stars: [{ id: 3, name: 'old', pos: {} }, { id: 8, name: 'hidden', pos: {} }],
    contacts: [{ id: 8, pos: {}, vel: {} }],
    events: [{ time: 1, kind: { case: 'wallWarning', value: {} } }],
  });
  delta(socket, 4, 1, 2, {
    tick: 51n, time: 0,
    stars: { upserts: [{ id: 9, pos: {} }, { id: 3, name: 'updated', pos: {} }], removals: [8], order: { ids: [3, 9] } },
    contacts: { removals: [8], order: {} },
    events: {},
  });
  assert.deepEqual(seen.map((view) => view.stars.map(({ id, name }) => [id, name])), [
    [[3, 'old'], [8, 'hidden']], [[3, 'updated'], [9, '']],
  ]);
  assert.equal(kernel.getLatestView().tick, 51);
  assert.equal(kernel.getLatestView().time, 0);
  assert.deepEqual(kernel.getLatestView().contacts, []);
  assert.deepEqual(kernel.getLatestView().events, []);
  assert.deepEqual(seen[0].events, [{ kind: 'wall_warning', time: 1 }]);
});

test('remote waits for a fresh full snapshot after a baseline mismatch and ignores obsolete frames', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel);
  const ticks = [];
  kernel.onSnapshot((view) => ticks.push(view.tick));
  snapshot(socket, 8, 5, { tick: 10n });
  assert.equal(kernel.sampleChartView(performance.now()).tick, 10);
  delta(socket, 7, 5, 6, { tick: 11n });
  delta(socket, 8, 7, 8, { tick: 12n });
  delta(socket, 8, 5, 6, { tick: 13n });
  snapshot(socket, 8, 4, { tick: 14n });
  assert.deepEqual(ticks, [10]);
  assert.equal(kernel.sampleChartView(performance.now()), null);
  assert.deepEqual(socket.sent.map(({ case: kind }) => kind), ['join', 'resync']);
  assert.equal(socket.sent[1].value, true);

  snapshot(socket, 9, 1, { tick: 0n });
  assert.equal(kernel.sampleChartView(performance.now()).tick, 0);
  delta(socket, 8, 8, 9, { tick: 15n });
  delta(socket, 9, 1, 2, { tick: 1n });
  assert.deepEqual(ticks, [10, 0, 1]);
});

test('remote accepts wrapped serials and resyncs atomically after an invalid entity order', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel);
  const ticks = [];
  kernel.onSnapshot((view) => ticks.push(view.tick));
  snapshot(socket, 0xffffffff, 0xffffffff, { tick: 80n });
  delta(socket, 0xffffffff, 0xffffffff, 0, { tick: 81n });
  snapshot(socket, 0, 1, { tick: 2n, civs: [{ id: 0 }, { id: 1 }] });
  snapshot(socket, 0xffffffff, 2, { tick: 82n });

  delta(socket, 0, 1, 2, { tick: 3n, civs: { order: { ids: [0, 0] } } });
  assert.deepEqual(ticks, [80, 81, 2]);
  assert.deepEqual(kernel.getLatestView().civs.map(({ id }) => id), [0, 1]);
  assert.deepEqual(socket.sent.map(({ case: kind }) => kind), ['join', 'resync']);

  snapshot(socket, 0, 2, { tick: 3n, civs: [{ id: 1 }, { id: 0 }] });
  delta(socket, 0, 2, 3, { tick: 4n, civs: { upserts: [{ id: 0, name: 'Vanguard' }] } });
  assert.deepEqual(ticks, [80, 81, 2, 3, 4]);
  assert.deepEqual(kernel.getLatestView().civs.map(({ id, name }) => [id, name]), [[1, ''], [0, 'Vanguard']]);
});

test('remote isolates reconnects, including a handshake superseded before welcome', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const first = kernel.connect(config);
  const abandoned = Socket.last;
  const rejected = assert.rejects(first);
  const original = await connect(kernel);
  await rejected;
  snapshot(original, 12, 30, { tick: 42n });
  const next = await connect(kernel);
  assert.equal(kernel.getLatestView(), null);
  abandoned.open();
  welcome(abandoned);
  snapshot(original, 12, 31, { tick: 43n });
  original.close();
  assert.deepEqual(abandoned.sent, []);
  assert.equal(kernel.getLatestView(), null);
  snapshot(next, 1, 1, { tick: 1n });
  assert.equal(kernel.getLatestView().tick, 1);
});

test('remote sends typed commands and reset config without losing zero-valued presence', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel, 0, undefined, true);
  kernel.sendCommand({ type: 'set_target_ship', target_id: 0 });
  kernel.sendCommand({ type: 'set_target_ship', target_id: null });
  kernel.sendCommand({ type: 'set_route', stops: [{ kind: 'orbit_star', star_id: 0, radius: 15, direction: -1 }] });
  kernel.resetMatch({ ...config, gate_count: 0, pulsar_count: 0 });
  assert.equal(socket.sent[0].value.config.playerName, config.player_name);
  assert.equal(socket.sent[0].value.config.researchProgressMultiplier, 2.5);
  assert.equal(socket.sent[1].value.action.value.targetId, 0);
  assert.equal(socket.sent[2].value.action.value.targetId, undefined);
  assert.equal(socket.sent[3].value.action.value.stops[0].kind.value.direction, -1);
  assert.equal(socket.sent[4].value.seed, 42071n);
  assert.equal(socket.sent[4].value.gateCount, 0);
  assert.equal(socket.sent[4].value.pulsarCount, 0);

  kernel.sendCommand({ type: 'launch_torpedo', vx: -174.25, vy: 0 });
  const launch = socket.sent[5].value.action;
  assert.equal(launch.case, 'launchTorpedo');
  assert.equal(launch.value.vx, -174.25);
  assert.equal(launch.value.vy, 0);
});

test('remote clock and reset authority follows host metadata instead of ship IDs', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  const host = await connect(kernel, 2, undefined, true);
  kernel.sendCommand({ type: 'set_paused', paused: true });
  kernel.sendCommand({ type: 'set_game_speed', speed: 0.5 });
  assert.equal(host.sent[1].value.action.case, 'setPaused');
  assert.equal(host.sent[2].value.action.case, 'setGameSpeed');
  assert.equal(host.sent[2].value.action.value.speed, 0.5);

  const guest = await connect(kernel, 0);
  kernel.sendCommand({ type: 'set_paused', paused: false });
  kernel.sendCommand({ type: 'set_game_speed', speed: 2 });
  kernel.resetMatch(config);
  kernel.sendCommand({ type: 'cut_thrust' });
  assert.deepEqual(guest.sent.map(({ case: kind }) => kind), ['join', 'command']);
  assert.equal(guest.sent[1].value.action.case, 'cutThrust');

  snapshot(guest, 1, 1, {}, { host: true });
  assert.equal(kernel.isHost, true);
  kernel.resetMatch(config);
  assert.equal(guest.sent[2].case, 'resetMatch');
});

test('remote inspection changes only with its authoritative baseline and does not grant ship controls', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws', true);
  t.after(() => kernel.disconnect());
  const socket = await connect(kernel, 0, undefined, true);
  assert.equal(socket.sent[0].value.spectator, true);

  const publications = [];
  kernel.onSnapshot((view) => publications.push([kernel.inspectTarget, view.self_ship.id, view.tick]));
  snapshot(socket, 1, 1, { selfShip: { ...emptyView.selfShip, id: 0 }, tick: 27n }, {
    host: true, inspect: { kind: { case: 'map', value: {} } },
  });
  kernel.inspect(12);
  assert.deepEqual(socket.sent[1].value.kind, { case: 'civ', value: 12 });
  assert.equal(kernel.inspectTarget, 'map');

  snapshot(socket, 2, 2, { tick: 27n }, { host: true, inspect: { kind: { case: 'civ', value: 12 } } });
  delta(socket, 1, 1, 2, { tick: 900n, selfShip: { id: 0 } });
  delta(socket, 2, 2, 3, { tick: 28n });
  assert.deepEqual(publications, [['map', 0, 27], [12, 12, 27], [12, 12, 28]]);
  assert.equal(kernel.sampleChartView(performance.now()).self_ship.id, 12);

  kernel.sendCommand({ type: 'cut_thrust' });
  kernel.sendCommand({ type: 'set_paused', paused: true });
  kernel.inspect(0);
  kernel.inspect('map', 3);
  assert.deepEqual(socket.sent.slice(2).map(({ case: kind }) => kind), ['command', 'inspect', 'inspect']);
  assert.deepEqual(socket.sent[3].value.kind, { case: 'civ', value: 0 });
  assert.equal(socket.sent[4].value.kind.case, 'map');
  assert.equal(socket.sent[4].value.mapFocus, 3);
});

test('a finished recording is available on publication and preserves terminal state after server release', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  let disconnects = 0;
  const socket = await connect(kernel, 0, () => { disconnects += 1; }, true);
  const recording = new Uint8Array([7, 20, 0]);
  const publications = [];
  kernel.onSnapshot((view) => publications.push([view.tick, kernel.getRecording()]));
  snapshot(socket, 1, 1, { tick: 56n }, { host: true });
  snapshot(socket, 2, 2, {
    tick: 57n,
    matchState: { phase: { case: 'paused', value: {} } },
    selfShip: { ...emptyView.selfShip, id: 0 },
  }, { inspect: { kind: { case: 'map', value: {} } } }, recording);
  assert.deepEqual(publications, [[56, null], [57, recording]]);

  // Subsequent POV snapshots don't repeat the recording.
  snapshot(socket, 3, 3, { tick: 57n }, { inspect: { kind: { case: 'civ', value: 12 } } });
  socket.close();
  kernel.resetMatch(config);
  kernel.sendCommand({ type: 'set_paused', paused: false });
  assert.equal(socket.sent.length, 1);
  assert.equal(disconnects, 0);
  assert.equal(kernel.inspectTarget, 12);
  assert.equal(kernel.getLatestView().tick, 57);
  assert.equal(kernel.sampleChartView(performance.now()).self_ship.id, 12);
  assert.deepEqual(kernel.getRecording(), recording);

  await connect(kernel, 0);
  assert.equal(kernel.inspectTarget, null);
  assert.equal(kernel.getLatestView(), null);
  assert.equal(kernel.getRecording(), null);
});

test('failed joins reject, while unexpected live disconnects report once and clear both views', async (t) => {
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => kernel.disconnect());
  let disconnects = 0;
  const onDisconnect = () => { disconnects += 1; };
  const pending = kernel.connect(config, onDisconnect);
  const offline = Socket.last;
  offline.close();
  await assert.rejects(pending, /Server closed connection/);
  assert.equal(disconnects, 0);

  const live = await connect(kernel, 12, onDisconnect);
  snapshot(live, 1, 1, { tick: 5n });
  live.dispatchEvent(new Event('error'));
  live.close();
  assert.equal(disconnects, 1);
  assert.equal(kernel.getLatestView(), null);
  assert.equal(kernel.sampleChartView(performance.now()), null);

  const recovered = await connect(kernel, 3, onDisconnect);
  snapshot(recovered, 1, 1, { tick: 8n });
  live.close();
  assert.equal(kernel.getLatestView().tick, 8);
  kernel.disconnect();
  assert.equal(disconnects, 1);
});

test('the state-stream watchdog allows background throttling but detects a foreground stall', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const elapse = (ms) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
  const kernel = new RemoteWsKernel('ws://localhost/ws');
  t.after(() => {
    kernel.disconnect();
    delete globalThis.document;
  });
  let disconnects = 0;
  const socket = await connect(kernel, 12, () => { disconnects += 1; });

  elapse(5000);
  snapshot(socket, 1, 1);
  elapse(1000);
  assert.equal(disconnects, 0);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  elapse(30000);
  assert.equal(disconnects, 0);

  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  elapse(5000);
  assert.equal(disconnects, 0);
  elapse(1000);
  assert.equal(disconnects, 1);
  assert.equal(kernel.getLatestView(), null);
});
