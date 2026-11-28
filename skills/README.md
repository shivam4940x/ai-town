# Shared Skills

Core and optional skills for AI Town live in `<AI_TOWN_ROOT>/skills/` (and are linked at `.agents/skills` by `scripts/bootstrap.mjs`).

## Included Skills (Tracked)

- [`town-dispatch`](./town-dispatch/SKILL.md) — Lead orchestration via Herdr (`hc`) using `temp/tasks/` briefs and `temp/reports/` outputs, respecting `local.config.json` roles and `temp/device-status.json`.

## Recommended Optional Skills (Local / Gitignored)

Any additional directories placed under `<AI_TOWN_ROOT>/skills/` are gitignored automatically so you can install third-party or personal skills locally without polluting Git:

- **`impeccable`** — Frontend UI/UX design, critique, audit, and polish ([github.com/pbakaus/impeccable](https://github.com/pbakaus/impeccable) · [impeccable.style](https://impeccable.style)).
- **`ponytail`** — Minimalist / YAGNI senior-dev coding mode (`lite`, `full`, `ultra`).
- **`ask-matt`** — Workflow router over Matt Pocock's idea-to-ship engineering skills ([aihero.dev](https://www.aihero.dev/ai-coding-dictionary/smart-zone)).
- **`code-review`** — Two-axis (**Standards** + **Spec**) diff review via parallel sub-agents (from the Matt Pocock skills suite).
- **`backend-patterns`** — Node.js / Express / Next.js backend architecture, data access, caching, and error-handling patterns (`origin: ECC`).
