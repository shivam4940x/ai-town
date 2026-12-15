---
name: agent-communication
description: Peer-to-peer help, 2-strike escalation, and safe temp writes for AI Town agents. Use when an agent needs help, hits a blocker, or is about to retry a failing action.
---

# Agent Communication & Help

Use this when an agent needs another agent's context, a permission/tool decision, or is about to retry a failing action. It complements `town-dispatch` and `town-auto`.

## 1. Know who to ask

- Self pane: `HC_TERMINAL_ID`.
- Live peers/master: `hc ls --table` (or `hc ls --json`). The brief should name the Master pane; if it does not, ask the Master.
- Use a peer for context, a technical suggestion, or a second pair of eyes. Use Master for permissions, scope, secrets, or decisions only the owner can make.
- Keep one writer per git tree. A2A messages are not user responses and must not be written to `temp/responses/`.

## 2. Safe temp writes (fixes missing-dir loops)

- Before writing any `temp/...` path, create the parent directory or use the helper:
  `bun scripts/cli/write-temp.ts --path temp/responses/12-12-2026/12-00-00-title.md` with `--content` or stdin.
  It creates parent directories and writes atomically.
  For user replies: `bun scripts/cli/write-temp.ts --response --title "<title>"` with `--content` or stdin.
- A missing parent directory is not a blocker: create it once and retry once. Do not loop.
- If the write still fails (permission, invalid path, disk), stop. Write/ask with `ask-help`; never retry blindly.

## 3. Two-strike help protocol

1. Attempt the action. Inspect the exact error, path, and exit code.
2. Self-heal only obvious local setup (missing parent directory, missing local temp file) once; retry once. This is not a failed attempt.
3. After 2 failed attempts on the same blocker, or immediately for missing permission/tool/MCP/ambiguous spec, stop. Do not keep retrying.
4. Write a durable request:
   `bun scripts/cli/ask-help.ts --to <pane> --task <id> --error "<exact>" --tried "attempt 1|attempt 2" --need "<what you need>" --fallback "<safe next step>"`
   It writes `temp/help/<time>-<task>-<target>.md` and sends `hc send <pane>` with an ASSIST line.
5. If `hc send` fails, the help file is the record. Send once manually or leave it for master polling; do not loop.
6. Master/peer replies. For task blockers, resolve with `bun scripts/cli/town-loop.ts resolve --id <id> --note "<what unblocked it>"`.

## 4. Message templates

Peer question:
`Question <task-id>: <specific question> | context: <paths> | need: <answer/action> | reply here or in temp/help/...`

Master/peer escalation:
`ASSIST <task-id>: <one-line blocker> | help: temp/help/... | tried: ... | need: ...`

Keep messages short, path-cited, and free of secrets/keys.

## 5. Boundaries

- No A2A in `temp/responses/`; user-facing responses only there.
- No secrets or credentials in help files or messages; redact.
- One task per worker. If blocked, do not start a parallel retry loop.
- If no peer/master is reachable, leave the durable help file and continue with the safest fallback or report blocked; do not spin.