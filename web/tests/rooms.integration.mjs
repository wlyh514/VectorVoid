// Run against an idle disposable vv-server; this test creates and resets live matches.
import assert from 'node:assert/strict';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { DEFAULT_MATCH_CONFIG } from '../src/configStorage.ts';
import { applyViewPatch, fromPlayerView, toCommand, toMatchConfig } from '../src/kernel/remoteProtocol.ts';
import { ClientFrameSchema, ServerFrameSchema } from '../src/kernel/wire_pb.ts';

assert.ok(process.argv[2], 'Expected the WebSocket URL of a disposable vv-server');
const gameplayUrl = new URL(process.argv[2]);
const lobbyUrl = new URL('/lobby', gameplayUrl);
const sockets = new Set();

function channel(url, label, protocol) {
  const socket = new WebSocket(url, protocol);
  socket.binaryType = 'arraybuffer';
  sockets.add(socket);
  const inbox = [];
  let wake;
  for (const type of ['open', 'message', 'error', 'close']) {
    socket.addEventListener(type, event => {
      if (type === 'close') sockets.delete(socket);
      inbox.push(event);
      wake?.();
    });
  }
  async function receive(description, select, timeout = 6000) {
    const deadline = performance.now() + timeout;
    for (;;) {
      const remaining = deadline - performance.now();
      assert.ok(remaining > 0, `${label}: timed out waiting for ${description}`);
      const event = inbox.shift();
      if (!event) {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, remaining);
          wake = () => { clearTimeout(timer); resolve(); };
        });
        wake = undefined;
        continue;
      }
      const result = select(event);
      if (result !== undefined) return result;
      assert.ok(event.type !== 'close' && event.type !== 'error', `${label}: disconnected waiting for ${description}`);
    }
  }
  return { socket, receive };
}

async function lobby(label) {
  const { socket, receive } = channel(lobbyUrl, label);
  await receive('lobby connection', event => event.type === 'open' ? true : undefined);
  return {
    close: () => socket.close(),
    send: message => socket.send(JSON.stringify(message)),
    expect: (type, matches = () => true, description = type) => receive(description, event => {
      if (event.type !== 'message') return;
      const message = JSON.parse(event.data);
      if (message.type === 'error' && type !== 'error') assert.fail(`${label}: ${message.message}`);
      if (message.type === type && matches(message)) return message;
    }),
  };
}

async function game(label, ticket, joinConfig, spectator = false, denied = false) {
  const url = new URL(gameplayUrl);
  url.searchParams.set('ticket', ticket);
  const { socket, receive } = channel(url, label, 'vv.protobuf.v3');
  const opened = await receive('gameplay handshake', event => {
    if (event.type === 'open') return true;
    if (event.type === 'close' || event.type === 'error') return false;
  });
  if (!opened) {
    assert.ok(denied, `${label}: gameplay refused the issued ticket`);
    return;
  }
  const send = (kind, value) => socket.send(toBinary(ClientFrameSchema,
    create(ClientFrameSchema, { body: { case: kind, value } })));
  const read = (description, select, timeout) => receive(description, event => {
    if (event.type !== 'message') return;
    return select(fromBinary(ServerFrameSchema, new Uint8Array(event.data)).body);
  }, timeout);
  send('join', { config: toMatchConfig(joinConfig), spectator });
  if (denied) {
    await receive('ticket rejection', event => {
      if (event.type === 'close' || event.type === 'error') return true;
      if (event.type !== 'message') return;
      const { case: kind } = fromBinary(ServerFrameSchema, new Uint8Array(event.data)).body;
      assert.equal(kind, 'error', `${label}: a rejected ticket must not receive a welcome or gameplay state`);
      return true;
    });
    socket.close();
    return;
  }
  const welcome = await read('gameplay welcome', body => {
    if (body.case === 'error') assert.fail(`${label}: ${body.value}`);
    if (body.case === 'welcome') return body.value;
  });
  let state;
  return {
    welcome,
    close: () => socket.close(),
    command: command => send('command', toCommand(command)),
    reset: cfg => send('resetMatch', toMatchConfig(cfg)),
    until: (description, matches, timeout) => read(description, body => {
      if (body.case === 'snapshot') {
        const { view, viewer, recording } = body.value;
        state = { view: fromPlayerView(view), viewer, recording };
      } else if (body.case === 'delta') {
        state = { ...state, view: applyViewPatch(state.view, body.value.patch) };
      } else {
        return;
      }
      if (matches(state)) return state;
    }, timeout),
  };
}

function settings(player_name, map_half_size, overrides = {}) {
  return { ...DEFAULT_MATCH_CONFIG, player_name, map_half_size, ai_count: 1, star_density: 0.4,
    pulsar_count: 0, wall_close_speed: 0, years_per_second: 1, ...overrides };
}

const alpha = settings('Alpha Captain', 5600);
const beta = settings('Beta Captain', 7100, { ai_count: 2 });
const wrongJoin = settings('Forged Pilot', 8800);
const finish = settings(alpha.player_name, 3200, { wall_close_speed: 30, years_per_second: 8 });
const roomEntry = (message, id) => message.rooms.find(room => room.id === id);
const member = (room, id) => room.members.find(candidate => candidate.id === id);
const phase = expected => ({ view }) => view.match_state.phase === expected;
const ticketOf = async peer => (await peer.expect('started')).ticket;

try {
  const browser = await lobby('room browser');
  await browser.expect('rooms');
  browser.send({ type: 'list' });
  assert.deepEqual((await browser.expect('rooms')).rooms, []);
  const alphaHost = await lobby('Alpha lobby host');
  const alphaGuest = await lobby('Alpha lobby guest');
  const alphaWatcher = await lobby('Alpha lobby spectator');
  alphaHost.send({ type: 'create', name: 'Alpha match', player: alpha.player_name, capacity: 3, config: alpha });
  await alphaHost.expect('error', () => true, 'capacity mismatch rejected');
  alphaHost.send({ type: 'create', name: 'Alpha match', player: alpha.player_name, capacity: 2, config: alpha });
  const roomA = await alphaHost.expect('room');
  assert.equal(roomA.name, 'Alpha match');
  assert.equal(roomA.host, roomA.self);
  const listedA = await browser.expect('rooms', message => Boolean(roomEntry(message, roomA.id)), 'Alpha listed after create');
  assert.deepEqual(roomEntry(listedA, roomA.id), { id: roomA.id, name: 'Alpha match', players: 1, capacity: 2, started: false });

  alphaGuest.send({ type: 'join', id: roomA.id, player: 'Alpha Wing', spectator: false });
  const guestRoom = await alphaGuest.expect('room');
  assert.equal(guestRoom.host, roomA.self);
  assert.equal(member(guestRoom, guestRoom.self).ready, false);
  alphaWatcher.send({ type: 'join', id: roomA.id, player: 'Alpha Observer', spectator: true });
  const watcherRoom = await alphaWatcher.expect('room');
  assert.equal(member(watcherRoom, watcherRoom.self).spectator, true);
  await alphaHost.expect('room', room => Boolean(member(room, watcherRoom.self)), 'both joins broadcast to the host');
  const fullA = await browser.expect('rooms', message => roomEntry(message, roomA.id)?.players === 2, 'Alpha pilot count updated');
  assert.equal(roomEntry(fullA, roomA.id).capacity, 2);
  browser.send({ type: 'join', id: roomA.id, player: 'Overflow Pilot', spectator: false });
  await browser.expect('error', () => true, 'full room did not admit another pilot');

  alphaHost.send({ type: 'start' });
  await alphaHost.expect('error', () => true, 'host cannot start before guest is ready');
  alphaGuest.send({ type: 'ready', ready: true });
  await alphaHost.expect('room', room => member(room, guestRoom.self)?.ready === true, 'ready change reached the host');
  alphaGuest.send({ type: 'start' });
  await alphaGuest.expect('error', () => true, 'ready guest cannot start the match');

  const betaHost = await lobby('Beta lobby host');
  const betaGuest = await lobby('Beta lobby guest');
  const transient = await lobby('Beta lobby transient pilot');
  betaHost.send({ type: 'create', name: 'Beta match', player: beta.player_name, capacity: 3, config: beta });
  const roomB = await betaHost.expect('room');
  assert.notEqual(roomB.id, roomA.id);
  betaGuest.send({ type: 'join', id: roomB.id, player: 'Beta Wing', spectator: false });
  const betaGuestRoom = await betaGuest.expect('room');
  transient.send({ type: 'join', id: roomB.id, player: 'Transient Pilot', spectator: false });
  const transientRoom = await transient.expect('room');
  await betaHost.expect('room', room => Boolean(member(room, transientRoom.self)), 'transient pilot reached roster');
  transient.close();
  await betaHost.expect('room', room => !member(room, transientRoom.self), 'closed lobby socket removed pilot');
  betaGuest.send({ type: 'ready', ready: true });
  await betaHost.expect('room', room => member(room, betaGuestRoom.self)?.ready === true, 'Beta pilot ready');

  alphaHost.send({ type: 'start' });
  betaHost.send({ type: 'start' });
  const [aHostTicket, aGuestTicket, aWatchTicket, bHostTicket, bGuestTicket] = await Promise.all(
    [alphaHost, alphaGuest, alphaWatcher, betaHost, betaGuest].map(ticketOf));
  const started = await browser.expect('rooms', message => roomEntry(message, roomA.id)?.started && roomEntry(message, roomB.id)?.started,
    'both started matches listed');
  assert.equal(roomEntry(started, roomB.id).players, 2);
  browser.send({ type: 'join', id: roomB.id, player: 'Late Pilot', spectator: false });
  await browser.expect('error', () => true, 'started match rejected a late pilot despite a free seat');
  for (const peer of [alphaHost, alphaGuest, alphaWatcher, betaHost, betaGuest]) peer.close();

  await game('invalid ticket', 'not-an-issued-ticket', wrongJoin, false, true);
  // Connect the guest before the host and misstate roles/settings in Join; the room owns admission and config.
  const aGuest = await game('Alpha gameplay guest', aGuestTicket, wrongJoin, true);
  const aWatcher = await game('Alpha gameplay spectator', aWatchTicket, wrongJoin);
  const aHost = await game('Alpha gameplay host', aHostTicket, wrongJoin);
  const bHost = await game('Beta gameplay host', bHostTicket, wrongJoin);
  const bGuest = await game('Beta gameplay guest', bGuestTicket, wrongJoin);
  assert.equal(aGuest.welcome.host, false);
  assert.equal(aWatcher.welcome.host, false);
  assert.equal(aHost.welcome.host, true);
  assert.equal(bHost.welcome.host, true);
  assert.notEqual(aHost.welcome.shipId, aGuest.welcome.shipId);
  await game('reused ticket', aGuestTicket, wrongJoin, false, true);

  const guestStart = await aGuest.until('guest’s own pilot view', phase('running'));
  assert.equal(guestStart.view.map_half_size, alpha.map_half_size);
  assert.equal(guestStart.view.self_ship.name, 'Alpha Wing');
  assert.equal(guestStart.viewer.inspect, undefined);
  const spectatorStart = await aWatcher.until('spectator’s map view', phase('running'));
  assert.equal(spectatorStart.viewer.inspect?.kind.case, 'map');
  const hostStart = await aHost.until('host pilot view', phase('running'));
  assert.equal(hostStart.view.self_ship.name, alpha.player_name);
  const betaStart = await bHost.until('first Beta ticks', ({ view }) => view.tick > 0);
  assert.equal(betaStart.view.map_half_size, beta.map_half_size);
  assert.equal(betaStart.view.self_ship.name, beta.player_name);

  // Raw frames bypass client-side permission checks. The ordered cruise command is a positive barrier.
  aGuest.reset(wrongJoin);
  aGuest.command({ type: 'set_paused', paused: true });
  aGuest.command({ type: 'set_cruise_speed', speed: 81 });
  const guestProof = await aGuest.until('guest command processed', ({ view }) => view.self_ship.cruise_speed === 81);
  assert.equal(guestProof.view.map_half_size, alpha.map_half_size);
  assert.equal(guestProof.view.match_state.phase, 'running');
  aHost.command({ type: 'set_paused', paused: true });
  const pausedA = await aGuest.until('host paused Alpha for its guest', phase('paused'));
  bHost.command({ type: 'set_game_speed', speed: 2 });
  const activeB = await bHost.until('Beta still advancing while Alpha is paused', ({ view }) =>
    view.years_per_second === 2 && view.tick > betaStart.view.tick);
  assert.equal(activeB.view.match_state.phase, 'running');
  assert.equal(activeB.view.map_half_size, beta.map_half_size);
  aGuest.command({ type: 'set_cruise_speed', speed: 67 });
  const stillPaused = await aGuest.until('Alpha command processed without ticking', ({ view }) => view.self_ship.cruise_speed === 67);
  assert.equal(stillPaused.view.tick, pausedA.view.tick);

  aHost.reset(finish);
  const resetA = await aGuest.until('Alpha reset propagated to its guest', ({ view }) => view.map_half_size === finish.map_half_size);
  assert.equal(resetA.view.match_state.phase, 'running');
  assert.equal(resetA.view.self_ship.name, 'Alpha Wing');
  const terminal = await aHost.until('Alpha finished and delivered a recording', ({ recording }) => recording.byteLength > 0, 30000);
  assert.ok(terminal.view.civs.every(civ => !civ.alive || civ.extracted));
  bHost.command({ type: 'set_game_speed', speed: 1 });
  const afterFinish = await bHost.until('Beta clock and world survived Alpha reset and finish', ({ view }) =>
    view.years_per_second === 1 && view.tick > activeB.view.tick);
  assert.equal(afterFinish.view.map_half_size, beta.map_half_size);
  assert.equal(afterFinish.view.match_state.phase, 'running');
  assert.equal(afterFinish.recording.byteLength, 0);

  browser.send({ type: 'join', id: roomA.id, player: 'Grace Observer', spectator: true });
  const late = await game('Alpha grace spectator', await ticketOf(browser), wrongJoin);
  const archive = await late.until('recording delivered to a spectator during grace', ({ recording }) => recording.byteLength > 0);
  assert.deepEqual(archive.recording, terminal.recording);
  assert.equal(archive.viewer.inspect?.kind.case, 'map');

  bHost.close();
  await bGuest.until('Beta guest inherits gameplay host on disconnect', ({ viewer }) => viewer.host);
  bGuest.command({ type: 'set_paused', paused: true });
  await bGuest.until('new Beta host can pause', phase('paused'));
  bGuest.close();
  const finalBrowse = await lobby('browser after gameplay disconnects');
  await finalBrowse.expect('rooms', message => !roomEntry(message, roomB.id) && roomEntry(message, roomA.id)?.started,
    'empty live Beta removed without affecting Alpha grace');

  // Persistent room lifecycle: create without pre-config, adjust config inside room,
  // keep /lobby open during gameplay, return to room, match ends immediately when all pilots return,
  // and room survives to launch a 2nd match!
  const pHost = await lobby('Persistent room host');
  const pGuest = await lobby('Persistent room guest');
  pHost.send({ type: 'create', name: 'Persistent Reach', player: 'Host One' });
  const pRoom0 = await pHost.expect('room');
  assert.equal(pRoom0.started, false);
  const updatedCfg = settings('Host One', 8400, { ai_count: 3, gate_count: 2 });
  pHost.send({ type: 'update_config', config: updatedCfg });
  const pRoomCfg = await pHost.expect('room', r => r.config.map_half_size === 8400 && r.capacity === 4,
    'host updated room config inside waiting room');
  pGuest.send({ type: 'join', id: pRoomCfg.id, player: 'Wing Two', spectator: false });
  await pGuest.expect('room', r => r.config.map_half_size === 8400);
  pGuest.send({ type: 'set_role', spectator: true });
  await pHost.expect('room', r => r.members.some(m => m.name === 'Wing Two' && m.spectator === true));
  pGuest.send({ type: 'set_role', spectator: false });
  await pHost.expect('room', r => r.members.some(m => m.name === 'Wing Two' && m.spectator === false));
  pGuest.send({ type: 'ready', ready: true });
  await pHost.expect('room', r => r.members.some(m => m.name === 'Wing Two' && m.ready === true));

  pHost.send({ type: 'start' });
  const [pHostT1, pGuestT1] = await Promise.all([pHost, pGuest].map(ticketOf));
  // Keep /lobby sockets OPEN while playing!
  const pHostGame1 = await game('Persistent host match 1', pHostT1, wrongJoin);
  const pGuestGame1 = await game('Persistent guest match 1', pGuestT1, wrongJoin);
  const pStart1 = await pHostGame1.until('match 1 started with room config', phase('running'));
  assert.equal(pStart1.view.map_half_size, 8400);

  // Host gives up to AI and returns to room; match stays live while guest is still playing.
  pHostGame1.close();
  pHost.send({ type: 'return_to_room' });
  const hostBackWhileLive = await pHost.expect('room', r => r.started === true && r.members.some(m => m.id === r.self && !m.in_game),
    'host returned to live room while guest still plays');
  assert.equal(hostBackWhileLive.started, true);

  // Guest also returns to room -> match ends immediately and room resets to staging while keeping config!
  pGuestGame1.close();
  pGuest.send({ type: 'return_to_room' });
  const roomReset = await pHost.expect('room', r => r.started === false && r.config.map_half_size === 8400,
    'match ended immediately once all pilots returned, room survived');
  assert.equal(roomReset.members.length, 2);

  // Ready up and launch a 2nd match in the exact same persistent room!
  pGuest.send({ type: 'ready', ready: true });
  await pHost.expect('room', r => r.members.some(m => m.name === 'Wing Two' && m.ready === true));
  pHost.send({ type: 'start' });
  const [pHostT2, pGuestT2] = await Promise.all([pHost, pGuest].map(ticketOf));
  const pHostGame2 = await game('Persistent host match 2', pHostT2, wrongJoin);
  const pGuestGame2 = await game('Persistent guest match 2', pGuestT2, wrongJoin);
  const pStart2 = await pHostGame2.until('match 2 running in persistent room', phase('running'));
  assert.equal(pStart2.view.map_half_size, 8400);
  pHostGame2.close();
  pGuestGame2.close();
  pHost.close();
  pGuest.close();

  console.log('PASS: room discovery, ready/start, persistent rooms, in-room config, return-to-room, isolated matches, recording grace, and disconnect cleanup');
} finally {
  for (const socket of sockets) socket.close();
}
