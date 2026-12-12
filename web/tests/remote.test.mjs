import assert from 'node:assert/strict';
import test from 'node:test';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { RemoteWsKernel } from '../src/kernel/remoteKernel.ts';
import { ClientFrameSchema, ServerFrameSchema } from '../src/kernel/wire_pb.ts';

const config = {
  seed: 42071, player_name: 'Vanguard', player_color: '#74e2f2', ai_count: 5,
  map_half_size: 7200, star_density: 1.3, planet_rarity: 0.8, pulsar_count: 4,
  gate_count: 5, wall_close_speed: 6.5, years_per_second: 2,
};

class Socket extends EventTarget {
  static OPEN = 1;
  static last;
  readyState = 0;
  sent = [];

  constructor() {
    super();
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

const welcome = (socket) => socket.server({
  case: 'welcome', value: { shipId: 12, catalog: { facilitySlots: 16 } },
});
const snapshot = (socket, epoch, seq, view = {}) => socket.server({
  case: 'snapshot', value: { epoch, seq, view: { ...emptyView, ...view } },
});
const delta = (socket, epoch, baseSeq, seq, patch) => socket.server({
  case: 'delta', value: { epoch, baseSeq, seq, patch },
});

async function connect(kernel) {
  const pending = kernel.connect(config);
  const socket = Socket.last;
  socket.open();
  welcome(socket);
  const session = await pending;
  assert.equal(session.shipId, 12);
  assert.equal(session.catalog.facility_slots, 16);
  return socket;
}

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
  delta(socket, 7, 5, 6, { tick: 11n });
  delta(socket, 8, 7, 8, { tick: 12n });
  delta(socket, 8, 5, 6, { tick: 13n });
  snapshot(socket, 8, 4, { tick: 14n });
  assert.deepEqual(ticks, [10]);
  assert.deepEqual(socket.sent.map(({ case: kind }) => kind), ['join', 'resync']);
  assert.equal(socket.sent[1].value, true);

  snapshot(socket, 9, 1, { tick: 0n });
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
  const socket = await connect(kernel);
  kernel.sendCommand({ type: 'set_target_ship', target_id: 0 });
  kernel.sendCommand({ type: 'set_target_ship', target_id: null });
  kernel.sendCommand({ type: 'set_route', stops: [{ kind: 'orbit_star', star_id: 0, radius: 15, direction: -1 }] });
  kernel.resetMatch({ ...config, gate_count: 0, pulsar_count: 0 });
  assert.equal(socket.sent[0].value.name, config.player_name);
  assert.equal(socket.sent[1].value.action.value.targetId, 0);
  assert.equal(socket.sent[2].value.action.value.targetId, undefined);
  assert.equal(socket.sent[3].value.action.value.stops[0].kind.value.direction, -1);
  assert.equal(socket.sent[4].value.seed, 42071n);
  assert.equal(socket.sent[4].value.gateCount, 0);
  assert.equal(socket.sent[4].value.pulsarCount, 0);
});
