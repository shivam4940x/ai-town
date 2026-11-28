# Hermes (Optional Agent)

Hermes (`hermes`) is an optional agent. By default it has no assigned role until configured via `agy` in `local.config.json` (for example, memory distillation, skill hygiene, and background triage with write access scoped to `<AI_TOWN_ROOT>/memory/`, `<AI_TOWN_ROOT>/temp/`, and `<AI_TOWN_ROOT>/skills/`).

## Activation
If Hermes is not yet installed on this machine (`~/.hermes` not found), `sync-configs.mjs` skips it gracefully. Once installed:
1. Configure its role via `agy` in `local.config.json`.
2. Run `node scripts/sync-configs.mjs` (or `node scripts/bootstrap.mjs`) from `<AI_TOWN_ROOT>` to sync `config.yaml` and `mcp.json` into `~/.hermes/`.
3. Point Hermes instructions to `<AI_TOWN_ROOT>/AGENTS.md`.
