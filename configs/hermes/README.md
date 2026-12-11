# Hermes (`hermes`)

Hermes (`hermes`) is one of AI Town's supported harnesses. It has no default role until configured in `.personal/local.config.json` (`roles`) — it can serve as `ops` (memory distillation, skill hygiene, background triage), `master`, or another assigned role.

## Activation
If Hermes is not yet installed on this machine (`~/.hermes` not found), `sync-configs.ts` skips it gracefully. Once installed:
1. Assign its role in `.personal/local.config.json` (e.g. via your Master harness or `bun scripts/cli/bootstrap.ts --master hermes`).
2. Run `node scripts/cli/sync-configs.ts` (or `bun scripts/cli/bootstrap.ts`) from `<AI_TOWN_ROOT>` to sync `config.yaml` and `mcp.json` into `~/.hermes/`.
3. Point Hermes instructions to `<AI_TOWN_ROOT>/AGENTS.md`.
