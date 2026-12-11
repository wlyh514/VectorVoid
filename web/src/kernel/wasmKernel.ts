import type { Command, MatchConfig, PlayerView, StaticCatalog } from '../protocol.ts';
import type { GameKernel } from './types.ts';

interface VvWasmExports {
  memory: WebAssembly.Memory;
  vv_alloc(len: number): number;
  vv_dealloc(ptr: number, len: number): void;
  vv_out_ptr(): number;
  vv_out_len(): number;
  vv_static_catalog(): number;
  vv_init(cfgPtr: number, cfgLen: number): number;
  vv_step(ticks: number): void;
  vv_apply_command(shipId: number, cmdPtr: number, cmdLen: number): number;
  vv_get_view(shipId: number): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function instantiateWasm(url: string): Promise<VvWasmExports> {
  const response = await fetch(url);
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
  private shipId = 0;
  private latestView: PlayerView | null = null;
  private listeners = new Set<(view: PlayerView) => void>();
  private readonly wasmUrl: string;

  constructor(wasmUrl = './vv_wasm.wasm') {
    this.wasmUrl = wasmUrl;
  }

  private withInputBytes<T>(json: string, fn: (ptr: number, len: number) => T): T {
    const ex = this.exports;
    if (!ex) throw new Error('WASM kernel not initialized');
    const bytes = encoder.encode(json);
    const ptr = ex.vv_alloc(bytes.length);
    try {
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
      return fn(ptr, bytes.length);
    } finally {
      ex.vv_dealloc(ptr, bytes.length);
    }
  }

  private readOutputJson<T>(len: number): T {
    const ex = this.exports;
    if (!ex || len === 0) throw new Error('Empty output from WASM kernel');
    const ptr = ex.vv_out_ptr();
    const slice = new Uint8Array(ex.memory.buffer, ptr, len);
    return JSON.parse(decoder.decode(slice)) as T;
  }

  async connect(config: MatchConfig): Promise<{ shipId: number; catalog: StaticCatalog }> {
    if (!this.exports) {
      this.exports = await instantiateWasm(this.wasmUrl);
    }
    const catLen = this.exports.vv_static_catalog();
    const catalog = this.readOutputJson<StaticCatalog>(catLen);
    this.resetMatch(config);
    return { shipId: this.shipId, catalog };
  }

  resetMatch(config: MatchConfig): void {
    const ok = this.withInputBytes(JSON.stringify(config), (ptr, len) =>
      this.exports!.vv_init(ptr, len),
    );
    if (!ok) throw new Error('Failed to initialize match in WASM kernel');
    this.shipId = 0;
    this.refreshView();
  }

  step(ticks: number): void {
    if (!this.exports || ticks <= 0) return;
    this.exports.vv_step(ticks);
    this.refreshView();
  }

  sendCommand(cmd: Command): void {
    if (!this.exports) return;
    this.withInputBytes(JSON.stringify(cmd), (ptr, len) =>
      this.exports!.vv_apply_command(this.shipId, ptr, len),
    );
    this.refreshView();
  }

  private refreshView(): void {
    if (!this.exports) return;
    const len = this.exports.vv_get_view(this.shipId);
    if (len <= 0) return;
    const view = this.readOutputJson<PlayerView>(len);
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
