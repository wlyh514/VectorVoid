# Vector Void — Agent Guidelines

## Context Pointers

- **Game design & mechanics** ([design.md](design.md)): consult when changing gameplay rules, resources, facilities, tech tree, map entities, combat, or AI personalities.
- **Run & build commands** ([README.md](README.md)): consult for dev server, multiplayer server, and Agentation MCP flags.

## Architecture & Invariants

- **Three-crate Rust workspace (`Cargo.toml`)**:
  - `crates/vv-core`: pure, deterministic, I/O-free 60Hz simulation compiling identically on native and `wasm32-unknown-unknown`. Use `math::Rng` (SplitMix64) for all randomness and `math::{sin, cos, atan2, hypot}` (backed by pure-Rust `libm`) for transcendentals so native and WASM simulations remain bit-identical.
  - `crates/vv-wasm`: raw `wasm32-unknown-unknown` C-ABI (`vv_alloc`, `vv_dealloc`, `vv_out_ptr`, `vv_out_len`, `vv_static_catalog`, `vv_init`, `vv_step`, `vv_apply_command`, `vv_get_view`, `vv_inspect`, `vv_inspect_map`, `vv_get_history`, `vv_get_recording`, `vv_load_replay`, `vv_replay_end_tick`, `vv_seek`, `vv_seek_toward`) with zero `wasm-pack`/`wasm-bindgen` toolchain dependency. Update `web/src/kernel/wasmKernel.ts` and `web/tests/wasm.test.mjs` together with any ABI change.
  - `crates/vv-server`: authoritative Axum WebSocket host sharing `vv-core`'s exact JSON protocol (`Command`, `PlayerView`, `StaticCatalog`) with `web/src/kernel/remoteKernel.ts`.
- **Zero-framework static frontend (`web/`)**: single-player must run from static `web/dist/` via `WasmKernel`. Keep `agentation`, `react`, and `react-dom` strictly dev/Storybook-only (`import.meta.env.DEV` in `web/src/main.ts` and `web/.storybook/preview.ts`).
- **Dual-kernel parity**: every gameplay action flows through `Command` -> `GameWorld::apply_command` -> `PlayerView` so `WasmKernel` and `RemoteWsKernel` behave identically.

## Rust (`crates/vv-core`)

- **Data-oriented design**: keep `GameWorld` structured as dense `ShipId`-indexed SoA tables (`metas`, `physics`, `hulls`, `economies`, `techs`, `navs`, `combats`, `intels`) and static registries in `catalog.rs` (`BLUEPRINTS`, `TECHS`, `ResourcePool`).
- **Low-allocation hot paths**: pass slices, indices, and reusable scratch buffers (`ai_cmd_buf`, `debris_pos_buf`) and derive `Copy` on value structs rather than calling `.clone()` in tick loops.
- **Unrepresentable invalid states**: model state machines and protocol messages as tagged enums (`FacilitySlot`, `RouteStop`, `GateStatus`, `MatchState`, `Command`, `GameEvent`). Keep `web/src/protocol.ts` and `web/src/stories/fixtures.ts` in lockstep with every `serde` schema change.
- **Strict Fog of War & homogeneous AI**: enforce visibility inside `GameWorld::build_player_view` and `ai::decide_ai_commands`. AI civilizations observe only their own sensor/pulsar intel and act solely by emitting the same `Command`s as human players.

## TypeScript & UI (`web/`)

- **Type safety & imports**: satisfy strict `tsconfig.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). Model UI state as discriminated unions, use explicit `.ts` extensions on local imports, and use `import type` for type-only imports.
- **i18n**: route every user-facing string through `web/src/i18n/index.ts` and add matching entries to every locale (`en`, `zh-CN`).
- **Spectator & read-only scopes**: `PanelUiState.readOnly` + `setPanelReadOnly(root, on)` (`web/src/ui/panels.ts`) disable gameplay controls (`GAMEPLAY_ACTIONS`) inside any rendered panel scope while tabs, filters, and camera actions stay navigable; `windowManager.renderOpenWindows` re-applies it after every render (patchHtml strips imperative `disabled`), and `bindPanelActions` ignores gameplay events inside `.is-readonly` as a backstop. The inspector HUD strip (`web/src/ui/inspectionControls.ts`, mounted at `#inspector-strip` in `web/index.html`) owns POV select + replay transport; `body.is-inspecting` swaps command hints/chrome for viewing hints/chrome.
- **Responsive layout**: preserve usability across desktop wide (`>= 1080px`), tablet, and mobile portrait (`<= 540px`).
- **Package security**: keep `web/pnpm-workspace.yaml` limited to `allowBuilds: { esbuild: true }`.

## UI Workbench (Storybook + Agentation)

- Storybook (`web/.storybook/`, `web/src/stories/`, bound to `0.0.0.0:6006`) with Agentation (`web/src/dev/agentation.ts`) is the primary UI review and annotation workbench.
- Whenever UI components, HUD overlays, layouts, or canvas visuals change in `web/src/`, update the matching stories in `web/src/stories/` and `web/src/stories/fixtures.ts` in the same change.

## Verification

Run the matching checks before finishing any change:

- **Rust or protocol changes**: `cargo test --workspace && cd web && pnpm build && pnpm test`
- **Frontend or UI changes**: `cd web && pnpm check && pnpm build && pnpm build-storybook`
- **Visual or layout changes**: inspect affected desktop and mobile viewports (Storybook or static `web/dist/`) with zero console errors.
