# Town v2 Glossary

Core terms used across town v2 tasks, reports, and briefs.

- task.ts — the town task CLI (`scripts/cli/task.ts`)
- DoR — Definition of Ready gate checked by `task.ts ready`
- worktree — isolated git worktree created on `claim` for build tasks
- fact ledger — `work/<id>/facts.jsonl` append-only fact log (`fact add|ls|refute`)
- handoff — `DONE`/`ASSIST` callback sent to the master pane
- ASSIST — callback verb for blocked or help-needed tasks
- board — town work overview produced by `task.ts board`
- scope — declared file globs a builder may write to
