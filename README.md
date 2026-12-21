# ai-town

**Portable multi-agent orchestration hub** — unify configs, skills, MCP servers, plugins, personalizations, and per-project memory across your preferred AI coding harnesses.

> Zero lock-in. No single harness is mandatory. Pick **any installed harness** as your `master` (Coordinator/Lead): `claude`, `opencode`, `agy`, `kilo`, `pi`, `hermes`, or `kiro`.

---

## Why ai-town?

| Problem | Solution |
|---------|----------|
| Context fragmentation across tools | Single source of truth: `AGENTS.md`, `.personal/local.config.json`, `mcp/mcp.json`, `skills/` |
| Role confusion between agents | Explicit role boundaries: `master`, `builder`, `scout`, `ops`, `co-lead` |
| Re-inventing MCP/server config per project | Shared, portable templates in `configs/`, `mcp/`, `skills/` |
| Token waste from redundant reads | `token-economy` discipline + `graphify` query-first workflow |
| No cross-harness coordination | Herdr (`hc`) pane orchestration with structured briefs/reports |

---

## Quickstart

```bash
# Clone & enter
git clone <repo-url> ai-town
cd ai-town

# One-time bootstrap (interactive or --master <harness>)
bun scripts/cli/bootstrap.ts

# Verify everything wired
bun scripts/cli/doctor.ts
```

**First run?** The bootstrap wizard will create `.personal/local.config.json` with your `master`, role assignments, and personalizations. You can also run non-interactively:

```bash
bun scripts/cli/bootstrap.ts --master claude --role opencode=builder --role kilo=scout
```

---

## Core Concepts

### Roles (Assigned in `.personal/local.config.json`)

| Role | Scope | Typical Harness |
|------|-------|-----------------|
| **master** | Full hub access; assigns tasks, reviews diffs, manages config | `claude`, `opencode`, `agy`, `kilo`, `pi`, `hermes` |
| **builder** | Scoped write/edit in assigned repos + `temp/reports/` | `opencode`, `kilo`, `agy`, `kiro` |
| **scout** | Read-only + `temp/reports/` (or `graphify-out/` on refresh) | `pi`, `kilo` |
| **ops** | Write `memory/`, `temp/`, `skills/` | `claude` |
| **co-lead** | Write in dedicated `git worktree` | any builder-capable |

> **No defaults.** `roles: {}` out of the box. Configure before any multi-agent work.

### Harness Sync

```bash
# After editing .personal/local.config.json
bun scripts/cli/sync-configs.ts
bun scripts/cli/doctor.ts
```

Renders harness configs (`opencode`, `kilo`, `pi`, `hermes`, `claude-code`) from repo templates with permissions shaped by your roles.

---

## Architecture

```
<AI_TOWN_ROOT>/
├── AGENTS.md                    # Shared orchestration rules (auto-loaded)
├── town/RULES.md                # Guardrails + permissions matrix (single source)
├── .env.example                 # Environment template
├── .personal/
│   ├── local.config.json        # Device-local roles, agents, personalization (gitignored)
│   ├── profile.md               # Single local user profile (template: town/templates/profile.md, gitignored)
│   └── context/personal-context.md
├── configs/                     # Portable harness config templates
│   ├── opencode/, kilo/, pi/, antigravity/, hermes/, herdr/, claude-code/
│   ├── rtk/                     # Token-saving command compression config
├── mcp/mcp.json                 # Shared MCP server definitions
├── skills/                      # Shared skills (git-tracked, linked at .agents/skills)
│   ├── agent-browser, asd-ste100, code-review, council, graphify,
│   ├── herdr-master, multi-agent-fanout, profile, red-team,
│   ├── root-cause-analysis, scout-quickstart, self-learning,
│   ├── token-economy, town-auto, town-dispatch
├── plugins/
│   └── egm/skills/              # Elephant-Goldfish design/critique gates
├── memory/
│   ├── projects/<name>/         # Project facts (README.md + notes.md, gitignored except _example/)
│   ├── town/LEARNINGS.md        # Durable cross-project lessons
│   └── agent-memory-db/         # Shared LanceDB (gitignored)
├── scripts/
│   ├── cli/                     # Entrypoints: bootstrap, doctor, sync, guard, start, verify, ...
│   ├── lib/                     # Shared modules (config, paths, guardrails, memory, learning)
│   ├── adapters/                # Runtime adapters
│   └── nvidia/                  # NVIDIA proxy server
├── sessions/                    # Transcripts, state, handoffs (gitignored)
└── temp/                        # Ephemeral artifacts (gitignored)
    ├── plans/, tasks/, reports/, responses/, device-status.json
```

---

## MCP Servers (from `mcp/mcp.json`)

| Server | Transport | Purpose |
|--------|-----------|---------|
| `agent-memory` | stdio | Shared LanceDB at `memory/agent-memory-db` |
| `context7` | HTTP | Up-to-date library docs (`https://mcp.context7.com/mcp`) |
| `caveman` | stdio | Ultra-compressed token-economy encoding |
| `agent-browser` | stdio | Browser automation via `agent-browser mcp --tools core` |

---

## Core Skills (from `skills/`)

Load `token-economy` every task. Add 1–2 matching skills (≤3 total).

| Skill | Use When |
|-------|----------|
| `token-economy` | **Always** — low-token discipline, graphify-first, caveman ultra |
| `graphify` | Codebase structure queries, relationships, affected files |
| `agent-browser` | Browser automation, snapshots, clicks, forms, screenshots |
| `ascii-art` | Terminal banners, cards, clean tables, bars, and sparklines (`bun run ascii`) |
| `herdr-master` / `town-dispatch` | Delegation via `hc` with structured briefs |
| `town-auto` | Autonomous Master execution loops |
| `multi-agent-fanout` | Parallel research (consent-gated) |
| `code-review` / `red-team` / `council` | Critique, audit, tradeoff analysis |
| `root-cause-analysis` | Incidents, regressions (Five Whys, fault tree) |
| `self-learning` | Capture/reuse durable lessons |
| `asd-ste100` | Technical prose parsing without ambiguity |
| `scout-quickstart` | Read-only pane onboarding |
| `profile` | Personal/DA identity preferences |
| `egm-lite` / `egm-brainstorm` / `egm-review` | Lightweight design/critique gates |

> Full catalog: `bun scripts/cli/guard.ts boot`

---

## Key Workflows

### 1. Task Dispatch (Master → Worker)
```bash
# Master checks live panes first
hc ls --table

# Writes brief to temp/tasks/<id>-<role>.md
# Sends via hc send <pane> "<brief>"
# Worker writes report to temp/reports/<id>-<role>.md
# Signals: hc send <master> "DONE <id>-<role>" or "ASSIST ..."
```

### 2. Graph-First Development
```bash
# Build/update graph
bun run graph

# Query before reading files
bunx graphify query "find all MCP server configs"
bunx graphify affected --file scripts/cli/doctor.ts
```

### 3. Memory & Learning
```bash
# Recall project memory on start
agent-memory recall project:my-project

# Store decisions/fixes after work
agent-memory store --project my-project --type decision "Chose X because Y"
```

### 4. Health & Recovery
```bash
bun scripts/cli/bootstrap.ts      # First-time setup / repair
bun scripts/cli/sync-configs.ts --check  # Verify config sync
bun scripts/cli/doctor.ts         # Refresh device & role status
```

---

## Guardrails (Enforced)

1. **Config Gate** — No multi-agent work until `roles` configured
2. **Single Writer** — One writer per git worktree
3. **Memory Write-Gate** — Only `master`/`ops` write `memory/`
4. **Temp Artifacts** — All ephemeral files in `temp/` (dated paths)
5. **Response Logging** — User replies → `temp/responses/dd-mm-yyyy/hh-mm-ss-<title>.md`
6. **Device Check** — Skip unavailable harnesses via `hc ls` / `device-status.json`
7. **Scan Hygiene** — Exclude `.git/`, `node_modules/`, `build/`, `dist/`, `.venv/`, etc. by default
8. **Graph Refresh** — Subagent-only writes after source edits
9. **Graphify Agent-Only** — Never mention in user-facing docs
10. **Token Economy** — Load `token-economy`; no unauthorized fanout
11. **Graph-First** — Query `graphify-out/graph.json` before reading files
12. **Reuse-First** — Check `hc ls` before spawn; record `Reuse:` or `New spawn:`
13. **Plan-Mode `temp/` Exception** — `temp/` writable even in read-only mode
14. **Caveman Ultra Default** — Telegraphic fragments in agent chat/handoffs
15. **Size Cap + ASD-STE100** — Compact instructions; hard line caps
16. **Herdr-First** — Load `herdr-master` skill before `hc` delegation
17. **Fire-and-Forget + Callback** — Workers must signal `DONE`/`ASSIST`

> Full details: `town/RULES.md`

---

## NVIDIA Proxy (Optional)

```bash
bun run proxy          # Start proxy via scripts/cli/nvidia-proxy-ctl.ts
bun run proxy --stop   # Stop
bun run proxy --logs   # View logs
```

Model configurable via `.personal/local.config.json` → `personalization.nvidiaModel`.

---

## Contributing

1. Fork & clone
2. Run `bun scripts/cli/bootstrap.ts` and `bun scripts/cli/doctor.ts`
3. Make changes within role boundaries (see `AGENTS.md`)
4. Run verification: `bun run test`, `bun run typecheck`, `bun run sync --check`
5. Open PR with conventional commits

---

## License

[MIT License](./LICENSE)

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for third-party attributions.

---

## Links

- **Herdr:** https://herdr.dev
- **agent-browser:** https://agent-browser.dev
- **Context7:** https://context7.com
- **caveman:** https://github.com/anthropics/caveman
- **Spec Kit (`specify`):** https://github.com/github/spec-kit
- **Lavish Editor (`lavish-axi`):** https://github.com/kunchenguid/lavish-axi