# Shared Skills

Shared ai-town skills live in `<AI_TOWN_ROOT>/skills/` and are **tracked in git**. They are linked at `.agents/skills` by `scripts/bootstrap.ts` for harness discovery.

## Skill locations

- **`skills/` (tracked)** - shared ai-town/town-harness skills reusable across projects and agents.
- **`.agents/skills/` (gitignored/local)** - agent-specific or machine-local skills/installations; do not commit.
- **Project repo skill dirs (project-owned)** - project-level skills live in their respective project repositories, not in ai-town unless intentionally promoted to shared.

## Included shared skills

- `bitter-lesson-engineering` - audit prompts/rules/skills for brittle overprompting.
- `council` - multi-perspective debate for tradeoffs/specs/decisions.
- `first-principles` - deconstruct constraints/assumptions and rebuild from fundamentals.
- `herdr-master` - Herdr (`hc`) master orchestration for parallel agent dispatch.
- `multi-agent-fanout` - gated parallel multi-harness/subagent fanout pattern for broad research or critiques.
- `playwright-cli` - Microsoft official browser automation CLI skill (navigation, snapshots, forms, screenshots, tabs, console errors).
- `profile` - view/draft ai-town personalization and DA/principal identity preferences safely.
- `red-team` - adversarial stress test of plans/designs/diffs.
- `root-cause-analysis` - structured RCA for bugs/incidents/regressions.
- `science` - hypothesis-driven debugging and decisive experiments.
- `self-learning` - capture/reuse durable lessons through ai-town's 4-tier memory with write-gate discipline.
- `systems-thinking` - loops/delays/incentives/leverage-point analysis.
- `token-economy` - **mandatory** low-token discipline (`rtk`, `caveman`, `graphify`, external harness routing, fanout gate) including the Harness Reuse Gate (reuse an existing harness before spawning).
- `town-auto` - end-to-end autonomous Master execution loop with `ASSIST` problem-loop escalation and circuit breaker.
- `town-dispatch` - ai-town task brief/report dispatch via Herdr with guardrails.

Add new shared ai-town skills under `skills/<name>/SKILL.md` and commit them when they are intended for town-wide reuse.