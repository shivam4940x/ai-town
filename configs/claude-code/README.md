# Claude Code (`claude`)

Claude Code (`claude`) is one of AI Town's supported harnesses. It has no default role until configured in `local.config.json` (`roles`) — you can assign it as `master` (Coordinator/Lead), `co-lead`, `builder`, or `scout`.

## Activation
1. Install Claude Code CLI (`claude`).
2. Assign its role in `local.config.json` (e.g. `node scripts/bootstrap.mjs --master claude`, or interactively via any installed harness) and run `node scripts/sync-configs.mjs` once `~/.claude/settings.json` exists.
3. If running in parallel with another writer on the same repo, launch inside a dedicated `git worktree`.
