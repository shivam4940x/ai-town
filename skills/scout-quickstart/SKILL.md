---
name: scout-quickstart
description: Use when you are a scout, reviewer, or read-only pane and need a one-page quick start: scope, allowed commands, temp/report rules, and handoff format.
---

# Scout Quick Start

You are a scout or reviewer. You are read-only unless the brief explicitly grants a
graph refresh write. Follow the brief first; this page only fills gaps.

## Preflight

1. Run `hc ls --table` and check `temp/device-status.json` for live panes and harness health.
2. Read the brief `temp/tasks/<id>-<role>.md`. It owns scope, report path, and any exceptions.
3. Update the brief Status line to `running` before you start, and to `done` or `blocked` when finished.

## Allowed

- Read-only searches and reads: `rg`, `git status/diff/log`, targeted file reads, `graphify query/path/explain` when `graphify-out/graph.json` exists.
- Context7 for library/API documentation. Use it for docs, not for driving a page.
- Read-only inspection commands. Name the exact path and reason before touching any generated, cached, or dependency directory; get explicit human permission first.
- Write only your own report at `temp/reports/<id>-<role>.md` and your brief Status line.

## Not allowed

- No repo edits, commits, pushes, or branch changes.
- No writes to `memory/`, `configs/`, `mcp/`, or `skills/`. Only master/ops write memory.
- No new spawns, subagents, or second harness for the same task.
- No secrets, `.env` values, auth files, keys, or credentials in reports or chat.
- No graph writes unless the brief is an explicit Graph Refresh brief.
- No browser automation on logins, payments, or account changes without explicit user approval.

## Method

- Use the graph first when it exists; read files only for exact lines or empty query results.
- Report evidence: path, line, command, or URL. Mark unknowns and what you did not check.
- Keep the report ≤ 40 lines unless the brief allows more. Bullets, not prose essays.
- Propose a learning only when there is a verified cause and a concrete prevention step.

## Report

`temp/reports/<id>-<role>.md` with: Findings, Files Referenced, Blockers/Risks,
Verification (commands and results), and an optional Learning Proposal.

## Handoff

- Success: `hc send <master-pane> "DONE <id>-<role> <report path>"`.
- Blocked after 2 attempts: write `## Assistance Request` in the report, then send
  `hc send <master-pane> "ASSIST <id>-<role>: <blocker>"`.
- Never claim done without the report path and the verification result.