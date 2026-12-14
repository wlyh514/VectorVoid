import { create, fromBinary, toBinary, type MessageInitShape } from '@bufbuild/protobuf';
import type { Command, MatchConfig, PlayerView, StaticCatalog } from '../protocol.ts';
import { RenderInterpolator } from '../render/interpolation.ts';
import { REMOTE_HOST_SHIP_ID, type GameKernel } from './types.ts';
import { applyViewPatch, fromCatalog, fromPlayerView, toCommand, toMatchConfig } from './remoteProtocol.ts';
import { ClientFrameSchema, ServerFrameSchema, type Delta, type Snapshot } from './wire_pb.ts';

const CONNECTION_TIMEOUT_MS = 6000;

interface Baseline {
  readonly epoch: number;
  readonly seq: number;
  readonly view: PlayerView;
}

interface Connection {
  readonly socket: WebSocket;
  readonly fail: (error: Error) => void;
  readonly dispose: () => void;
  readonly onDisconnect: (() => void) | undefined;
  shipId: number | null;
  lastPublicationAt: number;
  baseline: Baseline | null;
  resyncPending: boolean;
}

function isNewer(serial: number, previous: number): boolean {
  // Epochs and sequences are wrapping uint32 serials.
  const distance = (serial - previous) >>> 0;
  return distance > 0 && distance < 0x80000000;
}

function send(socket: WebSocket, frame: MessageInitShape<typeof ClientFrameSchema>): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(toBinary(ClientFrameSchema, create(ClientFrameSchema, frame)));
  }
}

export class RemoteWsKernel implements GameKernel {
  readonly mode = 'remote' as const;
  private readonly url: string;
  private connection: Connection | null = null;
  private readonly interpolation = new RenderInterpolator();
  private readonly listeners = new Set<(view: PlayerView) => void>();

  constructor(url: string) {
    this.url = url;
  }

  connect(config: MatchConfig, onDisconnect?: () => void): Promise<{ shipId: number; catalog: StaticCatalog }> {
    this.disconnect();
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url, 'vv.protobuf.v2');
      socket.binaryType = 'arraybuffer';
      const page = typeof document === 'undefined' ? null : document;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const checkTimeout = () => {
        if (page?.hidden) return;
        const remaining = CONNECTION_TIMEOUT_MS - (performance.now() - connection.lastPublicationAt);
        if (remaining > 0) timer = setTimeout(checkTimeout, remaining);
        else this.close(connection, new Error(connection.shipId === null
          ? 'Connection timed out' : 'Server state stream timed out'));
      };
      const onVisibilityChange = () => {
        clearTimeout(timer);
        if (page?.hidden) return;
        // Background timer throttling is not evidence of a stalled connection.
        connection.lastPublicationAt = performance.now();
        timer = setTimeout(checkTimeout, CONNECTION_TIMEOUT_MS);
      };
      const connection: Connection = {
        socket,
        onDisconnect,
        shipId: null,
        baseline: null,
        resyncPending: false,
        lastPublicationAt: performance.now(),
        fail: reject,
        dispose: () => {
          clearTimeout(timer);
          page?.removeEventListener('visibilitychange', onVisibilityChange);
        },
      };
      this.connection = connection;
      page?.addEventListener('visibilitychange', onVisibilityChange);
      onVisibilityChange();

      socket.addEventListener('open', () => {
        if (this.connection !== connection) return;
        send(socket, { body: { case: 'join', value: { name: config.player_name, color: config.player_color } } });
      });
      socket.addEventListener('message', (event) => {
        if (this.connection !== connection || !(event.data instanceof ArrayBuffer)) return;
        let body;
        try {
          body = fromBinary(ServerFrameSchema, new Uint8Array(event.data)).body;
        } catch {
          return;
        }
        if (connection.shipId === null) {
          if (body.case === 'error') {
            this.close(connection, new Error(body.value));
          } else if (body.case === 'welcome') {
            try {
              if (!body.value.catalog) throw new Error('Server welcome did not include a catalog');
              const catalog = fromCatalog(body.value.catalog);
              connection.lastPublicationAt = performance.now();
              connection.shipId = body.value.shipId;
              resolve({ shipId: body.value.shipId, catalog });
            } catch (error) {
              this.close(connection, error instanceof Error ? error : new Error(String(error)));
            }
          }
        } else if (body.case === 'snapshot') {
          this.receiveSnapshot(connection, body.value);
        } else if (body.case === 'delta') {
          this.receiveDelta(connection, body.value);
        }
      });
      socket.addEventListener('error', () => this.close(connection, new Error(`Unable to reach ${this.url}`)));
      socket.addEventListener('close', () => this.close(connection, new Error('Server closed connection')));
    });
  }

  private close(connection: Connection, error: Error, intentional = false): void {
    if (this.connection !== connection) return;
    this.connection = null;
    connection.dispose();
    this.interpolation.reset();
    if (connection.shipId === null) connection.fail(error);
    connection.socket.close();
    if (connection.shipId !== null && !intentional) connection.onDisconnect?.();
  }

  private resync(connection: Connection): void {
    if (connection.resyncPending) return;
    connection.resyncPending = true;
    this.interpolation.reset();
    send(connection.socket, { body: { case: 'resync', value: true } });
  }

  private receiveSnapshot(connection: Connection, { epoch, seq, view }: Snapshot): void {
    const previous = connection.baseline;
    if (previous) {
      if (epoch === previous.epoch) {
        if (seq === previous.seq && !connection.resyncPending) return;
        if (seq !== previous.seq && !isNewer(seq, previous.seq)) return;
      } else if (!isNewer(epoch, previous.epoch)) return;
    }
    let mapped: PlayerView;
    try {
      if (!view) throw new Error('Snapshot did not include a view');
      mapped = fromPlayerView(view);
    } catch {
      this.resync(connection);
      return;
    }
    if (connection.resyncPending || (previous &&
        (epoch !== previous.epoch || seq !== ((previous.seq + 1) >>> 0)))) {
      this.interpolation.reset();
    }
    connection.resyncPending = false;
    this.publish(connection, { epoch, seq, view: mapped });
  }

  private receiveDelta(connection: Connection, { epoch, baseSeq, seq, patch }: Delta): void {
    if (connection.resyncPending) return;
    const previous = connection.baseline;
    if (previous && (epoch === previous.epoch
      ? !isNewer(seq, previous.seq)
      : !isNewer(epoch, previous.epoch))) return;
    if (!previous || previous.epoch !== epoch || previous.seq !== baseSeq || seq !== ((baseSeq + 1) >>> 0) || !patch) {
      this.resync(connection);
      return;
    }
    let view: PlayerView;
    try {
      view = applyViewPatch(previous.view, patch);
    } catch {
      this.resync(connection);
      return;
    }
    this.publish(connection, { epoch, seq, view });
  }

  private publish(connection: Connection, baseline: Baseline): void {
    connection.baseline = baseline;
    connection.lastPublicationAt = performance.now();
    this.interpolation.push(baseline.view, connection.lastPublicationAt);
    for (const listener of this.listeners) {
      if (this.connection !== connection) break;
      listener(baseline.view);
    }
  }

  step(_ticks: number): void {
    // The authoritative server advances simulation ticks.
  }

  sendCommand(cmd: Command): void {
    const connection = this.connection;
    const hostOnly = cmd.type === 'set_paused' || cmd.type === 'set_game_speed';
    if (connection && connection.shipId !== null && (!hostOnly || connection.shipId === REMOTE_HOST_SHIP_ID)) {
      send(connection.socket, { body: { case: 'command', value: toCommand(cmd) } });
    }
  }

  resetMatch(config: MatchConfig): void {
    const connection = this.connection;
    if (connection?.shipId === REMOTE_HOST_SHIP_ID) {
      send(connection.socket, { body: { case: 'resetMatch', value: toMatchConfig(config) } });
    }
  }

  getLatestView(): PlayerView | null {
    return this.connection?.baseline?.view ?? null;
  }

  sampleChartView(now: number): PlayerView | null {
    return this.interpolation.sample(now);
  }

  onSnapshot(listener: (view: PlayerView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  disconnect(): void {
    if (this.connection) this.close(this.connection, new Error('Disconnected'), true);
    this.listeners.clear();
  }
}
