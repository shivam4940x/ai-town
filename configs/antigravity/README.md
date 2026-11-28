# Antigravity (`agy`) Configs

`agy` is one of the minimum required tools (`hc`, `agy`, `opencode`) and serves as the onboarding entry point for AI Town.

- By default, no agent has an assigned role (`roles: {}` in `local.config.json`).
- Use `agy` to interactively configure agent roles, personalizations, and enabled optional agents (`kilo`, `pi`, `hermes`, `claude`), then run `node scripts/sync-configs.mjs` and `node scripts/doctor.mjs`.
- Global instructions remain at `~/.gemini/GEMINI.md` and point to `<AI_TOWN_ROOT>` for shared resources.
