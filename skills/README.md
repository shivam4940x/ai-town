# Shared Skills

Shared ai-town skills live in `<AI_TOWN_ROOT>/skills/` and are **tracked in git**. They are linked at `.agents/skills` by `scripts/cli/bootstrap.ts` for harness discovery.

## Skill locations

- **`skills/` (tracked)** - shared ai-town/town-harness skills reusable across projects and agents.
- **`.agents/skills/` (gitignored/local)** - agent-specific or machine-local skills/installations; do not commit.
- **Project repo skill dirs (project-owned)** - project-level skills live in their respective project repositories, not in ai-town unless intentionally promoted to shared.

## Included shared skills

Town skills (`skills/`):

- `agent-browser` — browser automation CLI/MCP with ref-based snapshots and isolated sessions.
- `agent-communication` — peer help, 2-strike escalation, and safe temp writes.
- `ascii-art` — pure-ASCII/Unicode banners, cards, tables, bars, and sparklines via `scripts/cli/ascii.ts`.
- `asd-ste100` — Simplified Technical English for agent-parsed text.
- `code-review` — two-axis review of changes since a fixed point.
- `council` — multi-perspective debate for tradeoffs/specs/decisions.
- `graphify` — query-first codebase map (`graphify-out/graph.json`).
- `herdr-master` — Herdr (`hc`) master orchestration for parallel agent dispatch.
- `multi-agent-fanout` — gated parallel multi-harness/subagent fanout pattern.
- `model-routing` — fast/medium/high model tiers across all harnesses, fresh sessions, and reuse rules.
- `profile` — view/draft/update ai-town personal/DA identity preferences safely.
- `red-team` — adversarial stress test of plans/designs/diffs.
- `root-cause-analysis` — structured RCA for bugs/incidents/regressions.
- `scout-quickstart` — one-page read-only quick start for scout/reviewer panes.
- `self-learning` — capture/reuse durable lessons through the 4-tier memory.
- `token-economy` — mandatory low-token discipline (`rtk`, `caveman`, `graphify`, routing, fanout gate) and the Harness Reuse Gate.
- `town-auto` — end-to-end autonomous Master execution loop with `ASSIST` circuit breaker.
- `town-dispatch` — task brief/report dispatch via Herdr with guardrails.

EGM skills (`plugins/egm/skills/`, loaded by harnesses that mount the plugin):

- `egm-brainstorm`, `egm-core`, `egm-design`, `egm-draft`, `egm-lite`, `egm-review`.

`bun scripts/cli/guard.ts boot` prints the live catalog (name, trigger, path) from front-matter; use it as the source of truth when the list and a skill directory disagree.