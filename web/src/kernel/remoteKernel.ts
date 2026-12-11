import type { Command, MatchConfig, PlayerView, StaticCatalog } from '../protocol.ts';
import type { GameKernel } from './types.ts';

type ServerWireMessage =
  | { readonly op: 'welcome'; readonly ship_id: number; readonly catalog: StaticCatalog }
  | { readonly op: 'snapshot'; readonly view: PlayerView }
  | { readonly op: 'error'; readonly message: string };

export class RemoteWsKernel implements GameKernel {
  readonly mode = 'remote' as const;
  private readonly url: string;
  private ws: WebSocket | null = null;
  private latestView: PlayerView | null = null;
  private listeners = new Set<(view: PlayerView) => void>();

  constructor(url: string) {
    this.url = url;
  }

  connect(config: MatchConfig): Promise<{ shipId: number; catalog: StaticCatalog }> {
    return new Promise((resolve, reject) => {
      this.disconnect();
      let settled = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error('Connection timed out'));
        }
      }, 6000);

      ws.addEventListener('open', () => {
        ws.send(
          JSON.stringify({
            op: 'join',
            name: config.player_name,
            color: config.player_color,
          }),
        );
      });

      ws.addEventListener('message', (ev) => {
        if (typeof ev.data !== 'string') return;
        let msg: ServerWireMessage;
        try {
          msg = JSON.parse(ev.data) as ServerWireMessage;
        } catch {
          return;
        }
        if (msg.op === 'welcome' && !settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve({ shipId: msg.ship_id, catalog: msg.catalog });
        } else if (msg.op === 'snapshot') {
          this.latestView = msg.view;
          for (const fn of this.listeners) fn(msg.view);
        } else if (msg.op === 'error' && !settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error(msg.message));
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error(`Unable to reach ${this.url}`));
        }
      });

      ws.addEventListener('close', () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error('Server closed connection'));
        }
      });
    });
  }

  step(_ticks: number): void {
    // Authoritative server advances simulation ticks remotely.
  }

  sendCommand(cmd: Command): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ op: 'command', command: cmd }));
    }
  }

  resetMatch(config: MatchConfig): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ op: 'reset_match', config }));
    }
  }

  getLatestView(): PlayerView | null {
    return this.latestView;
  }

  onSnapshot(listener: (view: PlayerView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.listeners.clear();
  }
}
