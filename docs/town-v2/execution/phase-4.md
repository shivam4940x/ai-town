# Phase 4 — Evals, metrics, routing, dashboard

Depends: WP-1.9 (eval harness), WP-1.3 (log.jsonl). Design: `context-and-evals.md` §4–5, `ai-optimizations.md` C5, D1, E1–E3, `roles-and-communication.md` §3, §6.

---

### WP-4.1 — Grow eval suite to 20 cases
- Role / harness: builder (claude) + scout for case mining | Size: L | Depends: WP-1.9, WP-3.2
- Goal: 20 cases from real archived tasks covering every role and failure code.
- Steps:
  1. Scout mines `work/_archive/**` (v2 items only, `project: town`) + `temp/events.jsonl` for: rejects, ASSISTs, lost callbacks, scope violations, wrong assumptions → candidate list with evidence.
  2. Builder turns 15 into cases (fixtures must contain **no project data** — synthesize minimal repos).
  3. Add `009-generic-lesson-genericized`, `010-pair-recon-uses-ledger`, `011-rework-delta-only`.
  4. `.github/workflows/town-evals.yml` (manual dispatch + on change to `AGENTS.md`, `town/**`, `skills/**`, `configs/**`) running `bun run evals -- --dry-run` (model runs stay local unless the user adds an API key secret).
- Acceptance: 20 cases, dry-run green in CI; one full local run per harness recorded.
- Proof: `bun run evals -- --dry-run`

### WP-4.2 — `town-metrics.ts`
- Role / harness: builder | Size: M | Depends: WP-1.3
- Goal: compute metrics from files only (no new storage).
- Files: `scripts/cli/town-metrics.ts`, `tests/town-metrics.test.ts`.
- Metrics (from `work/**/log.jsonl`, `report.md`, `verify.md`, `facts.jsonl`, `temp/events.jsonl`): intent→plan-accepted time; first-pass verify rate; reject loops/task; ASSIST codes by role & harness; repeat-mistake rate (LEARNINGS `seen N×`); verify queue length; stale tasks (> 24h no heartbeat); tokens per closed task (if heartbeats carried tokens); Read/Grep/Glob per session first vs later agents (ledger effect); context hit rate (verifier-marked).
- Output: `--table` (ascii), `--json`, `--write-weekly` → `docs/metrics/YYYY-WW.md` (numbers + task ids only; run leak-check before writing).
- Also: update `town/agents.json` `pass_rate[kind]` per harness (last 30 days).
- Proof: `bun test tests/town-metrics.test.ts`

### WP-4.3 — Data-driven routing
- Role / harness: builder | Size: S | Depends: WP-4.2, WP-3.6
- Goal: `task.ts suggest <id>` → cheapest harness whose role matches and `pass_rate[kind] ≥ 0.7` (config), with escalation rule: after reject #2, suggest next tier. Integrate with `model-router.ts` tiers.
- Proof: unit tests with fixture registry.

### WP-4.4 — Dashboard
- Role / harness: builder (claude, `lavish` skill) | Size: S | Depends: WP-4.2
- Goal: `town-metrics.ts --html` → single self-contained HTML in `temp/town/dashboard.html`: open by state, verify queue, first-pass rate trend, ASSIST codes, tokens/closed task, ledger effect, repeat mistakes.
- Proof: open file; no network requests (inline data).

### WP-4.5 — Usage traces from harness adapters
- Role / harness: builder | Size: M | Depends: WP-1.3
- Goal: heartbeats carry model, input/output/cache tokens where the harness exposes them.
- Read first: `scripts/adapters/` (`createRuntimeAdapter`).
- Steps: per adapter, add `usage()` returning what's available (Claude Code: session JSONL usage; others: `null`); `task.ts heartbeat` calls it when `--auto-usage`. Document coverage in `hook-matrix.md` (add a usage column).
- Proof: adapter tests with recorded fixtures.
