# Town Boot (turn 0)

Rules: `town/RULES.md`.

1. **Role:** Harnesses spawn roleless and unbound (no town guardrails). Gain a role at runtime by user chat phrase (`you are master`, `act as builder`, `/role <role>`) or `bun scripts/cli/role.ts set <role>`. Clear with `bun scripts/cli/role.ts clear` or `/role clear`. Explicit spawn `AI_TOWN_ROLE=<role>` still works.
2. **Card:** Once role assigned, read `town/roles/<role>.md`, then `town/MISTAKES.md`.
3. **Rules:** Master reads `town/RULES.md`; workers on demand. Roleless = no town bounds.
4. **Memory:** `agent-memory recall` (`project:<name>`) before non-trivial work. Master/ops store decisions/fixes (RULES 3,28).
5. **Skills:** Load `token-economy` + 1-2 matching (max 3). Master: `town-auto`, `herdr-master`; ops/master store: `self-learning`.
6. **Team:** Check `HC_TERMINAL_ID` / `hc ls --table`. Pass role on delegation only when the target should be bound.
7. **Task:** Run `task.ts claim|heartbeat|submit|verify|close|reject|block`; end with callback (RULES 17).
