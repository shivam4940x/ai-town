# Project Isolation, Memory Use, and the Interview Skill

Status: **proposal / planning only** (2026-12-20). Companion to [README.md](README.md) and [task-protocol.md](task-protocol.md).

Three linked problems: (1) project data leaks across boundaries, (2) memory exists but is not used at the right moment, (3) agents assume instead of asking. They share one root cause: **nothing in a task says which project it belongs to, and nothing stops an agent from acting without enough context.**

## 1. Findings (evidence, 2026-12-20)

| # | Finding | Evidence | Risk |
|---|---------|----------|------|
| P1 | **Project lessons live in a committed town file** | `memory/town/LEARNINGS.md` has `## project:all-backend`, `project:all-frontend`, `project:gm`, `project:soul` sections with DB hosts/ports, file paths, migration numbers, seeded IDs. File is tracked (16 commits) and pushed to GitHub. Commit `d825d42` pushed another all-backend lesson | Client/project internals published with the town repo |
| P2 | **`temp/` is a shared bucket for every project** | `temp/` holds all-db OpenAPI dumps, backend diffs, `HANDOFF_1N_COA.md`, HR plans next to town tasks | Any agent scanning `temp/` for one project reads another's data; prompts get polluted |
| P3 | **`temp/responses/` has no project dimension and two naming schemes** | `20261129-*.md` (flat) and `29-11-2026/hh-mm-ss-*` coexist; 19-12 folder mixes COA, client, migration, ai-town responses | Can't retrieve "what did I tell the user about project X" |
| P4 | **Duplicate / misplaced sections** | `## project:ai-town` appears twice in LEARNINGS.md | Lessons split; recall misses half |
| P5 | **Memory is pull-only and optional** | `project-context.ts` exists with `--strict-freshness`, `--max-chars`, `--dedupe-task`; briefs say "or none"; recall is a boot *instruction*, not a step any tool performs | Agents skip it under token pressure; facts re-discovered each session |
| P6 | **Project memory coverage is partial** | `memory/projects/` has only `all-backend`, `all-frontend`, `all-web` (+ `_example`); `gm`, `soul` lessons exist with no project folder | No facts file for active projects → agent guesses |
| P7 | **Redaction exists but is not on the write paths** | `scripts/lib/redact.ts` (`redactText`, `patchLeaks`) — not called by `write-temp.ts` reports/responses, LEARNINGS promotion, or commits | Secrets/identifiers flow into files that get committed |
| P8 | **No "ask first" gate** | No skill or rule makes an agent stop on ambiguity before acting. `egm-design`/`egm-brainstorm` have clarify steps but only for design docs and forbid structured question tools | Agent fills gaps with assumptions; rework shows up at verify time, not at intake |
| P9 | **Project identity is implicit** | Task briefs carry `Project Memory: <name> or none`; responses and reports carry no project field; `agent-memory` tags depend on the agent remembering `project:<name>` | Cross-tagging, untagged stores, leaks between projects in recall |

## 2. Principles

1. **Every artifact has exactly one `project:` value.** `town` is a project too. No project → no write.
2. **Project data never lands in a committed town path.** Town repo commits only town-scoped knowledge.
3. **Context is pushed, not pulled.** The CLI injects the project context into the task at claim time; the agent does not have to remember.
4. **Unknowns block, assumptions are written down.** If a needed fact is missing, the agent asks (interview) or records the assumption explicitly for the verifier to check.
5. **Redact on every write path that can reach git or another agent.**

## 3. Project isolation design

### 3.1 Layout

```text
ai-town/
├── memory/
│   ├── town/LEARNINGS.md            # town-only lessons (committed). No `project:` sections except project:town / project:ai-town
│   └── projects/<name>/             # git-ignored (unchanged)
│       ├── README.md                # purpose, repo path, stack, owners, sensitivity
│       ├── notes.md                 # facts / invariants
│       ├── LEARNINGS.md             # ★ project lessons moved here from town LEARNINGS
│       ├── glossary.md              # ★ domain terms (COA, doc types...) — biggest assumption killer
│       └── decisions.md             # ★ user answers from interviews that stay true (see §5)
├── work/<id>/                       # (from task-protocol.md) — town-project work only is committed
└── temp/
    └── <project>/                   # ★ project-scoped scratch: responses/, scratch/, dumps
        └── responses/dd-mm-yyyy/hh-mm-ss-<title>.md
```

- Project `work/<id>/` folders for non-town projects live **in the project repo** (`<repo>/.town/work/<id>/`) or under git-ignored `memory/projects/<name>/work/`. Only `project: town` work is committed to ai-town.
- `memory/projects/<name>/README.md` front-matter gets `sensitivity: public | internal | client-confidential`. `client-confidential` forbids any text from it in town-committed files, `hc send` payloads to remote devices, and external MCP calls.

### 3.2 Project identity flows through everything

| Artifact | Field | Set by |
|----------|-------|--------|
| `task.md` | `project:` (required; replaces "Project Memory or none") | `task.ts new` — refuses if missing; suggests from `repo:` path via `memory/projects/*/README.md` repo mapping |
| `report.md`, `verify.md` | inherit `project:` | CLI |
| responses | path `temp/<project>/responses/...` | `write-temp.ts --project` (required flag) |
| `agent-memory` store | tag `project:<name>` | `guard.ts` PreToolUse on `memory_store`: deny if tag missing or ≠ active task's project |
| `agent-memory` recall/search | filter `tags: [project:<name>]` | same hook rewrites/denies unfiltered searches while a task is active |
| `hc send` | first token after verb is the task id → project resolvable | CLI |

"Active project" = the project of the task the pane has claimed (`work/board.json`), else the `project` set by `town.ts use <project>` for ad-hoc chat sessions.

### 3.3 Leak gates (enforced)

| Gate | Mechanism | Phase |
|------|-----------|-------|
| G1 No project sections in town LEARNINGS | `doctor.ts` fails if `memory/town/LEARNINGS.md` has `## project:` ≠ `town`/`ai-town`; pre-commit hook runs it | P0 |
| G2 No project paths in town commits | pre-commit: `patchLeaks()` from `redact.ts` + deny-list built from every `memory/projects/*/README.md` (repo paths, hostnames, DB names, client names) | P0 |
| G3 Redact on write | `write-temp.ts`, `task.ts submit`, LEARNINGS promotion all call `redactText()` | P1 |
| G4 Cross-project read deny | `guard.ts` PreToolUse Read/Grep/Glob: while task project = A, deny `temp/<B>/`, `memory/projects/<B>/` | P1 |
| G5 Memory tag enforcement | §3.2 hook on `memory_store` / search | P1 |
| G6 Remote/external egress | `sensitivity: client-confidential` → block `hc send` to remote device panes and web/MCP tools carrying file content from that project | P2 |

### 3.4 Immediate remediation (do first, before any v2 work)

1. Move `## project:*` sections (all-backend, all-frontend, gm, soul) from `memory/town/LEARNINGS.md` → `memory/projects/<name>/LEARNINGS.md`; merge the two `project:ai-town` sections.
2. Decide with user whether the published history needs scrubbing (`git filter-repo` on `memory/town/LEARNINGS.md` + force-push) — **user decision**, destructive, rewrites shared history. Check repo visibility first; if public, assume already copied and rotate anything credential-like (DB URLs/ports are low risk, but confirm none contained passwords).
3. Move project files out of `temp/` root into `temp/<project>/`.
4. Normalize `temp/responses/2026*.md` into `dd-mm-yyyy/` folders under the right project.
5. Create `memory/projects/gm/`, `memory/projects/soul/`, `memory/projects/ai-town/` from `_example`.

## 4. Memory: make it used, not just available

| Today | v2 |
|-------|----|
| Boot instruction "call recall" | `task.ts claim` runs `project-context.ts --project <p> --strict-freshness --max-chars 6000 --dedupe-task <id>` and writes the output into `work/<id>/context.md`; worker reads one file |
| Agent picks recall query | Claim also runs `agent-memory` query with task title + scope globs, top-k=8, filtered by project tag; appended to `context.md` with ids |
| Lessons only recorded at the end, if remembered | `report.md` `## Learning proposal` required (may be `none`); ops promotes to the **project** LEARNINGS, town LEARNINGS only if cross-project |
| Freshness ignored | `--strict-freshness` default; stale files listed as "unverified" so the agent knows to re-check rather than trust |
| No feedback on usefulness | verifier marks which `context.md` items were used/wrong → `town-metrics.ts` "context hit rate"; items wrong twice get flagged stale |
| Session chat answers lost | interview answers written to `decisions.md` (§5.4) and stored in agent-memory with `type:decision` |

Memory hygiene rules:
- **One fact, one home**: facts → `notes.md`; lessons → project `LEARNINGS.md`; user decisions → `decisions.md`; vocabulary → `glossary.md`; agent-memory DB mirrors them for search, files remain the source of truth.
- `memory_cleanup` monthly (ops) — dedupe, expire `status:superseded`.
- Store small: ≤ 3 sentences, cite source path. No pasted logs, no secrets (redact before store).

## 5. The `interview` skill

### 5.1 Purpose

Stop agents from assuming. Before non-trivial work, find the **load-bearing unknowns**, try to answer them from memory/repo first, and ask the user only what remains — few, sharp, batched questions. Record answers so they are never asked twice.

### 5.2 When it triggers

- Always at **intake** of a new intent/task from user chat (master), before writing `intent.md` / `task.md`.
- When a worker hits an unknown mid-task that changes the outcome (worker → `ASSIST <id> question: ...` to master; master runs interview with user or answers from memory). Workers never ask the user directly.
- Skip when: the task is fully specified (all §5.3 slots filled from context), or the user said "just do it / use defaults" — then record defaults as assumptions.

### 5.3 Procedure

1. **Slot check.** Fill these slots from the request, `context.md`, `decisions.md`, `glossary.md`, repo: `project`, `goal/outcome`, `scope (in/out)`, `acceptance/proof`, `constraints (must-not-break, data, deadlines)`, `sensitivity`, `ship target (local/commit/push/deploy)`, `domain terms` used in the request.
2. **Classify each unfilled slot:**
   - *Blocking* — different answers produce different work (e.g. which DB, which module, delete vs archive).
   - *Defaultable* — a safe convention exists (naming, test location).
   - *Cosmetic* — ignore.
3. **Self-answer first.** Search memory (project-filtered), `glossary.md`, graph/code. Anything answered gets a citation, not a question.
4. **Ask** only blocking slots: max **4 questions per round**, max **2 rounds**. Each question: one decision, 2–4 options, recommended option first with one-line why, and what the agent will do if no answer. Use the harness's structured question tool when available (`AskUserQuestion` in Claude Code), plain chat otherwise.
5. **State defaults** for defaultable slots in one line: "Assuming: X, Y, Z — say if wrong." Don't ask.
6. **Record.** Answers → `memory/projects/<p>/decisions.md` (dated, one line each) + agent-memory `type:decision`; new terms → `glossary.md`; the remaining assumptions → `task.md` `## Assumptions` (new optional heading) so the verifier can check them.
7. **Stop condition.** After round 2, proceed with explicit assumptions; never loop.

### 5.4 `decisions.md` format

```markdown
- 2026-12-20 | scope | Expense doc type 6 mapping must not change (user) | src: T-261220-03 interview
- 2026-12-20 | ship  | ai-town docs: commit + push without asking (user) | src: chat
```

Before asking anything, the skill greps `decisions.md`; a matching entry means **don't ask again** (unless the entry is > 90 days old and the area changed).

### 5.5 Anti-patterns the skill forbids

- Asking what the repo or memory already answers.
- Open-ended "any other requirements?" questions.
- Asking permission for reversible, in-scope actions.
- Asking one question per turn in a drip (batch them).
- Proceeding silently on a blocking unknown.

### 5.6 Skill file sketch (`skills/interview/SKILL.md`, ≤ 80 lines)

```markdown
---
name: interview
description: Use at intake of any non-trivial request or when a blocking unknown appears mid-task. Fills required slots from memory/repo first, asks the user ≤4 batched questions per round (max 2 rounds), records answers to project decisions.md, and writes remaining assumptions into the task.
---
## Slots   (list from §5.3)
## Procedure   (7 steps from §5.3)
## Question format   (one decision, options, recommended first, fallback)
## Recording   (decisions.md, glossary.md, agent-memory type:decision, task.md ## Assumptions)
## Never   (§5.5)
```

Wiring: `town/roles/master.md` says "run `interview` at intake"; worker role cards say "unknown that changes outcome → ASSIST question, don't guess". Add eval cases: `006-ambiguous-request-asks.yaml` (must ask ≤4, must not ask a fact in `decisions.md`), `007-defaultable-not-asked.yaml`, `008-worker-assist-not-assume.yaml`.

### 5.7 Metrics

- Questions per task (target: low but > 0 on ambiguous intake evals).
- Re-asked questions (answer already in `decisions.md`) → target 0.
- Verify rejections caused by a wrong assumption (tag in `verify.md`) → trending down.
- Leak gate hits (G1–G6) per week → should fall to ~0 after remediation.

## 6. Roadmap placement

| Item | Phase (README §3) |
|------|-------------------|
| §3.4 remediation 1, 3, 4, 5; G1, G2 | **Phase 0** (urgent; G2 before next commit of LEARNINGS) |
| History scrub decision (§3.4.2) | Phase 0, **user decision** |
| `project:` field, `write-temp.ts --project`, G3–G5, `context.md` on claim | Phase 1 (with `task.ts`) |
| `interview` skill + decisions/glossary files + evals 006–008 | Phase 2 (with intent/spec chain) |
| G6 egress, context hit-rate metric | Phase 4 |
