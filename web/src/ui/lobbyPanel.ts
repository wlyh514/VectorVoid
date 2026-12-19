import { getLocale, t, type Locale, type MessageKey } from '../i18n/index.ts';
import type { LobbyState } from '../kernel/lobbyClient.ts';
import { ti } from './icons.ts';

interface LobbyActions {
  readonly connect: (address: string) => void;
  readonly create: (player: string) => void;
  readonly join: (id: string, player: string, spectator: boolean) => void;
  readonly ready: (ready: boolean) => void;
  readonly start: () => void;
  readonly leave: () => void;
  readonly back: () => void;
}

export function createLobbyPanel(actions: LobbyActions) {
  const element = document.createElement('section');
  element.className = 'modal-card lobby-card';
  element.innerHTML = `
    <h2 id="lobby-heading" tabindex="-1"></h2>
    <div class="lobby-controls">
      <form class="lobby-field-row">
        <label class="field">
          <span data-copy="kernel.server_url"></span>
          <input name="address" type="text" spellcheck="false" required />
        </label>
        <button class="btn-secondary" type="submit" data-copy="kernel.join"></button>
      </form>
      <div class="lobby-field-row">
        <label class="field">
          <span data-copy="kernel.civ_name"></span>
          <input name="player" type="text" maxlength="24" required />
        </label>
        <button class="btn-primary" type="button" data-action="create">${ti('circle-plus', { size: 15 })}<span data-copy="lobby.create"></span></button>
      </div>
    </div>
    <div class="lobby-manifest" hidden>
      <h3></h3>
      <ul class="lobby-entries"></ul>
    </div>
    <p class="lobby-status" role="status" hidden></p>
    <p class="form-error" role="alert" hidden></p>
    <div class="modal-actions modal-actions-split">
      <button class="btn-secondary" type="button" data-action="back"></button>
      <button class="btn-primary" type="button" data-action="room" hidden></button>
    </div>`;

  const $ = <T extends HTMLElement>(selector: string): T => element.querySelector<T>(selector)!;
  const heading = $('h2');
  const controls = $('.lobby-controls');
  const address = $<HTMLInputElement>('[name="address"]');
  const player = $<HTMLInputElement>('[name="player"]');
  const connect = $<HTMLButtonElement>('[type="submit"]');
  const create = $<HTMLButtonElement>('[data-action="create"]');
  const manifest = $('.lobby-manifest');
  const manifestHeading = $('h3');
  const entries = $('.lobby-entries');
  const status = $('.lobby-status');
  const error = $('[role="alert"]');
  const back = $<HTMLButtonElement>('[data-action="back"]');
  const roomAction = $<HTMLButtonElement>('[data-action="room"]');
  let current: LobbyState;
  let renderedLocale: Locale | undefined;

  function setMessage(target: HTMLElement, message: string): void {
    if (target.textContent !== message) target.textContent = message;
    target.hidden = message.length === 0;
  }

  function playerName(): string {
    const name = player.value.trim();
    player.setCustomValidity(name ? '' : t('lobby.enter_name'));
    return player.reportValidity() ? name : '';
  }

  $('form').addEventListener('submit', (event) => {
    event.preventDefault();
    actions.connect(address.value.trim());
  });
  player.addEventListener('input', () => player.setCustomValidity(''));
  create.addEventListener('click', () => {
    const name = playerName();
    if (name) actions.create(name);
  });
  back.addEventListener('click', () => current.room ? actions.leave() : actions.back());
  roomAction.addEventListener('click', () => {
    const room = current.room;
    if (!room) return;
    if (room.host === room.self) actions.start();
    else {
      const self = room.members.find(({ id }) => id === room.self);
      if (self) actions.ready(!self.ready);
    }
  });
  entries.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-room-id]');
    if (!button) return;
    const name = playerName();
    if (name) actions.join(button.dataset['roomId']!, name, button.dataset['role'] === 'spectator');
  });

  function render(state: LobbyState, openingMatch = false, matchError = ''): void {
    const previous = current;
    const locale = getLocale();
    const localeChanged = locale !== renderedLocale;
    renderedLocale = locale;
    const active = document.activeElement;
    const activeEntry = active instanceof HTMLButtonElement && entries.contains(active) ? active : null;
    current = state;
    const { room, rooms, pending } = state;
    const online = state.connection === 'online';
    const connecting = state.connection === 'connecting';
    if (localeChanged) {
      for (const label of element.querySelectorAll<HTMLElement>('[data-copy]')) {
        label.textContent = t(label.dataset['copy'] as MessageKey);
      }
    }
    heading.textContent = room?.name ?? t('kernel.mode_remote');
    controls.hidden = Boolean(room) || openingMatch;
    address.disabled = pending;
    connect.disabled = pending;
    create.disabled = !online || pending;
    player.disabled = pending;
    const showRooms = online && !room && !openingMatch;
    manifest.hidden = !room && !showRooms;
    manifestHeading.textContent = room ? t('lobby.roster') : t('lobby.rooms');
    back.textContent = t(room ? 'lobby.leave' : 'kernel.cancel');
    back.disabled = openingMatch;
    const self = room?.members.find(({ id }) => id === room.self);
    const host = !!room && room.host === room.self;
    const canStart = room?.members.every((member) => member.id === room.host || member.spectator || member.ready);
    roomAction.hidden = !self || self.spectator;
    roomAction.disabled = host && !canStart;
    roomAction.textContent = t(host ? 'lobby.start' : self?.ready ? 'lobby.not_ready_action' : 'lobby.ready_action');

    const statusKey: MessageKey | null = openingMatch ? 'lobby.opening_match'
      : connecting || pending ? 'kernel.connecting'
      : host && !canStart ? 'lobby.waiting_pilots'
      : self?.spectator ? 'lobby.waiting_spectator'
      : room && !host && self?.ready ? 'lobby.waiting_host'
      : showRooms && !room && rooms.length === 0 ? 'lobby.empty'
      : null;
    setMessage(status, statusKey ? t(statusKey) : '');
    setMessage(error, state.error?.kind === 'server' ? state.error.message
      : state.error?.kind === 'invalid-url' ? t('lobby.invalid_url')
      : state.error?.kind === 'room-closed' ? t('lobby.room_closed')
      : state.error ? t('lobby.server_unavailable') : matchError);

    if (!localeChanged && previous?.room === room && (!showRooms
      || (previous?.connection === 'online' && previous.rooms === rooms && previous.pending === pending))) return;
    entries.replaceChildren();
    if (room) {
      for (const member of room.members) {
        const row = document.createElement('li');
        row.className = 'lobby-entry';
        const name = document.createElement('strong');
        name.textContent = member.name;
        const detail = document.createElement('span');
        if (member.id === room.host) detail.textContent = t('lobby.host');
        else if (member.id === room.self) detail.textContent = t('lobby.you');
        const badge = document.createElement('span');
        badge.className = 'lobby-badge';
        const ready = !member.spectator && (member.id === room.host || member.ready);
        badge.dataset['ready'] = String(ready);
        badge.textContent = t(member.spectator ? 'lobby.spectator' : ready ? 'lobby.ready' : 'lobby.not_ready');
        row.append(name, detail, badge);
        entries.append(row);
      }
    } else if (showRooms) {
      for (const summary of rooms) {
        const row = document.createElement('li');
        row.className = 'lobby-entry';
        const name = document.createElement('strong');
        name.textContent = summary.name;
        const detail = document.createElement('span');
        detail.textContent = t('lobby.pilot_count', { players: summary.players, capacity: summary.capacity });
        if (summary.started) detail.textContent += ` · ${t('status.running')}`;
        const buttons = document.createElement('div');
        buttons.className = 'lobby-entry-actions';
        const join = (spectator: boolean) => {
          const button = document.createElement('button');
          button.className = 'btn-secondary';
          button.type = 'button';
          button.dataset['roomId'] = summary.id;
          button.dataset['role'] = spectator ? 'spectator' : 'pilot';
          button.textContent = t(spectator ? 'lobby.spectate' : 'lobby.join');
          button.setAttribute('aria-label', t(spectator ? 'lobby.spectate_room' : 'lobby.join_room', { room: summary.name }));
          button.disabled = pending || (!spectator && summary.players >= summary.capacity);
          buttons.append(button);
          if (!button.disabled && activeEntry?.dataset['roomId'] === summary.id && activeEntry.dataset['role'] === button.dataset['role']) {
            return button;
          }
          return null;
        };
        const pilotFocus = summary.started ? null : join(false);
        const spectatorFocus = join(true);
        row.append(name, detail, buttons);
        entries.append(row);
        (pilotFocus ?? spectatorFocus)?.focus({ preventScroll: true });
      }
    }
    if (element.isConnected && (previous?.room?.id !== room?.id || (activeEntry && !entries.contains(document.activeElement)))) {
      heading.focus({ preventScroll: true });
    }
  }

  return { element, address, player, render, heading };
}
