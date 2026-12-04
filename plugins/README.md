# Shared Plugins

All shared plugins and extensions for Antigravity, Pi, OpenCode, and Kilo live in `<AI_TOWN_ROOT>/plugins/`.

## Included plugins

- `ai-town-guardrails.ts` — OpenCode guardrails plugin synced via `scripts/sync-configs.ts`.
- `egm/` — [Elephant-Goldfish Model](https://github.com/google/elephant-goldfish-model) plugin (Apache-2.0): 8 `egm-*` skills and 10 Goldfish reviewer/orchestrator personas (`plugins/egm/skills` is registered across OpenCode, Kilo, Pi, and Hermes configs).
- `understand-anything/` — [Understand-Anything](https://github.com/Egonex-AI/Understand-Anything) plugin (MIT): 9 `understand*` skills, `@understand-anything/core`, and `@understand-anything/dashboard` (run `bun plugins/understand-anything/bootstrap.ts` — or `bun scripts/bootstrap.ts` — to generate `skills/understand*` junctions and `packages/{core,dashboard}/dist/`).

