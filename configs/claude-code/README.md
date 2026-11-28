# Claude Code (Optional Agent)

Claude Code (`claude`) is an optional agent. By default it has no assigned role until configured via `agy` in `local.config.json`.

## Activation
1. Install Claude Code CLI (`claude`).
2. Configure its role via `agy` (e.g., isolated `git worktree` refactors) and run `node scripts/sync-configs.mjs` once `~/.claude/settings.json` exists.
3. Launch inside a dedicated `git worktree` when running in parallel with another writer.
