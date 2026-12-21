---
updated: 2026-12-01
stale_after_days: 30
repo: <PROJECTS_ROOT>/example-project
aliases: [example-project]
denylist: [example-client, example.internal]
---

# Example Project — Project Memory

Short summary of the project (domain, purpose, and key users).

## Repo
`<PROJECTS_ROOT>/example-project`

## Tech Stack
- **Runtime / Language:** e.g. TypeScript / Node.js
- **Framework:** e.g. Next.js / Express / Fastify
- **Database:** e.g. PostgreSQL / SQLite

## Architecture & Conventions
- Key directories, entry points, and module boundaries
- Auth, permissions, and multi-tenancy notes (if applicable)

## Commands
- `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm lint`

## Notes
- Ongoing module notes: `./notes.md`
- Durable lessons and improvements belong in town memory (`memory/town/LEARNINGS.md`), not in this file. Keep project memory facts-only.
- Refresh `updated:` whenever you copy or edit this project memory; strict recall omits files with stale, invalid, or missing freshness metadata.
- When using the shared `agent-memory` DB, always tag stores with `project:example-project` and filter searches by `tags: ["project:example-project"]`.
