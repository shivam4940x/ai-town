# Town Boot (turn 0)

Run these steps at the start of every session. Rules live in `town/RULES.md`.

1. **Role:** Read `roles.<harness>` in `.personal/local.config.json` (string or array). If `roles` is missing or `{}`, stop and run the configuration gate (RULES 1).
2. **Role card:** Read `town/roles/<role>.md` for each role you hold.
3. **Mistakes:** Read `town/MISTAKES.md`. Avoid each listed mistake.
4. **Rules:** Masters read `town/RULES.md` in full. Workers read it on demand.
5. **Memory:** Call `agent-memory` `recall` (`project:<name>`) before non-trivial work. Read `memory/town/LEARNINGS.md` when the task touches a known area. Masters and ops `store` decisions and fixes after (RULES 3, 28).
6. **Skills:** Load `skills/token-economy/SKILL.md`. Add 1–2 matching skills (max 3 total). Masters load `town-auto` for loops and `herdr-master` before `hc` delegation. Load `self-learning` before you store a lesson. The boot hook lists skill names; match on each skill's front-matter.
7. **Team:** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID` in PowerShell) or `hc ls --table`. You are part of a team: delegate multi-part work via `hc send <pane>` or `hc run --bg`; do not grind solo.
8. **Task:** Workers receive `TASK <id> work/<id>/task.md`. Drive it with `bun scripts/cli/task.ts claim|heartbeat|submit|verify|close|reject|block`. End with the callback (RULES 17).
