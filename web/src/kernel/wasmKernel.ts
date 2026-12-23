import type { Command, MatchConfig, PlayerView, StaticCatalog, ViewHistory } from '../protocol.ts';
import type { GameKernel, InspectTarget } from './types.ts';

interface VvWasmExports {
  memory: WebAssembly.Memory;
  vv_alloc(len: number): number;
  vv_dealloc(ptr: number, len: number): void;
  vv_out_ptr(): number;
  vv_out_len(): number;
  vv_static_catalog(): number;
  vv_init(cfgPtr: number, cfgLen: number, spectator: number): number;
  vv_step(ticks: number): void;
  vv_apply_command(cmdPtr: number, cmdLen: number): number;
  vv_get_view(): number;
  vv_inspect(target: number): number;
  vv_inspect_map(focus: number): number;
  vv_get_history(): number;
  vv_get_recording(): number;
  vv_load_replay(ptr: number, len: number): number;
  vv_replay_end_tick(): bigint;
  vv_seek(tick: bigint): void;
  vv_seek_toward(tick: bigint, budget: number): void;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const LOCAL_SHIP_ID = 0;

function withInputBytes<T>(
  ex: VvWasmExports,
  bytes: Uint8Array,
  fn: (ptr: number, len: number) => T,
): T {
  const ptr = ex.vv_alloc(bytes.length);
  if (ptr === 0 && bytes.length !== 0) throw new Error('Failed to allocate WASM input');
  try {
    new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
    return fn(ptr, bytes.length);
  } finally {
    ex.vv_dealloc(ptr, bytes.length);
  }
}

async function instantiateWasm(url: string): Promise<VvWasmExports> {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(`Failed to fetch WASM kernel (${response.status})`);
  }
  let instance: WebAssembly.Instance;
  if ('instantiateStreaming' in WebAssembly && response.headers.get('content-type')?.includes('wasm')) {
    const result = await WebAssembly.instantiateStreaming(response, {});
    instance = result.instance;
  } else {
    const bytes = await response.arrayBuffer();
    const result = await WebAssembly.instantiate(bytes, {});
    instance = result.instance;
  }
  return instance.exports as unknown as VvWasmExports;
}

export class WasmKernel implements GameKernel {
  readonly mode = 'wasm' as const;
  private exports: VvWasmExports | null = null;
  private latestView: PlayerView | null = null;
  private target: InspectTarget | null = null;
  private replay = false;
  private recording: Uint8Array<ArrayBuffer> | null = null;
  private listeners = new Set<(view: PlayerView) => void>();

  constructor(
    private readonly wasmUrl = './vv_wasm.wasm',
    private readonly spectator = false,
  ) {}

  get inspectTarget(): InspectTarget | null {
    return this.target;
  }

  get replayEndTick(): number | null {
    return this.replay && this.exports ? Number(this.exports.vv_replay_end_tick()) : null;
  }

  private readOutputJson<T>(len: number): T {
    const ex = this.exports;
    if (!ex || len === 0) throw new Error('Empty output from WASM kernel');
    const ptr = ex.vv_out_ptr();
    const slice = new Uint8Array(ex.memory.buffer, ptr, len);
    return JSON.parse(decoder.decode(slice)) as T;
  }

  private async loadCatalog(): Promise<StaticCatalog> {
    this.exports ??= await instantiateWasm(this.wasmUrl);
    return this.readOutputJson<StaticCatalog>(this.exports.vv_static_catalog());
  }

  async connect(config: MatchConfig): Promise<{ shipId: number; catalog: StaticCatalog }> {
    const catalog = await this.loadCatalog();
    this.resetMatch(config);
    return { shipId: LOCAL_SHIP_ID, catalog };
  }

  async connectReplay(bytes: Uint8Array): Promise<{ shipId: number; catalog: StaticCatalog }> {
    const catalog = await this.loadCatalog();
    const ex = this.exports!;
    const ok = withInputBytes(ex, bytes, (ptr, len) => ex.vv_load_replay(ptr, len));
    if (!ok) throw new Error('Invalid or unsupported recording');
    this.recording = null;
    this.replay = true;
    this.publishView(ex.vv_get_view(), 'map');
    return { shipId: LOCAL_SHIP_ID, catalog };
  }

  resetMatch(config: MatchConfig): void {
    const ex = this.exports;
    if (!ex) throw new Error('WASM kernel not initialized');
    const ok = withInputBytes(ex, encoder.encode(JSON.stringify(config)), (ptr, len) =>
      ex.vv_init(ptr, len, Number(this.spectator)),
    );
    if (!ok) throw new Error('Failed to initialize match in WASM kernel');
    this.recording = null;
    this.replay = false;
    this.publishView(ex.vv_get_view(), this.spectator ? 'map' : null);
  }

  step(ticks: number): void {
    const ex = this.exports;
    if (!ex || ticks <= 0) return;
    ex.vv_step(ticks);
    this.publishView(ex.vv_get_view());
  }

  sendCommand(cmd: Command): void {
    const ex = this.exports;
    if (!ex || this.replay) return;
    const ok = withInputBytes(ex, encoder.encode(JSON.stringify(cmd)), (ptr, len) =>
      ex.vv_apply_command(ptr, len),
    );
    if (ok) this.publishView(ex.vv_get_view());
  }

  inspect(target: InspectTarget, mapFocus?: number): void {
    const ex = this.exports;
    if (!ex) return;
    if (target === 'map') {
      const focus = mapFocus ?? 0;
      if (!Number.isInteger(focus) || focus < 0 || focus > 0xffff) return;
      const len = mapFocus === undefined ? ex.vv_inspect(-1) : ex.vv_inspect_map(focus);
      this.publishView(len, 'map');
      return;
    }
    if (!Number.isInteger(target) || target < 0 || target > 0xffff) {
      return;
    }
    this.publishView(ex.vv_inspect(target), target);
  }

  getHistory(): ViewHistory | null {
    const ex = this.exports;
    if (!ex) return null;
    const len = ex.vv_get_history();
    if (len <= 0) return null;
    return this.readOutputJson<ViewHistory>(len);
  }

  private replayTick(tick: number): bigint | null {
    const end = this.replayEndTick;
    if (end === null || !Number.isFinite(tick)) return null;
    return BigInt(Math.min(end, Math.max(0, Math.trunc(tick))));
  }

  seek(tick: number): void {
    const target = this.replayTick(tick);
    const ex = this.exports;
    if (!ex || target === null) return;
    ex.vv_seek(target);
    this.publishView(ex.vv_get_view());
  }

  seekToward(tick: number, budget: number): void {
    const target = this.replayTick(tick);
    const ex = this.exports;
    if (!ex || target === null || !(budget >= 1)) return;
    ex.vv_seek_toward(target, Math.min(budget, 0xffff_ffff));
    this.publishView(ex.vv_get_view());
  }

  getRecording(): Uint8Array<ArrayBuffer> | null {
    const ex = this.exports;
    if (!ex || this.replay) return null;
    if (this.recording !== null) return this.recording;
    const len = ex.vv_get_recording();
    if (len === 0) return null;
    this.recording = new Uint8Array(ex.memory.buffer, ex.vv_out_ptr(), len).slice();
    return this.recording;
  }

  private publishView(len: number, target = this.target): void {
    if (len <= 0) return;
    const view = this.readOutputJson<PlayerView>(len);
    this.target = target;
    this.latestView = view;
    for (const fn of this.listeners) fn(view);
  }

  getLatestView(): PlayerView | null {
    return this.latestView;
  }

  onSnapshot(listener: (view: PlayerView) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  disconnect(): void {
    this.listeners.clear();
  }
}
