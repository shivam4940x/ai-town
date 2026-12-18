# scripts

Town automation entry points and shared modules. All paths are repo-relative.

## Layout

```
scripts/
  adapters/   Runtime adapters (context projection, worker spawner)
  cli/        Executable entry points (bootstrap, doctor, sync, guard, ...)
  lib/        Shared modules imported by cli/ and adapters/
  nvidia/     NVIDIA proxy server, common helpers, and handlers/
```

## Entry points

| Command | Path |
| --- | --- |
| ASCII UI | `scripts/cli/ascii.ts` |
| Bootstrap | `scripts/cli/bootstrap.ts` |
| Doctor | `scripts/cli/doctor.ts` |
| Sync configs | `scripts/cli/sync-configs.ts` |
| Start / loop | `scripts/cli/start.ts`, `scripts/cli/town-loop.ts` |
| Guard hook | `scripts/cli/guard.ts` |
| Task verify / worktree | `scripts/cli/verify-task.ts`, `scripts/cli/worktree.ts` |
| Learning / memory graph | `scripts/cli/learning.ts`, `scripts/cli/memory-graph.ts` |
| Project context / report | `scripts/cli/project-context.ts`, `scripts/cli/report.ts` |
| Lint brief / skill audit | `scripts/cli/lint-brief.ts`, `scripts/cli/skill-audit.ts` |
| Graph pipeline | `scripts/cli/graphify-pipeline.ts` |
| NVIDIA proxy control | `scripts/cli/nvidia-proxy-ctl.ts` |

`package.json` exposes the common commands (`bun run sync`, `doctor`, `bootstrap`, `skills:audit`, etc.).

## Shared modules

- `lib/common.ts` — config, env, paths, root detection, process helpers.
- `lib/ascii-ui.ts` — zero-dep pure-ASCII/Unicode truecolor UI primitives.
- `lib/event-log.ts`, `lib/state-store.ts` — append-only events and locked JSON state.
- `lib/guardrails-core.ts`, `lib/harness-hooks.ts` — guard policy and generated hook payloads.
- `lib/learning.ts`, `lib/learning-graph.ts`, `lib/memory.ts` — learning and memory helpers.
- `lib/checkpoint.ts`, `lib/spawn-ledger.ts`, `lib/redact.ts`, `lib/agent-memory-client.ts` — support utilities.

## NVIDIA proxy

- `nvidia/nvidia-proxy.ts` — proxy server entry.
- `nvidia/nvidia-proxy-common.ts` — shared config/port/model helpers.
- `nvidia/handlers/` — chat, messages, models, and response handlers.

`bun run proxy` starts the proxy via `scripts/cli/nvidia-proxy-ctl.ts`.

## Rules

- Keep `cli/` thin: parse args, call `lib/`, print results.
- Keep `lib/` framework-free and testable.
- Update `package.json` and this README when adding a new entry point.