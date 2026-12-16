import type { Command, MatchConfig, PlayerView, StaticCatalog, ViewHistory } from '../protocol.ts';

export type KernelMode = 'wasm' | 'remote';
/** A civilization's normal sensor view, or the unobscured chart. */
export type InspectTarget = number | 'map';

export interface GameKernel {
  readonly mode: KernelMode;
  readonly inspectTarget: InspectTarget | null;
  inspect(target: InspectTarget, mapFocus?: number): void;
  getHistory(): ViewHistory | null;
  getRecording(): Uint8Array<ArrayBuffer> | null;
  connect(config: MatchConfig): Promise<{ shipId: number; catalog: StaticCatalog }>;
  /** Advances local simulation by N 60Hz ticks (no-op for authoritative remote server). */
  step(ticks: number): void;
  sendCommand(cmd: Command): void;
  resetMatch(config: MatchConfig): void;
  getLatestView(): PlayerView | null;
  onSnapshot(listener: (view: PlayerView) => void): () => void;
  disconnect(): void;
}
