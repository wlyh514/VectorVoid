# Vector Void

Multiplayer PvPvE orbital extraction game built with a data-oriented **Rust** simulation kernel (`vv-core`), a static **WebAssembly** single-player target (`vv-wasm`), an authoritative **WebSocket** multiplayer server (`vv-server`), and a responsive, i18n-ready **TypeScript + Canvas 2D** web frontend (`web`).

## Architecture

- `crates/vv-core`: Deterministic 60Hz simulation engine (orbital physics & prograde drive penalty, enhanced multi-stop autopilot & route fuel predictor, extensible resource pool, 16-slot facilities with equip timers & active crew distribution, shared tech tree, Rare Pulse Stars, Warp Gates, 4 closing Walls of Death, Fog of War with planet memoization, Artillery/Drones/Mines combat, floating debris looting, and homogeneous personality-driven AI civilizations).
- `crates/vv-wasm`: `wasm32-unknown-unknown` `cdylib` exposing `vv-core` directly in the browser so single-player runs from any static host with zero backend.
- `crates/vv-server`: Optional Axum/Tokio authoritative WebSocket server speaking the same command/snapshot protocol for multiplayer matches.
- `web/`: Strict TypeScript + Vite frontend with pluggable `GameKernel` (`WasmKernel` / `RemoteWsKernel`), procedural Canvas 2D star chart, responsive desktop & mobile layout, and live i18n (`en`, `zh-CN`).

## Quick Start

### Single-player (Static Web / Local WASM)

```bash
cd web
pnpm install
pnpm build:wasm
pnpm dev
```

To build a static production bundle (`web/dist/`):

```bash
cd web
pnpm build
```

### Multiplayer Server (Optional)

```bash
cargo run -p vv-server
# Listens on ws://0.0.0.0:8787/ws — select "Local WASM" in the top bar to switch to Multiplayer.
```

## UI Workbench (Storybook + Agentation)

Storybook is configured with [Agentation](https://github.com/benjitaylor/agentation) mounted globally in both Storybook and Vite dev mode (excluded from production `web/dist/`):

```bash
cd web
pnpm storybook          # Starts Storybook on http://localhost:6006
pnpm build-storybook    # Builds static Storybook to web/storybook-static/
```

To connect Agentation to a local Agentation MCP server, pass `VITE_AGENTATION_ENDPOINT`:

```bash
cd web
VITE_AGENTATION_ENDPOINT=http://localhost:4747 pnpm storybook
```

## Tests

```bash
# Rust core simulation tests
cargo test --workspace

# TypeScript strict type-check & WASM ABI end-to-end test
cd web
pnpm check
pnpm test
```
