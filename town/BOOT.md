# Town Boot (turn 0)

Rules: `town/RULES.md`.

1. **Role:** Read `AI_TOWN_ROLE` or `TASK <id> ... Role: <role>`. If none, ask role (`master|builder|scout|reviewer|ops|co-lead|skip`). Skip = no town bounds.
2. **Card:** Read `town/roles/<role>.md`, then `town/MISTAKES.md`.
3. **Rules:** Master reads `town/RULES.md`; workers on demand.
4. **Memory:** `agent-memory recall` (`project:<name>`) before non-trivial work. Master/ops store decisions/fixes (RULES 3,28).
5. **Skills:** Load `token-economy` + 1-2 matching (max 3). Master: `town-auto`, `herdr-master`; ops/master store: `self-learning`.
6. **Team:** Check `HC_TERMINAL_ID` / `hc ls --table`. Always pass role on delegation.
7. **Task:** Run `task.ts claim|heartbeat|submit|verify|close|reject|block`; end with callback (RULES 17).
