# Roles and Agent-to-Agent Communication

Status: **proposal / planning only** (2026-12-20). Final refinement layer on top of the other town-v2 docs.

The single largest token sink left in the town is **re-discovery**: every agent that touches a task re-reads the same files, re-runs the same searches, and re-learns the same facts, because what one agent learned dies in its session. The fix is a shared, typed, per-task fact ledger plus pointer-only messages — **"recon once, reuse many"**. The second lever is **role cards that state expertise and output contract**, so each agent behaves like a specialist instead of a generic assistant.

## 1. The fact ledger — `work/<id>/facts.jsonl`

One append-only file per work item. Any agent that learns something checkable appends a fact; every agent reads the ledger before exploring.

```jsonl
{"id":"f1","by":"pi@t7#s1","kind":"location","claim":"retry logic lives in AgentMemoryClient.call","evidence":"scripts/lib/agent-memory-client.ts:88-131","conf":"high","at":"2026-12-20T10:02Z"}
{"id":"f2","by":"pi@t7#s1","kind":"command","claim":"memory tests run in 4s","evidence":"bun test tests/memory.test.ts → exit 0","conf":"high"}
{"id":"f3","by":"opencode@t6v#s2","kind":"invariant","claim":"stderr timing is flaky on Windows; use waitFor","evidence":"commit 5c7944c","conf":"med"}
{"id":"f4","by":"claude@t6z#s3","kind":"refutes","ref":"f3","claim":"flake fixed by 5c7944c","evidence":"10/10 runs pass"}
```

- `kind`: `location | command | invariant | decision | dependency | risk | unknown | refutes`.
- **Evidence required** (path:line, command + exit, URL, commit). No evidence → not a fact, goes in `## Unknowns`.
- **Read-before-explore rule** (in every role card): before any search/read, check the ledger; before ending, append what you learned. The CLI injects the ledger into `context.md` on claim.
- Facts with `kind: invariant|command|location` that stay true after close are offered to project memory (`notes.md`) by ops — the ledger is also the memory intake funnel.
- Verifier marks facts it relied on; refuted facts are never deleted, only `refutes`-linked.

Expected effect: the second, third, and fourth agent on a work item skip most recon. Measure: tool calls of kind Read/Grep/Glob per agent-session on a work item, first agent vs later agents.

## 2. Pointer-only messaging

Agents exchange **pointers and deltas**, never bodies.

| Instead of | Send |
|-----------|------|
| pasting a report into `hc send` | `DONE T-…-03 work/T-…-03/report.md` |
| re-sending the whole brief after a reject | `REWORK T-…-03 verify.md#findings 2,4` (only the delta) |
| explaining context to a peer | `see facts f1,f3` |
| asking "what did you find?" | `ASK T-…-03 pi: where is X? → append to facts` (answer goes to ledger, reply is just `ANSWERED f7`) |

Message grammar (one line, parsed by `task.ts`):

```text
<VERB> <task-id> [<target>] [<pointer>] [: <≤120 chars>]
VERB ∈ TASK | CLAIM | DONE | ASSIST | ASK | ANSWERED | REWORK | VERIFY | CLOSE | HANDOFF
```

Structured payloads, when unavoidable (pane lists, board snapshots), go as TOON via the existing `caveman` MCP (`caveman_toon_encode`) — ~30–50% smaller than JSON for tabular data.

## 3. Capability registry — `town/agents.json`

Master routes today from memory and habit. Make routing data-driven:

```json
{
  "pi":       {"roles":["scout"],   "strengths":["fast recon","log triage"], "tools":["read","grep","graphify"], "hooks":"partial", "cost":"low",  "pass_rate":{"recon":0.92}},
  "opencode": {"roles":["builder"], "strengths":["TS edits","tests"],       "tools":["edit","bash"],           "hooks":"unknown","cost":"med",  "pass_rate":{"build":0.71}},
  "claude":   {"roles":["master","reviewer"], "strengths":["planning","review"], "hooks":"native", "cost":"high"}
}
```

- Static fields from config (`.personal/local.config.json` roles + `sync-configs.ts`); `pass_rate`, avg tokens, ASSIST codes filled weekly by `town-metrics.ts`.
- Master's dispatch rule: cheapest harness whose role matches and whose `pass_rate[kind]` ≥ threshold (default 0.7); else next tier.
- Peers use it too: a builder with `missing-context` sends `ASK` to the cheapest scout, not to master.

## 4. Role cards — state the expertise, the contract, and the limits

Today's templates say *what a role may do* ("You are an AI Town Builder"). They never say *what expert it is*, which is the cheapest quality lever available. Each card in `town/roles/` gets the same 6 sections, ≤ 25 lines:

```markdown
---
role: master
tools.allow: [...]        # rendered into harness configs (ai-optimizations B4)
paths.write: [town/, docs/, work/, memory/, temp/]
---
## Identity      who you are as an expert (1–2 lines)
## Optimize for  the 2–3 things you are judged on
## Inputs        what you always read first (pointers)
## Outputs       artifacts you must produce + schema
## Never         hard limits (≤ 5)
## Escalate      when and to whom (codes from B2)
```

### Proposed identities

| Role | Identity (Identity section text) | Optimize for |
|------|----------------------------------|--------------|
| **master** | Staff-level AI engineer and technical lead. Expert in LLM agent systems: context engineering, prompt caching, model routing, evals, multi-agent orchestration, and software delivery (SDLC, review, release). Thinks in artifacts, gates, and measurable outcomes. | right decomposition; tasks that pass DoR; verified throughput per token |
| **builder** | Senior software engineer in the target repo's stack (stack read from `memory/projects/<p>/README.md`: e.g. "senior TypeScript/Bun engineer"). Ships the smallest complete change with tests. | first-pass verify; diff size; staying in scope |
| **scout** | Research analyst / code archaeologist. Finds facts fast, cites evidence, never speculates as fact. | facts per token; evidence quality; zero writes |
| **reviewer / verifier** | Principal engineer doing release review. Skeptical by default; re-runs proof; judges against acceptance, not taste. | catching real defects; low false-reject rate |
| **ops** | SRE + knowledge manager. Keeps the town healthy, memory clean, lessons promoted, metrics honest. | repeat-mistake rate ↓; memory precision; uptime of panes |
| **co-lead** | Senior engineer acting as second planner/critic for L-size work. | plan defects found before build |

Rules:
- **Expertise is injected per project.** The builder's stack line and the scout's domain line are rendered from project README at claim time ("senior Python/FastAPI engineer", "accounting-domain analyst"), not hard-coded.
- **No personality prose, no motivational text.** Identity is 1–2 lines; everything else is contract.
- **One source per rule** (README principle 1): role cards hold role-specific rules only; shared rules stay in `RULES.md`.

### Master-specific refinements
- Master **does not** read code or logs itself beyond spot checks; it delegates recon to scouts and reads facts/reports. (Formalizes the existing "delegate recon to pi" habit.)
- Master owns: interview, intent/spec/plan acceptance, routing, gates, final summary to the user. Nothing else.
- Master's own outputs follow the gate message shape in [using-the-sdlc.md](using-the-sdlc.md) §4.
- Master keeps a short **decision log** per work item (`work/<id>/decisions.md` lines) so a replacement master session can resume without re-asking.

## 5. Collaboration patterns (named, so agents can request them)

| Pattern | When | Shape |
|---------|------|-------|
| `pair-recon` | builder blocked on missing context | builder `ASK`s scout → scout appends facts → builder continues; no master hop |
| `critic` | plan touches risky areas (ai-optimizations C3) | co-lead/reviewer writes findings on `plan.md`; master decides |
| `relay` | long task near context limit | author writes `handoff.md`; fresh session (same or cheaper harness) resumes |
| `swarm-recon` | broad question, many areas | ≤ 3 scouts, each one area, all append to one ledger; master merges (user consent for ≥ 2, unchanged) |
| `second-opinion` | verifier unsure | second verifier on a different harness; disagreement → master |

## 6. Token savings estimate (to validate with metrics)

| Change | Where tokens go today | Expected saving |
|--------|----------------------|-----------------|
| Fact ledger | repeated recon by each agent on the same item | largest; 30–60% of recon calls for agents after the first |
| Pointer-only messages | pasted reports/briefs in `hc send`, re-briefs on reject | small per message, large over many loops |
| Role cards ≤ 25 lines + no duplication | dense 40-line templates repeating boot rules | ~1–2k tokens per worker session |
| Capability registry | trial-and-error dispatch, wrong-harness ASSISTs | fewer failed sessions (each failed session = full cost) |
| Cache ordering (ai-optimizations A1) | uncached prefixes | cost, not count — cache reads are billed far below fresh input |

All estimates are hypotheses until `town-metrics.ts` (Phase 4) measures them; the Phase 1 pilot should log Read/Grep counts per session so the ledger's effect is visible early.

## 7. Roadmap placement

- Phase 1: message grammar in `task.ts`; `facts.jsonl` append/read commands (`task.ts fact add|ls`); ledger injected into `context.md`.
- Phase 3 (instruction diet): role cards with Identity/Optimize/Inputs/Outputs/Never/Escalate; per-project expertise rendering.
- Phase 4: `town/agents.json` pass-rate fields + data-driven routing; collaboration-pattern evals (`010-pair-recon-uses-ledger.yaml`, `011-rework-delta-only.yaml`).
