# Claude Code (`claude`)

Claude Code (`claude`) is one of AI Town's supported harnesses. It has no default role until configured in `.personal/local.config.json` (`roles`) — you can assign it as `master` (Coordinator/Lead), `co-lead`, `builder`, or `scout`.

## Activation
1. Install Claude Code CLI (`claude`).
2. Assign its role in `.personal/local.config.json` (e.g. `bun scripts/cli/bootstrap.ts --master claude`, or interactively via any installed harness) and run `bun scripts/cli/sync-configs.ts` once `~/.claude/settings.json` exists.
3. If running in parallel with another writer on the same repo, launch inside a dedicated `git worktree`.
