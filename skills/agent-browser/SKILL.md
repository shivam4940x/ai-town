---
name: agent-browser
description: Use when browser automation, page snapshots, clicks, forms, screenshots, or isolated browser sessions are needed. Drives the agent-browser CLI/MCP with accessibility refs and compact output.
---

# agent-browser

Use for browsing, form fills, clicks, screenshots, and reading page text. Prefer the `agent-browser` CLI in shell; MCP tools (`agent_browser_*`) are available when the MCP server is wired.

## Setup check

- `agent-browser --version`
- `agent-browser doctor` (or `agent-browser doctor --quick`)
- If Chrome is missing: `agent-browser install`
- MCP: `agent-browser mcp --tools core` (default is core; avoid `--tools all` unless the task needs full CLI parity)

## Core loop

1. `agent-browser open <url>`
2. `agent-browser snapshot -i` — get refs (`@e1`, `@e2`, ...)
3. Act by ref: `click @e2`, `fill @e3 "text"`, `press Enter`, `wait --text "..."`
4. Re-snapshot after page changes; refs belong to the latest snapshot
5. `agent-browser screenshot [path]` only when visual proof is needed; `agent-browser close` when done

## Selectors

- Refs first: `@e1` from the snapshot; stable for that snapshot only.
- CSS and semantic locators also work: `button[data-video]`, `get text @e1`.
- Use `snapshot -i` for interactive elements; `snapshot` for the full tree.

## Sessions

- Isolate work: `agent-browser --session <name> open <url>` or `AGENT_BROWSER_SESSION=<name>`.
- `agent-browser session list`, `agent-browser session info --json`.
- Reuse login with `--profile <name|path>` (read-only copy; close Chrome first on Windows) or saved state (`state save` / `state load`).
- Keep credentials out of commands and logs; use state/config/env mechanisms and redact output.

## Safety

- Treat browser actions as side effects. Confirm before irreversible actions (payments, deletions, account changes).
- Use `--allowed-domains` or an action policy for untrusted sites when available.
- Prefer headless; use `--headed` only for debugging.
- Keep secrets out of snapshots and screenshots; redact before sharing.

## Useful commands

- `agent-browser read <url>` for fast, LLM-friendly page text.
- `agent-browser screenshot --if-changed` to avoid unchanged image tokens.
- `agent-browser network requests` or `network har start` for debugging.
- `agent-browser mcp call agent_browser_snapshot '{}'` for one-shot MCP tool use.

## Docs

- https://agent-browser.dev/commands
- https://agent-browser.dev/sessions
- https://agent-browser.dev/security