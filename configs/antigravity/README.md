# Antigravity (`agy`) Configs

Antigravity (`agy`) is one of AI Town's supported harnesses (`agy`, `opencode`, `kilo`, `pi`, `hermes`, `claude`).

- By default, no harness has an assigned role (`"roles": {}` in `.personal/local.config.json`).
- You can assign `agy` as `master` (or any role / array of roles like `["master", "ops"]`) in `.personal/local.config.json`, or choose another installed harness (such as `claude` or `opencode`) as `master` instead.
- Global instructions remain at `~/.gemini/GEMINI.md` and point to `<AI_TOWN_ROOT>` for shared resources.
