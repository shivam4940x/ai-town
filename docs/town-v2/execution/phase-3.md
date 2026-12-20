# Phase 3 — Cutover, instruction diet, role cards, hooks

Depends: Phase 1 pilot gate passed. This phase changes what every agent loads — run evals (WP-1.9 set) before and after each WP and attach both results. Design: `folder-structure.md`, `context-and-evals.md` §1–3, `roles-and-communication.md` §3–4, `ai-optimizations.md` A1, A2, B4, F3.

---

### WP-3.1 — Cutover: herdr templates + boot hook point to v2
- Role / harness: builder (opencode) | Size: M | Depends: WP-1.10 gate
- Precondition (master checks): `hc ls --table` shows **no pane `working` on a v1 brief**; announce freeze.
- Goal: workers receive `TASK <id> work/<id>/task.md` and use `task.ts` for claim/submit.
- Files: `configs/herdr-core/templates/{builder,scout,reviewer,ops,graph-refresh}.md`, `skills/town-dispatch/SKILL.md` (brief template → link to `town/templates/task.md`), `skills/herdr-master/SKILL.md` (dispatch steps), `configs/templates/boot-checklist.md`.
- Steps: replace brief/report path instructions with `task.ts` commands; keep a 1-line "v1 briefs in temp/tasks are legacy, read-only"; `bun run sync`.
- Acceptance: `bun run check` clean; evals ≥ baseline; one live task round-trips.
- Proof: `bun run check` · `bun run evals` · `bun test ./tests/`
- Rollback: `git revert <this commit>` + `bun run sync`.

### WP-3.2 — Legacy archive (7 days after WP-3.1)
- Role / harness: ops | Size: S | Depends: WP-3.1 + 7 days without writes to `temp/tasks/`
- Goal: move `temp/tasks/*`, `temp/reports/*`, `temp/plans/*` → `work/_archive/legacy/{tasks,reports,plans}/`; update readers.
- Files: moves; `scripts/cli/verify-task.ts`, `town-loop.ts`, `learning.ts` (`review` scan path :445) — add `work/` as source, keep `temp/` read-only fallback; `lint-brief.ts` drop v1 path only after this.
- Acceptance: `learning.ts review` finds proposals in `work/**/report.md`; tests updated.
- Proof: `bun test ./tests/`
- Note: `work/_archive/legacy/` content is **project-mixed** → keep it git-ignored (`.gitignore: work/_archive/legacy/`). Only new `project: town` items are committed.

### WP-3.3 — `town/BOOT.md`, `town/RULES.md`, single source of rules
- Role / harness: builder (claude) | Size: L | Depends: WP-3.1
- Goal: each rule exists once; everything else links.
- Read first: `AGENTS.md`, `rules-and-guidelines.md`, `configs/templates/boot-checklist.md`, `configs/claude-code/CLAUDE.md`, `configs/codex/CODEX.md`, `configs/kiro/KIRO.md`, `readTownBootLines` (`guardrails-core.ts:559`).
- Steps:
  1. Inventory every rule bullet across those files → `temp/town/migrations/rules-inventory.md` (rule, files where it appears).
  2. Write `town/BOOT.md` (≤ 30 lines: the boot steps) and `town/RULES.md` (≤ 60 lines: one line per guardrail + link to the skill holding detail). Move long detail into the owning skill.
  3. Shrink `AGENTS.md` and harness entry files to identity + links (target ≤ 60 lines AGENTS.md; harness entries ≤ 15 lines).
  4. `readTownBootLines`: emit static lines first (BOOT pointer + role), dynamic lines (panes, learnings) last; skill catalog → one line of names. Update `tests/guardrails.test.ts:1736,1744`.
  5. Add doctor check `ruleDuplicates`: normalized bullet text appearing in > 1 instruction file → warn.
- Acceptance: `doctor.ts boot-tokens` total ≤ 2.5k (or documented gap); no rule lost (inventory each row → new home); evals ≥ baseline.
- Proof: `bun scripts/cli/doctor.ts boot-tokens` · `bun test ./tests/` · `bun run evals` · `bun run check`

### WP-3.4 — Role cards with expert identities
- Role / harness: builder (claude) | Size: M | Depends: WP-3.3
- Goal: `town/roles/{master,builder,scout,reviewer,ops,co-lead}.md`, each ≤ 25 lines with sections Identity / Optimize for / Inputs / Outputs / Never / Escalate (roles-and-communication §4 table).
- Steps:
  1. Write cards; front-matter `tools.allow`, `paths.write`.
  2. Builder/scout Identity contains `{{PROJECT_STACK}}` / `{{PROJECT_DOMAIN}}`; `task.ts claim` renders them from `memory/projects/<p>/README.md` front-matter `stack:` / `domain:` into `context.md` header (fallback: "the target repo's stack").
  3. Herdr templates become: front-matter + `{{ROLE_CARD}}` include (sync-configs renders card body) — no duplicated text.
  4. Master card includes: interview at intake, delegate recon, decision log `work/<id>/decisions.md`, gate message shape (using-the-sdlc §4).
- Acceptance: each card ≤ 25 lines / ≤ 2.5 KB (guardrail 15 configs cap); evals ≥ baseline.
- Proof: `bun run check` · `bun run evals`

### WP-3.5 — Promote rules to hooks (Claude Code native first)
- Role / harness: builder | Size: M | Depends: WP-1.3
- Goal: hook-enforce scope, memory write-gate, cross-project reads (G4), memory tag (G5), graphify-write deny.
- Read first: `guard.ts:109` `evaluatePreToolHook`, `scripts/lib/harness-hooks.ts` matcher, `guardrails-core.ts:361`.
- Steps:
  1. Resolve "current task" for the pane: `work/board.json` row with `owner` pane = `$HC_TERMINAL_ID` and state `claimed|in_progress`.
  2. Write/Edit/MultiEdit outside `scope` globs (and outside `work/<id>/`, `temp/<project>/`) → block with message naming the scope.
  3. Read/Grep/Glob into `temp/<other-project>/` or `memory/projects/<other>/` → block.
  4. `mcp__agent-memory__memory_store` without tag `project:<current>` or `scope:town` → block; search without project filter → warn.
  5. Bash containing `graphify update` when current task kind ≠ `graph-refresh` → block.
  6. No current task → no new blocks (ad-hoc sessions unchanged).
  7. Write `docs/town-v2/execution/hook-matrix.md`: per harness, which of these fire (test each installed harness; unknown → "diff gate only").
- Acceptance: unit tests per rule with fixture board; matrix filled.
- Proof: `bun test tests/guardrails.test.ts`

### WP-3.6 — Capability registry
- Role / harness: builder | Size: S | Depends: WP-3.4
- Goal: `town/agents.json` generated by `sync-configs.ts` from `.personal/local.config.json` roles + static strengths/tools/hooks from a committed `town/agents.base.json`; `pass_rate` filled later by WP-4.2.
- Proof: `bun run check` · schema test.

### WP-3.7 — Guardrail 15 caps + MISTAKES.md
- Role / harness: master (docs) + ops | Size: S | Depends: WP-3.3
- Goal: update caps in `town/RULES.md` and doctor (AGENTS.md ≤ 60, BOOT ≤ 30, role cards ≤ 25, RULES ≤ 60); create `town/MISTAKES.md` (≤ 20 items, format from context-and-evals §3) seeded from top recurring `## town`/`project:ai-town` lessons; boot loads it after role card.
- Proof: `bun scripts/cli/doctor.ts --strict` · `bun run evals`
