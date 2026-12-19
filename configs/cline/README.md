# Cline (`cline`) Configs

Cline is a supported harness. AI Town syncs:

- `~/.cline/rules/ai-town.md` — global Cline rules pointing at the town root.
- `~/.cline/hooks/PreToolUse` — executable hook that runs `scripts/cli/guard.ts pre-tool --format cline`.

The hook blocks `.env`/secret reads, read-only preference writes, Memory Write-Gate
violations, destructive git/delete commands, and the Single-Writer Rule. It fails
closed if `bun` or the guard is unavailable.

Run `bun scripts/cli/sync-configs.ts` to install/update both files, then
`bun scripts/cli/sync-configs.ts --check` to verify. `bun run doctor` reports
Cline tool-hook coverage only when the hook file is present and calls the guard.