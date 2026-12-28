# Vector Void

Multiplayer PvPvE orbital extraction game built with a data-oriented **Rust** simulation kernel (`vv-core`), a static **WebAssembly** single-player target (`vv-wasm`), an authoritative **WebSocket** multiplayer server (`vv-server`), and a responsive, i18n-ready **TypeScript + Canvas 2D** web frontend (`web`).

## Architecture

- `crates/vv-core`: Deterministic 60Hz simulation engine (orbital physics & prograde drive penalty, enhanced multi-stop autopilot & route fuel predictor, extensible resource pool, 16-slot facilities with equip timers & active crew distribution, shared tech tree, Rare Pulse Stars, Warp Gates, 4 closing Walls of Death, Fog of War with planet memoization, Artillery/Drones/Torpedoes combat, floating debris looting, and homogeneous personality-driven AI civilizations).
- `crates/vv-wasm`: `wasm32-unknown-unknown` `cdylib` exposing `vv-core` directly in the browser so single-player runs from any static host with zero backend.
- `crates/vv-server`: Optional authoritative WebSocket server. The lobby uses JSON, live games use binary Protobuf frames, and local WASM retains its JSON ABI.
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

### GitHub Pages

Push the revision you want to deploy to `publish`. Pushes to `main` do not deploy. To run the workflow manually, select `publish` in Actions.

Keep the Pages source set to **GitHub Actions**. If the `github-pages` environment restricts deployment branches, allow `publish` there.

### Multiplayer Server (Optional)

```bash
cargo run -p vv-server
# Listens on ws://0.0.0.0:8787/ws
```

Choose **Multiplayer** and connect to the server to browse rooms. Create a room with your galaxy settings or join an open room. Each guest pilot marks themselves ready in the roster. The host can start once all guest pilots are ready. AI controls unoccupied ships. Spectators don’t take a pilot seat or block the start and can also join a match in progress.

Rooms run independently: pausing or resetting one match does not affect another. When deploying behind a reverse proxy, forward WebSocket upgrades for both `/lobby` (room management) and `/ws` (gameplay), preserving query parameters.

Choose **Single player** instead to configure and launch a local match. Open the game menu from the top bar or press Esc after closing any panels. The menu freezes local play and replays; multiplayer continues unless the host pauses it.

Deploy the web client and server together. Gameplay connections must negotiate the `vv.protobuf.v4` WebSocket subprotocol.
Each player gets a visibility-filtered snapshot, then 20 Hz patches against the last sent view. A match reset or a requested resync sends a full snapshot. Route previews refresh at 5 Hz during steady flight and on navigation changes.

The first connection creates the match and controls its clock and reset, even if it joins as an inspector. Host control passes to the oldest remaining connection when the host leaves. A spectator does not occupy a pilot slot. Rejoining does not guarantee the original role or ship: this is a trusted-network lobby, not an authenticated account system.

For playtests, run `cargo run --release -p vv-server`. `curl http://localhost:8787/metrics` reports current connections and cumulative timings, update counts, payload bytes and resync requests since startup. For two readings, divide the change in `state_payload_bytes_total` by elapsed seconds and multiply by `8 / 1_000_000` for aggregate outbound Mbps, excluding transport overhead. `simulation_overruns_total` counts steps that exceed the 60 Hz budget including time waiting for the world lock.

`crates/vv-server/wire.proto` defines the gameplay protocol. Cargo generates Rust bindings at build time. After changing the schema, run `pnpm --dir web generate:wire` and include the updated TypeScript bindings.

```bash
# Compare full JSON, JSON patches, binary snapshots and binary patches
cargo run --release -p vv-server --example replication_bench

# Against a fresh disposable server only: resets the match
node --experimental-transform-types web/tests/replication.integration.mjs ws://127.0.0.1:8787/ws
node --experimental-transform-types web/tests/recording.integration.mjs ws://127.0.0.1:8787/ws
node --experimental-transform-types web/tests/rooms.integration.mjs ws://127.0.0.1:8787/ws
```

### Inspecting and replaying a match

Select the inspector option in session setup to watch instead of piloting. After your ship is destroyed or extracts, you can also leave its result screen to inspect the remaining civilizations. Choose the full galaxy for a map without fog, or select a civilization to see its sensors, cargo, facilities and research in the normal read-only panels.

A recording is ready when **no living, unextracted civilization remains**. Replay it immediately, or save the `.vvrec` file and choose **Open recording** from the main menu. Playback starts paused at the beginning; use the timeline to seek and switch viewpoints at any point.

Recordings use version 2. Play older recordings with the game version that created them.

Multiplayer downloads the recording automatically with the final state. A disconnected viewer can rejoin during the 15-second grace period to retrieve it. The server then releases the match; watching or seeking through a downloaded recording needs no server connection. Save the file before closing the tab if you want to keep it.

## UI Workbench (Storybook + Agentation)

Storybook is configured with [Agentation](https://github.com/benjitaylor/agentation) mounted globally in both Storybook and Vite dev mode (excluded from production `web/dist/`):

```bash
cd web
pnpm storybook          # Starts Storybook on http://0.0.0.0:6006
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
