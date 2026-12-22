# AI Town Installation Guide

Platform-verified installation commands from each tool's official source. Run `bun scripts/cli/doctor.ts` after installing to verify detection and setup.

## 1. Core Requirements (Required)

| Tool | Windows (PowerShell / WinGet) | macOS / Linux | Official Origin |
| :--- | :--- | :--- | :--- |
| **Bun** | `powershell -c "irm bun.sh/install.ps1 \| iex"` | `curl -fsSL https://bun.com/install \| bash` | [bun.sh/docs/installation](https://bun.sh/docs/installation) |
| **Git** | `winget install Git.Git` | `brew install git` / `sudo apt install git` | [git-scm.com/downloads](https://git-scm.com/downloads) |

## 2. Runtime & Optional Core CLIs

| Tool | Purpose | Windows | macOS / Linux | Official Origin |
| :--- | :--- | :--- | :--- | :--- |
| **Herdr (`herdr` / `hc`)** | Terminal workspace & multi-agent pane orchestration (falls back to shell if absent) | Download installer from `herdr.dev` | Download installer from `herdr.dev` | [herdr.dev](https://herdr.dev) |
| **Node.js & npx** | Required for `npm`-based harnesses and installing `agent-browser` | `winget install OpenJS.NodeJS.LTS` | `brew install node` or `nvm install --lts` | [nodejs.org](https://nodejs.org) |
| **RTK (`rtk`)** | Optional CLI output compression (`rtk init -g` to register hooks) | `winget install rtk-ai.rtk` | `brew install rtk` | [github.com/rtk-ai/rtk](https://github.com/rtk-ai/rtk) |

## 3. Supported AI Harnesses (Install >= 1)

AI Town has zero lock-in: install any harness you want as `master` (Coordinator/Lead) and optional workers (`builder`, `scout`, `ops`).

| Harness | Role / Notes | Windows | macOS / Linux | Official Origin |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code (`claude`)** | Terminal agent (`npm` install is deprecated) | `irm https://claude.ai/install.ps1 \| iex` or `winget install Anthropic.ClaudeCode` | `curl -fsSL https://claude.ai/install.sh \| bash` or `brew install --cask claude-code` | [code.claude.com/docs/en/setup](https://code.claude.com/docs/en/setup) |
| **OpenCode (`opencode`)** | Open-source terminal/desktop agent | `npm i -g opencode-ai` or standalone binary from `opencode.ai` | `curl -fsSL https://opencode.ai/v2/install \| bash` or `brew install anomalyco/tap/opencode` | [opencode.ai/docs](https://opencode.ai/docs) |
| **Pi (`pi`)** | Minimal extensible harness (`@earendil-works/pi-coding-agent`) | `npm install -g @earendil-works/pi-coding-agent` | `npm install -g @earendil-works/pi-coding-agent` | [pi.dev](https://pi.dev) |
| **Kilo CLI (`kilo`)** | Open-source coding CLI (`@kilocode/cli`) | `npm install -g @kilocode/cli` | `npm install -g @kilocode/cli` | [github.com/Kilo-Org/kilocode](https://github.com/Kilo-Org/kilocode) |
| **Hermes (`hermes`)** | Native Windows & POSIX agent + gateway | `iex (irm https://hermes-agent.nousresearch.com/install.ps1)` | `curl -fsSL https://hermes-agent.nousresearch.com/install.sh \| bash` | [github.com/NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) |
| **Kiro (`kiro`)** | AWS Kiro CLI & IDE | See Kiro installation docs | See Kiro installation docs | [kiro.dev/docs/getting-started/installation](https://kiro.dev/docs/getting-started/installation/) |
| **Antigravity (`agy`)** | Google Antigravity IDE / CLI | Install Antigravity desktop/CLI | Install Antigravity desktop/CLI | — |

## 4. MCP Servers (`mcp/mcp.json`)

- **`agent-memory-mcp`**: Shared LanceDB memory server (`MEMORY_DB_PATH={{AI_TOWN_ROOT}}/memory/agent-memory-db`). Ensure `agent-memory-mcp` is on `PATH`.
- **agent-browser**: Browser automation CLI and MCP server (`agent-browser mcp`, core tools). Install globally with `npm install -g agent-browser`, run `agent-browser install` for Chrome, and confirm `agent-browser doctor` passes. The town template wires it into `mcp/mcp.json` as `agent-browser` -> `agent-browser mcp --tools core`.
- **Context7**: Remote HTTP MCP (`https://mcp.context7.com/mcp`) — no local install required.

## 5. Optional Spec-Driven Development CLI

| Tool | Purpose | Windows | macOS / Linux | Official Origin |
| :--- | :--- | :--- | :--- | :--- |
| **Spec Kit (`specify`)** | Spec-Driven Development workflow (optional - requires `uv` first) | `uv tool install specify-cli` | `uv tool install specify-cli` | [github.com/github/spec-kit](https://github.com/github/spec-kit) |

## 6. Post-Install Setup & Verification

```sh
bun scripts/cli/bootstrap.ts
bun scripts/cli/sync-configs.ts
bun scripts/cli/doctor.ts
git config core.hooksPath .githooks
```

- Re-check specific declined tools later with `bun scripts/cli/doctor.ts --undecline <name>`.
- For non-interactive master selection: `bun scripts/cli/bootstrap.ts --master <harness>`.
