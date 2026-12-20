import {
  DEFAULT_MATCH_CONFIG,
  generateRandomSeed,
  sanitizeMatchConfig,
} from '../configStorage.ts';
import { getLocale, t, type Locale, type MessageKey } from '../i18n/index.ts';
import type { LobbyState } from '../kernel/lobbyClient.ts';
import type { MatchConfig } from '../protocol.ts';
import { ti } from './icons.ts';

export interface LobbyActions {
  readonly connect: (address: string) => void;
  readonly create: (roomName: string, player: string) => void;
  readonly join: (id: string, player: string, spectator: boolean) => void;
  readonly updateConfig: (config: MatchConfig) => void;
  readonly setRole: (spectator: boolean) => void;
  readonly ready: (ready: boolean) => void;
  readonly start: () => void;
  readonly spectateMatch: () => void;
  readonly leave: () => void;
  readonly back: () => void;
  readonly onColorChange?: (color: string) => void;
}

export function createLobbyPanel(actions: LobbyActions) {
  const element = document.createElement('section');
  element.className = 'front-page lobby-page';
  element.innerHTML = `
    <header class="front-page-header">
      <div class="front-header-left">
        <button class="btn-secondary icon-inline-btn" type="button" data-action="back">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span data-el="back-label"></span>
        </button>
        <div class="front-title-stack">
          <h2 id="lobby-heading" tabindex="-1"></h2>
          <p class="front-subtitle" data-el="subtitle"></p>
        </div>
      </div>
      <div class="front-header-right">
        <span class="conn-pill" data-el="conn-pill">
          <span class="conn-dot"></span>
          <span data-el="conn-text"></span>
        </span>
      </div>
    </header>

    <div class="lobby-browser-grid" data-el="browser-view">
      <aside class="front-card lobby-sidebar-card">
        <form class="lobby-connect-form" data-el="connect-form">
          <div class="lobby-field-row">
            <label class="field">
              <span data-copy="kernel.server_url"></span>
              <input name="address" type="text" spellcheck="false" required />
            </label>
            <button class="btn-secondary" type="submit" data-copy="kernel.join"></button>
          </div>
        </form>

        <div class="lobby-identity-row">
          <label class="field">
            <span data-copy="kernel.civ_name"></span>
            <input name="player" type="text" maxlength="24" required />
          </label>
          <label class="field field-color-sm">
            <span data-copy="kernel.civ_color"></span>
            <input name="color" type="color" value="#74e2f2" />
          </label>
        </div>

        <form class="lobby-create-form" data-el="create-form">
          <div class="lobby-field-row">
            <label class="field">
              <span data-copy="lobby.room_name"></span>
              <input name="roomName" type="text" maxlength="80" required />
            </label>
            <button class="btn-primary icon-inline-btn" type="submit" data-action="create">
              ${ti('circle-plus', { size: 15 })}
              <span data-copy="lobby.create"></span>
            </button>
          </div>
        </form>
      </aside>

      <section class="front-card lobby-rooms-card">
        <div class="front-card-head">
          <h3 data-copy="lobby.rooms"></h3>
        </div>
        <p class="lobby-status" data-el="browser-status" role="status" hidden></p>
        <p class="form-error" data-el="browser-error" role="alert" hidden></p>
        <ul class="lobby-entries" data-el="room-list"></ul>
      </section>
    </div>

    <div class="lobby-room-grid" data-el="room-view" hidden>
      <div class="room-live-banner" data-el="live-banner" hidden>
        <div class="room-live-copy">
          ${ti('sparkles', { size: 16, color: '#5ce0a0' })}
          <span data-copy="lobby.match_live_banner"></span>
        </div>
        <button class="btn-primary icon-inline-btn" type="button" data-action="spectate-live">
          ${ti('eye', { size: 15 })}
          <span data-copy="lobby.spectate_live"></span>
        </button>
      </div>

      <section class="front-card lobby-roster-card">
        <div class="front-card-head">
          <h3 data-copy="lobby.roster"></h3>
          <span class="mono-val" data-el="roster-count"></span>
        </div>

        <ul class="lobby-entries" data-el="roster-list"></ul>

        <div class="room-self-bar" data-el="self-bar">
          <div class="role-toggle-group" role="group">
            <button type="button" class="role-btn" data-action="role-pilot" data-copy="lobby.role_pilot"></button>
            <button type="button" class="role-btn" data-action="role-spectator" data-copy="lobby.role_spectator"></button>
          </div>
          <label class="field-inline-color">
            <span data-copy="kernel.civ_color"></span>
            <input name="roomColor" type="color" value="#74e2f2" />
          </label>
        </div>

        <p class="lobby-status" data-el="room-status" role="status" hidden></p>
        <p class="form-error" data-el="room-error" role="alert" hidden></p>

        <div class="room-footer-actions">
          <button class="btn-primary room-primary-btn" type="button" data-action="room-primary" hidden></button>
        </div>
      </section>

      <section class="front-card lobby-config-card">
        <div class="front-card-head">
          <div>
            <h3 data-copy="lobby.room_settings"></h3>
            <p class="muted-tiny" data-el="cfg-readonly-note" data-copy="lobby.room_settings_readonly" hidden></p>
          </div>
          <div class="room-cfg-head-actions" data-el="cfg-host-actions">
            <button class="btn-secondary btn-xs" type="button" data-action="cfg-random-seed" data-copy="lobby.randomize_seed"></button>
            <button class="btn-secondary btn-xs" type="button" data-action="cfg-reset" data-copy="kernel.reset_defaults"></button>
          </div>
        </div>

        <div class="room-config-grid" data-el="cfg-form">
          <div class="field-row-2">
            <label class="field">
              <span data-copy="lobby.capacity"></span>
              <input name="capacity" type="number" min="2" max="41" step="1" value="13" />
            </label>
            <label class="field">
              <span data-copy="kernel.seed"></span>
              <input name="seed" type="number" min="1" max="9999999" step="1" value="42071" />
            </label>
          </div>
          <p class="muted-tiny" data-copy="lobby.capacity_hint"></p>

          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span data-copy="kernel.map_size"></span>
                <strong class="mono-val" data-el="val-map-size">5600 km</strong>
              </span>
              <input class="range-input" name="mapHalfSize" type="range" min="3200" max="24000" step="400" value="5600" />
            </label>
            <label class="field">
              <span class="field-head">
                <span data-copy="kernel.years_per_sec"></span>
                <strong class="mono-val" data-el="val-yps">0.5 yr/s</strong>
              </span>
              <input name="yps" type="number" min="0.1" max="12" step="0.05" value="0.5" />
            </label>
          </div>

          <div class="field-row-2">
            <label class="field">
              <span class="field-head">
                <span data-copy="kernel.star_density"></span>
                <strong class="mono-val" data-el="val-density">1.0×</strong>
              </span>
              <input class="range-input" name="starDensity" type="range" min="0.25" max="2.5" step="0.05" value="1.0" />
            </label>
            <label class="field">
              <span class="field-head">
                <span data-copy="kernel.planet_rarity"></span>
                <strong class="mono-val" data-el="val-rarity">1.0×</strong>
              </span>
              <input class="range-input" name="planetRarity" type="range" min="0.4" max="3.0" step="0.1" value="1.0" />
            </label>
          </div>

          <div class="field-row-2">
            <label class="field">
              <span data-copy="kernel.pulsar_count"></span>
              <input name="pulsars" type="number" min="0" max="16" step="1" value="3" />
            </label>
            <label class="field">
              <span data-copy="kernel.gate_count"></span>
              <input name="gates" type="number" min="1" max="12" step="1" value="1" />
            </label>
          </div>

          <div class="field-row-2">
            <label class="field">
              <span data-copy="kernel.wall_speed"></span>
              <input name="wallSpeed" type="number" min="0" max="50" step="0.5" value="8.5" />
            </label>
            <label class="field">
              <span class="field-head">
                <span data-copy="kernel.research_progress_multiplier"></span>
                <strong class="mono-val" data-el="val-research-mult">1.0×</strong>
              </span>
              <input class="range-input" name="researchMult" type="range" min="0.1" max="10" step="0.1" value="1" />
            </label>
          </div>
        </div>
      </section>
    </div>
  `;

  const $ = <T extends HTMLElement>(selector: string): T => element.querySelector<T>(selector)!;
  const heading = $('#lobby-heading');
  const subtitle = $('[data-el="subtitle"]');
  const backBtn = $<HTMLButtonElement>('[data-action="back"]');
  const backLabel = $('[data-el="back-label"]');
  const connPill = $('[data-el="conn-pill"]');
  const connText = $('[data-el="conn-text"]');

  const browserView = $('[data-el="browser-view"]');
  const roomView = $('[data-el="room-view"]');
  const liveBanner = $('[data-el="live-banner"]');
  const spectateLiveBtn = $<HTMLButtonElement>('[data-action="spectate-live"]');

  const connectForm = $<HTMLFormElement>('[data-el="connect-form"]');
  const createForm = $<HTMLFormElement>('[data-el="create-form"]');
  const address = $<HTMLInputElement>('[name="address"]');
  const player = $<HTMLInputElement>('[name="player"]');
  const colorInput = $<HTMLInputElement>('[name="color"]');
  const roomColorInput = $<HTMLInputElement>('[name="roomColor"]');
  const roomNameInput = $<HTMLInputElement>('[name="roomName"]');
  const connectBtn = connectForm.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const createBtn = $<HTMLButtonElement>('[data-action="create"]');

  const browserStatus = $('[data-el="browser-status"]');
  const browserError = $('[data-el="browser-error"]');
  const roomList = $('[data-el="room-list"]');

  const rosterCount = $('[data-el="roster-count"]');
  const rosterList = $('[data-el="roster-list"]');
  const selfBar = $('[data-el="self-bar"]');
  const rolePilotBtn = $<HTMLButtonElement>('[data-action="role-pilot"]');
  const roleSpectatorBtn = $<HTMLButtonElement>('[data-action="role-spectator"]');
  const roomStatus = $('[data-el="room-status"]');
  const roomError = $('[data-el="room-error"]');
  const roomPrimaryBtn = $<HTMLButtonElement>('[data-action="room-primary"]');

  const cfgHostActions = $('[data-el="cfg-host-actions"]');
  const cfgReadonlyNote = $('[data-el="cfg-readonly-note"]');
  const cfgRandomSeedBtn = $<HTMLButtonElement>('[data-action="cfg-random-seed"]');
  const cfgResetBtn = $<HTMLButtonElement>('[data-action="cfg-reset"]');

  const rCapacity = $<HTMLInputElement>('[name="capacity"]');
  const rSeed = $<HTMLInputElement>('[name="seed"]');
  const rMapHalfSize = $<HTMLInputElement>('[name="mapHalfSize"]');
  const rYps = $<HTMLInputElement>('[name="yps"]');
  const rStarDensity = $<HTMLInputElement>('[name="starDensity"]');
  const rPlanetRarity = $<HTMLInputElement>('[name="planetRarity"]');
  const rPulsars = $<HTMLInputElement>('[name="pulsars"]');
  const rGates = $<HTMLInputElement>('[name="gates"]');
  const rWallSpeed = $<HTMLInputElement>('[name="wallSpeed"]');
  const rResearchMult = $<HTMLInputElement>('[name="researchMult"]');
  const valMapSize = $('[data-el="val-map-size"]');
  const valYps = $('[data-el="val-yps"]');
  const valDensity = $('[data-el="val-density"]');
  const valRarity = $('[data-el="val-rarity"]');
  const valResearchMult = $('[data-el="val-research-mult"]');

  const cfgInputs = [
    rCapacity,
    rSeed,
    rMapHalfSize,
    rYps,
    rStarDensity,
    rPlanetRarity,
    rPulsars,
    rGates,
    rWallSpeed,
    rResearchMult,
  ] as const;

  let current: LobbyState = {
    connection: 'offline',
    rooms: [],
    room: null,
    pending: false,
    error: null,
  };
  let renderedLocale: Locale | undefined;
  let lastSyncedRoomId: string | null = null;
  let configDebounce: ReturnType<typeof setTimeout> | undefined;

  function setMessage(target: HTMLElement, message: string): void {
    if (target.textContent !== message) target.textContent = message;
    target.hidden = message.length === 0;
  }

  function playerName(): string {
    const name = player.value.trim();
    player.setCustomValidity(name ? '' : t('lobby.enter_name'));
    return player.reportValidity() ? name : '';
  }

  function updateRoomConfigReadouts(): void {
    valMapSize.textContent = `${Math.round(Number(rMapHalfSize.value) || DEFAULT_MATCH_CONFIG.map_half_size)} km`;
    const density = Number(rStarDensity.value) || DEFAULT_MATCH_CONFIG.star_density;
    valDensity.textContent = `${density.toFixed(2).replace(/0$/, '')}×`;
    const rarity = Number(rPlanetRarity.value) || DEFAULT_MATCH_CONFIG.planet_rarity;
    const rarityTag =
      rarity < 0.85
        ? t('kernel.rarity_abundant')
        : rarity > 1.25
          ? t('kernel.rarity_scarce')
          : t('kernel.rarity_normal');
    valRarity.textContent = `${rarity.toFixed(1)}× (${rarityTag})`;
    const yps = Number(rYps.value) || DEFAULT_MATCH_CONFIG.years_per_second;
    valYps.textContent = t('time.scale_badge', { rate: yps.toFixed(1) });
    const researchMult =
      Number(rResearchMult.value) || DEFAULT_MATCH_CONFIG.research_progress_multiplier;
    valResearchMult.textContent = `${researchMult.toFixed(1)}×`;
  }

  function readRoomConfigFromInputs(base: MatchConfig): MatchConfig {
    const cap = Math.max(2, Math.min(41, Math.round(Number(rCapacity.value) || base.ai_count + 1)));
    return sanitizeMatchConfig({
      seed: Number(rSeed.value) || base.seed,
      player_name: base.player_name,
      player_color: base.player_color,
      ai_count: cap - 1,
      map_half_size: Number(rMapHalfSize.value),
      star_density: Number(rStarDensity.value),
      planet_rarity: Number(rPlanetRarity.value),
      pulsar_count: Number(rPulsars.value),
      gate_count: Number(rGates.value),
      wall_close_speed: Number(rWallSpeed.value),
      years_per_second: Number(rYps.value),
      research_progress_multiplier: Number(rResearchMult.value),
    });
  }

  function syncRoomConfigInputs(cfg: MatchConfig, forceAll: boolean): void {
    const assign = (input: HTMLInputElement, value: string) => {
      if (!forceAll && document.activeElement === input) return;
      if (input.value !== value) input.value = value;
    };
    assign(rCapacity, String(cfg.ai_count + 1));
    assign(rSeed, String(cfg.seed));
    assign(rMapHalfSize, String(cfg.map_half_size));
    assign(rYps, String(cfg.years_per_second));
    assign(rStarDensity, String(cfg.star_density));
    assign(rPlanetRarity, String(cfg.planet_rarity));
    assign(rPulsars, String(cfg.pulsar_count));
    assign(rGates, String(cfg.gate_count));
    assign(rWallSpeed, String(cfg.wall_close_speed));
    assign(rResearchMult, String(cfg.research_progress_multiplier));
    updateRoomConfigReadouts();
  }

  function pushConfigUpdate(immediate: boolean): void {
    const room = current.room;
    if (!room || room.host !== room.self || room.started) return;
    clearTimeout(configDebounce);
    const send = () => {
      const latestRoom = current.room;
      if (!latestRoom || latestRoom.host !== latestRoom.self || latestRoom.started) return;
      actions.updateConfig(readRoomConfigFromInputs(latestRoom.config));
    };
    if (immediate) send();
    else configDebounce = setTimeout(send, 140);
  }

  connectForm.addEventListener('submit', (event) => {
    event.preventDefault();
    actions.connect(address.value.trim());
  });

  createForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const pName = playerName();
    if (!pName) return;
    const rName = roomNameInput.value.trim();
    roomNameInput.setCustomValidity(rName ? '' : t('lobby.enter_room_name'));
    if (!roomNameInput.reportValidity()) return;
    actions.create(rName, pName);
    roomNameInput.value = '';
  });

  player.addEventListener('input', () => player.setCustomValidity(''));
  roomNameInput.addEventListener('input', () => roomNameInput.setCustomValidity(''));

  const handleColor = (value: string) => {
    colorInput.value = value;
    roomColorInput.value = value;
    actions.onColorChange?.(value);
  };
  colorInput.addEventListener('input', () => handleColor(colorInput.value));
  roomColorInput.addEventListener('input', () => handleColor(roomColorInput.value));

  backBtn.addEventListener('click', () => (current.room ? actions.leave() : actions.back()));

  spectateLiveBtn.addEventListener('click', () => {
    if (current.room?.started) actions.spectateMatch();
  });

  rolePilotBtn.addEventListener('click', () => actions.setRole(false));
  roleSpectatorBtn.addEventListener('click', () => actions.setRole(true));

  roomPrimaryBtn.addEventListener('click', () => {
    const room = current.room;
    if (!room || room.started) return;
    if (room.host === room.self) actions.start();
    else {
      const self = room.members.find(({ id }) => id === room.self);
      if (self && !self.spectator) actions.ready(!self.ready);
    }
  });

  roomList.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-room-id]');
    if (!button) return;
    const pName = playerName();
    if (pName) actions.join(button.dataset['roomId']!, pName, button.dataset['role'] === 'spectator');
  });

  for (const input of cfgInputs) {
    input.addEventListener('input', () => {
      updateRoomConfigReadouts();
      pushConfigUpdate(false);
    });
    input.addEventListener('change', () => {
      updateRoomConfigReadouts();
      pushConfigUpdate(true);
    });
  }

  cfgRandomSeedBtn.addEventListener('click', () => {
    const room = current.room;
    if (!room || room.host !== room.self || room.started) return;
    rSeed.value = String(generateRandomSeed());
    pushConfigUpdate(true);
  });

  cfgResetBtn.addEventListener('click', () => {
    const room = current.room;
    if (!room || room.host !== room.self || room.started) return;
    const defaults: MatchConfig = {
      ...DEFAULT_MATCH_CONFIG,
      seed: generateRandomSeed(),
      player_name: room.config.player_name,
      player_color: room.config.player_color,
    };
    syncRoomConfigInputs(defaults, true);
    actions.updateConfig(defaults);
  });

  function setColor(color: string): void {
    colorInput.value = color;
    roomColorInput.value = color;
  }

  function render(state: LobbyState, openingMatch = false, matchError = ''): void {
    const previous = current;
    const locale = getLocale();
    const localeChanged = locale !== renderedLocale;
    renderedLocale = locale;
    current = state;

    const { room, rooms, pending } = state;
    const online = state.connection === 'online';
    const connecting = state.connection === 'connecting';

    if (localeChanged) {
      for (const label of element.querySelectorAll<HTMLElement>('[data-copy]')) {
        label.textContent = t(label.dataset['copy'] as MessageKey);
      }
    }

    element.classList.toggle('is-room', Boolean(room));
    heading.textContent = room?.name ?? t('kernel.mode_remote');
    subtitle.textContent = t(room ? 'lobby.subtitle_room' : 'lobby.subtitle_browser');
    backLabel.textContent = t(room ? 'lobby.leave' : 'kernel.cancel');
    backBtn.disabled = openingMatch;

    connPill.dataset['state'] = state.connection;
    connText.textContent = t(
      online ? 'lobby.connected' : connecting ? 'kernel.connecting' : 'lobby.offline',
    );

    browserView.hidden = Boolean(room);
    roomView.hidden = !room;

    address.disabled = pending;
    connectBtn.disabled = pending;
    player.disabled = pending;
    roomNameInput.disabled = !online || pending;
    createBtn.disabled = !online || pending;

    const errorMessage =
      state.error?.kind === 'server'
        ? state.error.message
        : state.error?.kind === 'invalid-url'
          ? t('lobby.invalid_url')
          : state.error?.kind === 'room-closed'
            ? t('lobby.room_closed')
            : state.error
              ? t('lobby.server_unavailable')
              : matchError;

    if (room) {
      const self = room.members.find(({ id }) => id === room.self);
      const isHost = room.host === room.self;
      const pilots = room.members.filter((m) => !m.spectator);
      const canStart =
        !room.started &&
        room.members.every((m) => m.id === room.host || m.spectator || m.ready);

      liveBanner.hidden = !room.started;
      spectateLiveBtn.disabled = openingMatch;

      rosterCount.textContent = t('lobby.pilot_count', {
        players: pilots.length,
        capacity: room.capacity,
      });

      selfBar.hidden = room.started || !self;
      if (self) {
        rolePilotBtn.classList.toggle('is-active', !self.spectator);
        roleSpectatorBtn.classList.toggle('is-active', self.spectator);
        rolePilotBtn.disabled = room.started || (self.spectator && pilots.length >= room.capacity);
        roleSpectatorBtn.disabled = room.started;
      }

      const canEditConfig = isHost && !room.started && !openingMatch;
      cfgHostActions.hidden = !canEditConfig;
      cfgReadonlyNote.hidden = canEditConfig;
      for (const input of cfgInputs) {
        input.disabled = !canEditConfig;
      }
      const roomChanged = lastSyncedRoomId !== room.id;
      lastSyncedRoomId = room.id;
      if (roomChanged || localeChanged || previous.room?.config !== room.config) {
        syncRoomConfigInputs(room.config, roomChanged || !canEditConfig);
      }

      roomPrimaryBtn.hidden = room.started || !self || self.spectator;
      roomPrimaryBtn.disabled = openingMatch || (isHost && !canStart);
      roomPrimaryBtn.textContent = t(
        isHost
          ? 'lobby.start'
          : self?.ready
            ? 'lobby.not_ready_action'
            : 'lobby.ready_action',
      );

      const statusKey: MessageKey | null = openingMatch
        ? 'lobby.opening_match'
        : room.started
          ? null
          : isHost && !canStart
            ? 'lobby.waiting_pilots'
            : self?.spectator
              ? 'lobby.waiting_spectator'
              : !isHost && self?.ready
                ? 'lobby.waiting_host'
                : null;
      setMessage(roomStatus, statusKey ? t(statusKey) : '');
      setMessage(roomError, errorMessage);
      setMessage(browserStatus, '');
      setMessage(browserError, '');

      if (localeChanged || previous.room !== room) {
        rosterList.replaceChildren();
        for (const member of room.members) {
          const row = document.createElement('li');
          row.className = 'lobby-entry';
          const nameEl = document.createElement('strong');
          nameEl.textContent = member.name;
          const detail = document.createElement('span');
          const tags: string[] = [];
          if (member.id === room.host) tags.push(t('lobby.host'));
          if (member.id === room.self) tags.push(t('lobby.you'));
          detail.textContent = tags.join(' · ');

          const badge = document.createElement('span');
          badge.className = 'lobby-badge';
          if (member.in_game) {
            badge.dataset['state'] = 'live';
            badge.textContent = t('lobby.in_game');
          } else if (member.spectator) {
            badge.dataset['ready'] = 'false';
            badge.textContent = t('lobby.spectator');
          } else {
            const ready = member.id === room.host || member.ready;
            badge.dataset['ready'] = String(ready);
            badge.textContent = t(ready ? 'lobby.ready' : 'lobby.not_ready');
          }
          row.append(nameEl, detail, badge);
          rosterList.append(row);
        }
      }
      if (element.isConnected && previous.room?.id !== room.id) {
        heading.focus({ preventScroll: true });
      }
      return;
    }

    lastSyncedRoomId = null;
    const statusKey: MessageKey | null = openingMatch
      ? 'lobby.opening_match'
      : connecting || pending
        ? 'kernel.connecting'
        : online && rooms.length === 0
          ? 'lobby.empty'
          : null;
    setMessage(browserStatus, statusKey ? t(statusKey) : '');
    setMessage(browserError, errorMessage);
    setMessage(roomStatus, '');
    setMessage(roomError, '');

    if (
      !localeChanged &&
      previous.room === null &&
      previous.connection === state.connection &&
      previous.rooms === rooms &&
      previous.pending === pending
    ) {
      return;
    }

    roomList.replaceChildren();
    if (!online) return;

    for (const summary of rooms) {
      const row = document.createElement('li');
      row.className = 'lobby-entry lobby-room-item';
      const nameEl = document.createElement('strong');
      nameEl.textContent = summary.name;
      const detail = document.createElement('span');
      detail.textContent = t('lobby.pilot_count', {
        players: summary.players,
        capacity: summary.capacity,
      });
      if (summary.started) detail.textContent += ` · ${t('status.running')}`;

      const buttons = document.createElement('div');
      buttons.className = 'lobby-entry-actions';

      const makeBtn = (spectator: boolean) => {
        const btn = document.createElement('button');
        btn.className = spectator ? 'btn-secondary' : 'btn-primary';
        btn.type = 'button';
        btn.dataset['roomId'] = summary.id;
        btn.dataset['role'] = spectator ? 'spectator' : 'pilot';
        btn.textContent = t(spectator ? 'lobby.spectate' : 'lobby.join');
        btn.setAttribute(
          'aria-label',
          t(spectator ? 'lobby.spectate_room' : 'lobby.join_room', { room: summary.name }),
        );
        btn.disabled = pending || (!spectator && summary.players >= summary.capacity);
        buttons.append(btn);
      };
      if (!summary.started) makeBtn(false);
      makeBtn(true);

      row.append(nameEl, detail, buttons);
      roomList.append(row);
    }
  }

  return {
    element,
    address,
    player,
    roomName: roomNameInput,
    setColor,
    render,
    heading,
  };
}
