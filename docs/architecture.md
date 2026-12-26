# AI Town Architecture (v2)

Status: implemented baseline (2026-12-23). Source: collapsed from `docs/town-v2/` (design history in git).

## 1. What this repo is
`<AI_TOWN_ROOT>` is a portable multi-agent orchestration hub. It holds harness configs, shared skills/MCP/plugins, memory, and task state. Herdr (`hc`) is transport; files are truth.

## 2. Core principles
- One rule source: `town/RULES.md`. Other files link, do not duplicate.
- Artifacts over chat: each stage writes a file with a fixed shape.
- Structured headers, prose bodies: YAML front matter validated by script.
- Single writer per git worktree; parallel writers use separate worktrees.
- Done = verified by someone else; proof commands rerun by verifier.
- Hook it if it must hold; prose only for judgment calls.
- Town state in `town/`/`work/`; project state in target project or `memory/projects/<name>/`.
- No machine-local paths in tracked files; use `<AI_TOWN_ROOT>`/`{{...}}`.

## 3. Layout (current)
- `town/` - BOOT, RULES, role cards, schemas, templates, glossary, MISTAKES.
- `work/<id>/` - task state: `task.md`, `plan.md` (when used), `report.md`, `verify.md`, `log.jsonl`, facts/outbox.
- `configs/` - harness templates rendered by `scripts/cli/sync-configs.ts` (roles shape permissions).
- `skills/` - shared skills (boot catalog scoped by role). `plugins/` - guardrails + EGM.
- `mcp/mcp.json` - shared MCP definitions.
- `memory/` - project facts (`memory/projects/<p>/`), town lessons (`memory/town/LEARNINGS.md`), shared agent-memory DB.
- `scripts/cli|lib|adapters/` - CLIs and guard/runtime logic. `tests/` - script/behavior guards.
- `temp/<project>/<type>/dd-mm-yyyy/hh-mm-ss-<title>.md` - ephemeral artifacts (git-ignored). v1 `temp/tasks|reports` legacy.
- `.personal/` local config/profile (git-ignored). `sessions/` transcripts (git-ignored).

## 4. Roles and handoff
Roles: `master`, `builder`, `scout`, `reviewer`, `ops`, `co-lead` (granted at runtime per session; no fixed harness->role; roleless sessions are unbound). Cards: `town/roles/<role>.md`. Runtime state: `temp/guard/session-roles.json`.
- master: owns gates/dispatch/review; delegates recon; writes memory only via allowed paths.
- builder: scoped code edits in assigned repo/worktree; no memory writes.
- scout/reviewer: read-only (+ graph refresh output when assigned); no memory writes.
- ops: memory/skills/temp hygiene; no product source writes.
- co-lead: builder access in dedicated worktree on explicit handoff.

Handoff: master sends brief (`hc send` / task file), worker returns `DONE <id>-<role>` or `ASSIST <id>-<role>: <blocker>`. No silent polling loops.

## 5. Task protocol (v2)
Drive work with `bun scripts/cli/task.ts`:
`new | lint | ready | claim | heartbeat | handoff | block | await-user | submit | verify | close | reject | archive | fact ...`
State machine (core): `draft -> ready -> claimed -> submitted -> verifying -> closed` with `blocked/awaiting_user/rejected` side paths. `log.jsonl` records transitions.
Gates: DoR/lint on ready, scope lock + plan accepted on build claim, report lint on submit, not-self + proof rerun on verify/close, loop limit on reject.

## 6. SDLC chain
Intent/spec/plan artifacts live under `work/<id>/` (or linked temp plan) and are accepted before build claim for build tasks. `task.ts` enforces plan acceptance (accepted `plan.md` or inline >=3 goal steps). Proof commands in `task.md` are the contract; verify reruns proof.

## 7. Context, memory, learning
- Boot loads only needed files: BOOT, role card, MISTAKES, RULES (master full / worker on demand), token-economy + <=2 matching skills.
- Boot skill catalog is role-scoped (`guardrails-core.ts`) to cut prompt tokens.
- Memory tiers: project facts (`memory/projects/<p>/README.md|notes.md`), town lessons (`memory/town/LEARNINGS.md`), shared agent-memory DB (`memory/agent-memory-db/`, tagged `project:<name>`). Only master/ops write memory.
- Graphify graph (`graphify-out/graph.json`) is query-first source; refresh is subagent task.

## 8. Guardrails and hooks
Guards: `scripts/lib/guardrails-core.ts` + harness adapters (`scripts/cli/guard.ts`, plugins). Enforced: secret/tool/path safety, memory write gate, scope writes, cross-project read block, graphify-update restriction, destructive-git/shell blocks.
Early warning hooks vary by harness; authoritative gate is `task.ts close` diff vs declared scope + proof rerun. See [docs/reference/hook-matrix.md](reference/hook-matrix.md).

## 9. Verification and metrics
- Proof before done: run declared proof + tests/typecheck/doctor/leak-check as task requires.
- `doctor.ts` checks setup, sync drift, hook coverage, memory freshness, instruction caps, leaks, and boot token budget (`boot-tokens`).
- `leak-check.ts --all-tracked` scans tracked files for secrets/local-path leaks.

## 10. Key references
- Rules: [town/RULES.md](../town/RULES.md)  Boot: [town/BOOT.md](../town/BOOT.md)  Glossary: [town/glossary.md](../town/glossary.md)
- Hook matrix: [docs/reference/hook-matrix.md](reference/hook-matrix.md)
- Upgrade plan source: `docs/town-upgrade/` (roadmap). Historical v2 design docs were consolidated into this file.
