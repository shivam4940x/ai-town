# Town Boot (turn 0)

Run at session start. Rules live in `town/RULES.md`.

1. **Role:** Check `AI_TOWN_ROLE` or an incoming `TASK <id> ... Role: <role>`. If none is set, start with **no role** and ask the user how to act (`master`, `builder`, `scout`, `reviewer`, `ops`, `co-lead`, or `skip` for normal unbound mode). If skipped, work normally without town bounds.
2. **Role card:** Once a role is active, read `town/roles/<role>.md`, then `town/MISTAKES.md`.
3. **Rules:** Masters read `town/RULES.md` in full. Workers read it on demand.
4. **Memory:** Call `agent-memory` `recall` (`project:<name>`) before non-trivial work. Read `memory/town/LEARNINGS.md` when touching a known area. Masters and ops `store` decisions and fixes after (RULES 3, 28).
5. **Skills:** Load `skills/token-economy/SKILL.md` + 1–2 matching skills (max 3 total). Masters load `town-auto` and `herdr-master` before `hc` delegation; `self-learning` before storing lessons.
6. **Team & Role Handoff:** Check `HC_TERMINAL_ID` (`$env:HC_TERMINAL_ID`) or `hc ls --table`. When using another harness, **always give it a role** (Herdr template `scout|reviewer|builder|ops|graph-refresh` or `AI_TOWN_ROLE=<role>` + `town/roles/<role>.md`) so its role template loads.
7. **Task:** Workers receive `TASK <id> work/<id>/task.md`. Drive it with `bun scripts/cli/task.ts claim|heartbeat|submit|verify|close|reject|block`. End with the callback (RULES 17).
