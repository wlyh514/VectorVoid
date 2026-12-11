import type { Command, MatchConfig, PlayerView, StaticCatalog } from '../protocol.ts';

export type KernelMode = 'wasm' | 'remote';

export type KernelStatus =
  | { readonly state: 'disconnected' }
  | { readonly state: 'connecting' }
  | { readonly state: 'ready'; readonly mode: KernelMode; readonly shipId: number }
  | { readonly state: 'error'; readonly message: string };

export interface GameKernel {
  readonly mode: KernelMode;
  connect(config: MatchConfig): Promise<{ shipId: number; catalog: StaticCatalog }>;
  /** Advances local simulation by N 60Hz ticks (no-op for authoritative remote server). */
  step(ticks: number): void;
  sendCommand(cmd: Command): void;
  resetMatch(config: MatchConfig): void;
  getLatestView(): PlayerView | null;
  onSnapshot(listener: (view: PlayerView) => void): () => void;
  disconnect(): void;
}
