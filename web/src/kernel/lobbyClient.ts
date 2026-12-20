import type { MatchConfig } from '../protocol.ts';

export interface RoomSummary {
  readonly id: string;
  readonly name: string;
  readonly players: number;
  readonly capacity: number;
  readonly started: boolean;
}

export interface RoomMember {
  readonly id: string;
  readonly name: string;
  readonly ready: boolean;
  readonly spectator: boolean;
  readonly in_game: boolean;
}

export interface LobbyRoom {
  readonly id: string;
  readonly name: string;
  readonly self: string;
  readonly host: string;
  readonly capacity: number;
  readonly started: boolean;
  readonly config: MatchConfig;
  readonly members: readonly RoomMember[];
}

export interface LobbyState {
  readonly connection: 'offline' | 'connecting' | 'online';
  readonly rooms: readonly RoomSummary[];
  readonly room: LobbyRoom | null;
  readonly pending: boolean;
  readonly error:
    | { readonly kind: 'invalid-url' | 'disconnected' | 'room-closed' }
    | { readonly kind: 'server'; readonly message: string }
    | null;
}

type LobbyMessage =
  | { type: 'list' | 'start' | 'leave' | 'return_to_room' | 'spectate_match' }
  | { type: 'create'; name: string; player: string; config?: MatchConfig }
  | { type: 'join'; id: string; player: string; spectator: boolean }
  | { type: 'update_config'; config: MatchConfig }
  | { type: 'set_role'; spectator: boolean }
  | { type: 'ready'; ready: boolean };

type LobbyResponse =
  | { type: 'rooms'; rooms: RoomSummary[] }
  | (LobbyRoom & { type: 'room' })
  | { type: 'started'; ticket: string; spectator?: boolean }
  | { type: 'error'; message: string };

export interface RoomAdmission {
  readonly gameplayUrl: string;
  readonly config: MatchConfig;
  readonly spectator: boolean;
}

const OFFLINE: LobbyState = {
  connection: 'offline',
  rooms: [],
  room: null,
  pending: false,
  error: null,
};
const CONNECTION_TIMEOUT_MS = 6000;

interface WebSocketEndpoints {
  readonly lobby: URL;
  readonly gameplay: URL;
}

function websocketEndpoints(raw: string): WebSocketEndpoints {
  const lobby = new URL(raw);
  if (lobby.protocol !== 'ws:' && lobby.protocol !== 'wss:') throw new Error('Expected a WebSocket URL');
  const prefix = lobby.pathname.replace(/\/+$/, '').replace(/\/(?:ws|lobby)$/, '');
  lobby.pathname = `${prefix}/lobby`;
  lobby.searchParams.delete('ticket');
  const gameplay = new URL(lobby);
  gameplay.pathname = `${prefix}/ws`;
  return { lobby, gameplay };
}

export class LobbyClient {
  private socket: WebSocket | null = null;
  private endpoints: WebSocketEndpoints | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private current = OFFLINE;
  private playerColor = '#74e2f2';

  constructor(
    private readonly onChange: (state: LobbyState) => void,
    private readonly onStart: (admission: RoomAdmission) => void,
  ) {}

  get state(): LobbyState {
    return this.current;
  }

  setPlayerColor(color: string): void {
    this.playerColor = color;
  }

  private update(patch: Partial<LobbyState>): void {
    this.current = { ...this.current, ...patch };
    this.onChange(this.current);
  }

  connect(address: string): void {
    this.disconnect();
    let endpoints: WebSocketEndpoints;
    let socket: WebSocket;
    try {
      endpoints = websocketEndpoints(address);
      socket = new WebSocket(endpoints.lobby);
    } catch {
      this.update({ error: { kind: 'invalid-url' } });
      return;
    }
    this.socket = socket;
    this.endpoints = endpoints;
    this.update({ connection: 'connecting' });
    const fail = () => {
      if (this.socket !== socket) return;
      this.disconnect();
      this.update({ error: { kind: 'disconnected' } });
    };
    this.timer = setTimeout(fail, CONNECTION_TIMEOUT_MS);
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.send({ type: 'list' });
    });
    socket.addEventListener('message', (event) => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      let response: LobbyResponse;
      try {
        response = JSON.parse(event.data) as LobbyResponse;
      } catch {
        return;
      }
      if (!response) return;
      switch (response.type) {
        case 'rooms': {
          clearTimeout(this.timer);
          const room = this.current.room;
          if (room && !response.rooms.some(({ id }) => id === room.id)) {
            this.update({ room: null, rooms: response.rooms, error: { kind: 'room-closed' } });
          } else {
            this.update({ connection: 'online', rooms: response.rooms });
          }
          break;
        }
        case 'room':
          this.update({ room: response, pending: false, error: null });
          break;
        case 'started': {
          const room = this.current.room;
          const member = room?.members.find(({ id }) => id === room.self);
          if (!room || !member || !this.endpoints) return;
          const url = new URL(this.endpoints.gameplay);
          url.searchParams.set('ticket', response.ticket);
          const config: MatchConfig = {
            ...room.config,
            player_name: member.name,
            player_color: this.playerColor,
          };
          // Keep the /lobby socket open so the room overlives the match and players can return seamlessly!
          this.onStart({
            config,
            gameplayUrl: url.href,
            spectator: response.spectator ?? member.spectator,
          });
          break;
        }
        case 'error':
          this.update({ pending: false, error: { kind: 'server', message: response.message } });
          break;
      }
    });
    socket.addEventListener('error', fail);
    socket.addEventListener('close', fail);
  }

  disconnect(): void {
    const socket = this.socket;
    this.socket = null;
    this.endpoints = null;
    clearTimeout(this.timer);
    socket?.close();
    if (this.current !== OFFLINE) {
      this.current = OFFLINE;
      this.onChange(OFFLINE);
    }
  }

  create(name: string, player: string, config?: MatchConfig): void {
    const msg: LobbyMessage = config
      ? { type: 'create', name, player, config }
      : { type: 'create', name, player };
    if (this.current.pending || !this.send(msg)) return;
    this.update({ pending: true, error: null });
  }

  join(id: string, player: string, spectator: boolean): void {
    if (this.current.pending || !this.send({ type: 'join', id, player, spectator })) return;
    this.update({ pending: true, error: null });
  }

  updateConfig(config: MatchConfig): void {
    if (!this.current.room) return;
    this.send({ type: 'update_config', config });
  }

  setRole(spectator: boolean): void {
    if (!this.current.room) return;
    this.send({ type: 'set_role', spectator });
  }

  returnToRoom(): void {
    if (!this.current.room) return;
    this.send({ type: 'return_to_room' });
  }

  spectateMatch(): void {
    if (!this.current.room) return;
    this.send({ type: 'spectate_match' });
  }

  leave(): void {
    if (!this.current.room) return;
    this.send({ type: 'leave' });
    this.update({ room: null, error: null });
  }

  ready(ready: boolean): void {
    this.send({ type: 'ready', ready });
  }

  start(): void {
    this.send({ type: 'start' });
  }

  private send(message: LobbyMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }
}
