# Repository Guidelines

## UI Iteration & Storybook Maintenance

- Storybook (`web/.storybook/`, `web/src/stories/`) with Agentation (`web/src/dev/agentation.ts`) is the primary UI design workbench.
- Whenever UI components, layout, HUD overlays, or canvas visuals change in `web/src/`, update the corresponding stories in `web/src/stories/` and `web/src/stories/fixtures.ts` in the same change.
- Keep `agentation`, `react`, and `react-dom` strictly dev/Storybook-only (loaded via `import.meta.env.DEV` in `web/src/main.ts` and `.storybook/preview.ts`) so the static production bundle (`web/dist/`) remains zero-framework.
- Verify `cd web && pnpm check && pnpm build && pnpm build-storybook` before finishing UI changes.
