---
name: model-routing
description: Route every AI Town harness by task tier (fast/medium/high) through the NVIDIA proxy or free/cheap models, with fresh sessions and no blind session reuse.
related_skills: token-economy, town-auto, town-dispatch, herdr-master
---

# Model Routing & Token Budget

Use this when choosing a harness/model for a task, launching a worker, or deciding whether an existing pane/session can be reused. The goal is the same across opencode, kilo, pi, Hermes, Claude Code, agy, and Cline: cheap model for dumb, well-defined work; high model for smart/ambiguous work; fresh session when the model/context changes.

## Tiers

| Tier | Use for | Model policy |
|---|---|---|
| `fast` | Well-defined, low-blast-radius work: single-file edits, docs, formatting, renames, test updates, boilerplate, summaries. No architecture/security ambiguity. | Cheapest available free/cheap model. For opencode prefer `opencode-go` free models; for pi/Hermes use NVIDIA fast (`nemotron-3.5-bolt-e4b`/`lightning`); for Claude use haiku (proxy maps to fast). |
| `medium` | Clear-scope multi-file work: bounded refactors, bug fixes with tests, moderate reasoning. | Mid-tier model: opencode `minimax`/`qwen` flash; kilo `minimax`/`glm` flash; pi NVIDIA nano-reasoning; Claude sonnet. |
| `high` | Smart/ambiguous work: architecture, multi-system changes, security, complex debugging, migrations, performance. | High-tier model: opencode `kimi-k3.1-pro`/high provider; kilo kimi/opus/NVIDIA ultra; pi NVIDIA ultra/super-VL; Claude opus; agy Gemini high. |

`auto` is a heuristic, not a guarantee: high signals win, then clear fast signals, otherwise medium. The Master should set the tier explicitly when stakes are high; a fast worker that discovers ambiguity must stop/ASSIST, not silently upgrade mid-task.

## Resolve a model

```bash
bun run model-router list
bun run model-router resolve --agent opencode --tier auto --brief temp/tasks/<id>-<role>.md --json
bun run model-router resolve --agent opencode --tier fast --hc --name worker-fast --cwd <AI_TOWN_ROOT>
```

The resolver prints the model, provider, base URL, fresh-session rule, and a ready `hc run` command. Use `--model <id>` for an override (required for Cline until a provider/model is configured). Use `--json` for scripts/logs.

## Launch & reuse rules

- **Fresh session by default.** No `--continue`/`-c` when the tier, model, or repo/context changes. A new `hc run` pane/session is cheaper than carrying a stale high-cost context into cheap work.
- **Reuse only when it fits:** same task/repo/role, same model tier/model, and context still within budget. If any differs, spawn a new pane/session with the chosen model. Do not blindly reuse an existing opencode session because it is idle.
- **One worker per task.** A second harness for the same task is a fanout; require consent unless the task is genuinely parallel and the fanout gate allows it.
- **Fire-and-forget + callback:** send the brief, record `Reuse: <pane>` or `New spawn: <reason>`, and require `DONE`/`ASSIST`. The report should include the model/tier used.
- **No silent upgrades:** if a fast worker hits ambiguity, missing context, or a blocker after the 2-strike loop, write `## Assistance Request` and `ASSIST`; Master may reassign to high in a new session.

## Harness notes

- **opencode:** use `opencode run --model <provider/model> --auto ...`; free/low-cost `opencode-go` models for fast/medium, high model for smart work. The default opencode config may use a caveman/auto gateway; the explicit `--model` overrides per run.
- **kilo:** use `kilo run -m/--model <provider/model> --auto ...`; verify with `kilo models` before relying on an ID.
- **pi:** use `pi --model <provider/model>`; the pi NVIDIA provider exposes lightning/nano/minimax/glm/ultra models.
- **Claude Code:** `claude --model <alias>`; the local proxy maps haiku to fast, sonnet to medium, opencode/high families to default/high. Ensure `~/.claude/settings.json` points at the proxy (`http://127.0.0.1:4000`).
- **Hermes:** `hermes chat --oneshot -q ... -m <model>`; configure/point the provider at the NVIDIA proxy if using `nvidia/*` IDs. Do not print API keys.
- **agy:** `agy --model <model>`; the installed model list is Gemini 4 Hydrogen low/medium/high.
- **Cline:** `cline -m <model-id>`; no Cline model config was found here. Use `--model`/configure a provider; do not invent an ID.

## NVIDIA proxy

The proxy is `http://127.0.0.1:4000/v1`; it accepts model aliases/IDs and handles rate-limit/fallback. Check it with `bun run proxy status`; start with `bun run proxy start` when needed. Claude/Hermes configs may point there; opencode/kilo/pi use their own providers/model IDs. Fast/medium/high IDs in `configs/model-tiers.json` are the town default; verify free/pricing status before treating a model as free.

## Measure, don't assume

- Record fresh input/output/cache/reasoning and model/tier for each task; do not chase total tokens alone.
- Compare before/after with the same scope; `hermes insights` lags and excludes the active session, so use `state.db` for live data.
- Unknown cost is unknown; `0.0` may mean free or unestimated. Verify provider usage before claiming dollar savings.
- Model routing reduces per-task model cost; it does not fix context/tool-output waste. Keep RTK/cap/targeted reads and session rotation.