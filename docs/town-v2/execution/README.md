# town-v2 Execution Plan — work packages for builder harnesses

Status: **ready for dispatch** (2026-12-20). Design rationale lives in `docs/town-v2/*.md`; this folder turns it into work packages (WPs) that any harness (opencode, kilo, agy, kiro, pi, claude) can pick up without extra context.

## Files

| File | Phase | WPs |
|------|-------|-----|
| [phase-0.md](phase-0.md) | Hygiene + baseline + leak gates | WP-0.1 … WP-0.7 |
| [phase-1.md](phase-1.md) | Task protocol (`task.ts`), schemas, ledger, lesson flow, mini-evals, pilot | WP-1.1 … WP-1.10 |
| [phase-2.md](phase-2.md) | SDLC chain, gates, interview skill, verifier, budgets | WP-2.1 … WP-2.7 |
| [phase-3.md](phase-3.md) | Cutover, `town/` instruction diet, role cards, hooks | WP-3.1 … WP-3.7 |
| [phase-4.md](phase-4.md) | Evals, metrics, routing, dashboard | WP-4.1 … WP-4.5 |

## How master dispatches a WP

1. Copy the WP block into a brief at `temp/tasks/<id>-<role>.md` using today's v1 template (`skills/town-dispatch/SKILL.md`) until WP-1.x ships `task.ts`; then use `task.ts new`.
2. Brief fields map 1:1: **Goal** → Goal; **Read first** → Project Context; **Files** → Target Repo / Paths; **Steps** → body; **Acceptance** → Acceptance Criteria; **Proof** → verify commands; **Out of scope** → Constraints.
3. Respect **Depends**. WPs with no shared files may run in parallel in separate worktrees (`bun scripts/cli/worktree.ts`); one writer per worktree.
4. Every WP is verified by a **different** pane than the author (reviewer role, `code-review` skill). Verifier re-runs **Proof**.
5. After any WP that edits `scripts/` or `skills/`: dispatch a Graph Refresh brief (guardrail 8).

## WP format (every WP uses exactly these fields)

```
### WP-x.y — Title
- Role / harness: builder (suggested: opencode) | Size: S/M/L | Depends: WP-…
- Goal: one sentence
- Read first: paths (+ design doc section)
- Files: create / edit list (exact paths)
- Steps: numbered, each ends in a checkable state
- Acceptance: bullets, each checkable
- Proof: exact commands, all must exit 0
- Out of scope: explicit
- Risks / notes
```

## Repo facts every builder needs (verified 2026-12-20)

- Runtime: **bun**. Tests: `bun test ./tests/` (`package.json` `test`). Typecheck: `bunx tsc --noEmit`. Config drift check: `bun run check` (`sync-configs.ts --check`). No lint script.
- Test style: `import { afterEach, describe, it } from 'bun:test'` + `import assert from 'node:assert/strict'`; per-file temp dir helper via `fs.mkdtempSync(path.join(os.tmpdir(), 'ai-town-<tag>-'))`, cleaned in `afterEach` (see `tests/adapters.test.ts:10-18`). No shared fixture module.
- Locks: `withLock<T>(root, key, fn, opts)` in `scripts/lib/state-store.ts:23` (mkdir lock under `temp/.locks/`, stale 30s, timeout 5s).
- Events: `appendEvent(root, {type, actor, state, detail, source?, meta?})` in `scripts/lib/event-log.ts:40` → `temp/events.jsonl`.
- Redaction: `redactText(input, {root?, home?, extraNames?, extraPatterns?}) → {text, counts}` in `scripts/lib/redact.ts:42`; also `redactObject`, `patchLeaks`.
- Doctor: checks are functions returning `Check {name, state: 'pass'|'warn'|'fail'|'not-run', detail}` (`doctor.ts:45-52`), registered in `const setup` (`:634`) and flattened at `:686-688`. **Doctor always exits 0** today.
- Guardrails: shell rules in `scripts/lib/guardrails-core.ts` (`checkShellCommand :285`, `findDestructiveGitCommand :262`, `isDangerousShellDelete :225`, under `checkToolExecuteBefore :361`); CLI entry `guard.ts pre-tool` (`guard.ts:409`, exit 2 = block).
- Boot text: `readTownBootLines(rootDir, role)` in `guardrails-core.ts:559`, emitted by `guard.ts boot`; asserted in `tests/guardrails.test.ts:1736,1744`.
- Brief lint: `lintBriefContent` / `lintBriefFile` in `scripts/cli/lint-brief.ts` (exit 0/2/1); tests in `tests/town-tools.test.ts:156-193`.
- Task state today: `town-loop.ts` (`next-id|start|heartbeat|reconcile|assist|resolve|complete`) → `temp/town-state.json`; `verify-task.ts --id … --record` → `temp/verify/<id>.json`.
- Learning: `learning.ts review|apply|reject|status|ledger|rollback|prune`; writes `memory/learning/**` and `memory/town/LEARNINGS.md`; tags `project:<p>` / `scope:town`; apply is master/ops only.
- Config render: `sync-configs.ts` `renderTemplate` replaces `{{AI_TOWN_ROOT}}`, `{{HOME}}`, `{{PROJECTS_ROOT}}`, role vars; renders `configs/herdr-core/templates/*.md` → `%APPDATA%/herdr-core/templates`. Boot/tooling text from `configs/templates/{boot-checklist,tooling-workflow}.md`.

## Global rules for all WPs

- Never touch `node_modules/`, `.git/`, `graphify-out/` (graph refresh is a separate scout WP).
- Never write `memory/` unless the WP role is ops/master **and** the WP says so.
- Never commit project-specific content to town paths; run `bun test ./tests/` + `bunx tsc --noEmit` before DONE.
- Keep v1 working until Phase 3 cutover: no WP before WP-3.1 may break `temp/tasks/<id>-<role>.md` briefs, `lint-brief.ts`, `town-loop.ts`, `verify-task.ts`, or the herdr templates.
- Report: `temp/reports/<id>-<role>.md` with Summary, Files changed, Proof output, Deviations, Learning proposal; callback `hc send <master> "DONE <id>-<role>"`.

## Dependency graph

```text
P0: 0.1 ─┬─ 0.2   0.3   0.4   0.5   0.6   0.7      (all parallel except 0.2 after 0.1)
P1: 1.1 ─► 1.2 ─► 1.3 ─► 1.7 (temp/context, needs 0.6)
            ├──► 1.4 (DoR)  1.5 (dual lint)  1.6 (ledger)
            └──► 1.8 (lesson flow, needs 0.5)   1.9 (mini-evals, needs 1.3+1.4)   1.10 (pilot gate, needs 1.1–1.9)
P2: needs 1.10 pass.  2.1 ─► 2.2 ─► 2.3;  2.4 (interview) ∥;  2.5 verifier ─► 2.6 throttle;  2.7 budgets
P3: needs 1.10 pass.  3.1 cutover ─► 3.2 ─► 3.3 ─► 3.4;  3.5 hooks ∥;  3.6 registry;  3.7 guardrail caps
P4: needs 1.9.  4.1 ─► 4.2 ─► 4.3 ─► 4.4;  4.5
```
