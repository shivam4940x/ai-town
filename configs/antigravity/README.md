# Antigravity (`agy`) Configs

Antigravity (`agy`) is one of AI Town's supported harnesses (`agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude`).

- By default, no harness has an assigned role (`"roles": {}` in `.personal/local.config.json`).
- You can assign `agy` as `master` (or any role / array of roles like `["master", "ops"]`) in `.personal/local.config.json`, or choose another installed harness (such as `claude` or `opencode`) as `master` instead.
- Global instructions remain at `~/.gemini/GEMINI.md` and point to `<AI_TOWN_ROOT>` for shared resources. That entrypoint must lead `agy` to `AGENTS.md`, including guardrail 13 (plan-mode `temp/` exception: any agent may/must write inside `<AI_TOWN_ROOT>/temp/` even in plan mode) and guardrail 14 (caveman ultra default response style) — `agy` is not exempt in plan/read-only modes or from the ultra default.
- AI Town also syncs `~/.gemini/config/hooks.json` with a `PreToolUse`/`PostToolUse` hook that runs `scripts/cli/guard.ts`. The pre-tool hook blocks protected writes, destructive commands, and Memory Write-Gate violations; the post-tool hook redacts secret output.
