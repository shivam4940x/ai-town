# 05 — Token Economy

## Boot cost (`doctor.ts boot-tokens`, chars/4 estimate)

| Role | Tokens | Target |
|------|--------|--------|
| master | 2,753 | ≤ 2,500 |
| builder | 2,725 | ≤ 2,500 |
| scout | 2,685 | ≤ 2,500 |

Down from ~8k before v2 (WP-3.3/3.7). Largest pieces: `town/roles/master.md` 531, `AGENTS.md` 530, `MISTAKES.md` 519, `token-economy/SKILL.md` 434, `BOOT.md` 358, boot hook lines 263.

**Not counted by the tool but loaded in a real Claude Code session:** the SessionStart hook output (skill name list of 28 entries, live panes, last learnings), harness plugin hooks, `~/.claude/RTK.md`, and the harness's own memory index. Extend `boot-tokens` to capture `guard.ts boot` output verbatim per harness so the number matches reality.

### Cheap wins (≈ 400–600 tokens/turn)

1. **`AGENTS.md` ↔ `BOOT.md` overlap.** `AGENTS.md` "Start here" repeats BOOT steps. Make `AGENTS.md` identity + layout only; BOOT holds steps. ~150 tokens.
2. **MISTAKES.md at 519 tokens for 16 items** → one line each, ≤ 20 words, link to detail. ~200 tokens.
3. **Skill catalog in hook output:** 28 names every session. Load by role: master sees dispatch/critique skills; builder sees code skills; scout sees recon skills. ~60 tokens, plus fewer wrong skill loads.
4. **Role card + token-economy skill both state style rules** (caveman, rtk). Keep in skill only.

## On-demand cost (skills an agent reads)

| Skill | Size | Cap (G15) |
|-------|------|-----------|
| `plugins/egm/skills/egm-design` | 28.8 KB | 8 KB |
| `egm-lite` | 24.9 KB | 8 KB |
| `egm-core` | 24.0 KB | 8 KB |
| `egm-draft` | 17.9 KB | 8 KB |
| `egm-brainstorm` | 15.6 KB | 8 KB |
| `egm-review` | 13.6 KB | 8 KB |
| `skills/town-dispatch` | 8.0 KB | 8 KB (at cap) |
| `skills/asd-ste100` | 7.9 KB (+255 KB refs) | 8 KB |

`egm-lite` is 25 KB — "lite" costs ~6k tokens per load. Apply the same rule as `skills/`: `SKILL.md` ≤ 8 KB, detail moves to `references/*.md` loaded by section. Extend doctor `instructionCaps` to `plugins/*/skills/*/SKILL.md`.

## Write-side waste

| Habit | Volume | Readers | Proposal |
|-------|--------|---------|----------|
| Log every user-facing reply to `temp/responses/` (guardrail 5) | 442 files / 1.7 MB | none found | make opt-in (`profile.md: logResponses: true`) or keep last 50 |
| `temp/reports/` v1 reports | 174 / 1.6 MB | `learning.ts review` | archive with WP-3.2, then expire |
| `graphify-out/` dated snapshots | 26.8 MB | `graphify query` reads latest only | keep latest + one previous |
| `memory/learning/backups/` | per apply | none | 30-day expiry |

Writes cost output tokens (the most expensive kind) and later pollute scans.

## Reading-side habits worth hard-coding

- Line-numbered pointers in `context.md` (already done for repo facts in `execution/README.md`) — extend `task.ts claim` to emit `path:line` anchors for each file in `scope`, via `graphify query` when a graph exists.
- Large-file guard: a hook warning when an agent `Read`s a file > 800 lines without `offset/limit` (`task.ts` 1,889 lines is the usual victim). Fits the existing `guard.ts pre-tool` path.
- Recon once: `facts.jsonl` exists; `town-metrics.ts` reports `ledger_effect: null` because no one records Read/Grep counts. Have `guard.ts pre-tool` append a 1-line count per session to `logs/events.jsonl` so the metric gets data.

## Measurement

Every change above should move one number in `town-metrics.ts`: boot tokens per role, tokens per closed task (needs `heartbeat --auto-usage` adopted by masters), ledger effect, temp size. Add `temp_bytes` and `boot_tokens` columns to the weekly file.
