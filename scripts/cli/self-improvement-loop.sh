#!/usr/bin/env bash
# AI Town self-improvement loop (usable script)
#
# Replaces the old scheduled cron job. Run this manually whenever you want a
# fire, for example:
#
#   ./scripts/cli/self-improvement-loop.sh
#   ./scripts/cli/self-improvement-loop.sh --loop 15m
#
# What it does
#   * Runs the town health gates: typecheck, project-context tests, config
#     check, and conflict scan.
#   * On a healthy day, resets the failure counter and is ready for the next
#     learning capture step.
#   * On a failed gate it increments the day's attempt count. After 3 failed
#       attempts it marks the day finished and stops learning capture.
#   * The state file (temp/improvement-loop-state.txt) remembers the day,
#     failures, and the next retry time so you can run the script on your own
#     schedule without losing the "retry after an hour" policy.
#
# Exit codes
#   0 - healthy (or already finished for the day)
#   1 - one or more gates failed; attempt recorded but day not yet full
#   2 - attempt limit reached; stopped for the day
#
# Usage
#   ./scripts/cli/self-improvement-loop.sh
#   ./scripts/cli/self-improvement-loop.sh --loop 15m
#   ./scripts/cli/self-improvement-loop.sh --dry-run

set -u

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || {
  echo "ERROR: cannot locate ai-town root" >&2
  exit 1
}
ROOT="$(pwd)"
STATE="$ROOT/temp/improvement-loop-state.txt"
MAX_ATTEMPTS=3
DRY_RUN=0
LOOP_INTERVAL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --loop)
      shift
      LOOP_INTERVAL="${1:-}"
      ;;
    *)
      echo "Unknown argument: $1" >&2
      echo "Usage: $0 [--loop INTERVAL]" >&2
      exit 2
      ;;
  esac
  shift
done

# Load state (if any)
day=""
consecutive_failures=0
attempts_today=0
next_retry_at=""
daily_finished=0

if [[ -f "$STATE" ]]; then
  # shellcheck source=/dev/null
  . "$STATE"
fi

today="$(date +%F)"
now_utc="$(date -u +'%Y-%m-%dT%H:%M:%SZ')"

echo "[improvement-loop] ai-town root: $ROOT"
echo "[improvement-loop] state: day=$today attempts_today=$attempts_today consecutive_failures=$consecutive_failures next_retry_at=$next_retry_at daily_finished=$daily_finished"

if [[ "$daily_finished" == "1" ]]; then
  echo "[improvement-loop] Day already marked finished; stopping."
  exit 0
fi

if [[ "$DRY_RUN" == "1" ]]; then
  echo "[improvement-loop] DRY RUN (no gates executed)."
  exit 0
fi

# Record a fire attempt at the start of this run.
fire_failed=0

run_gate() {
  local gate_name="$1"; shift
  echo "[improvement-loop] Gate: $gate_name"
  if "$@"; then
    echo "[improvement-loop] ok"
  else
    echo "[improvement-loop] FAIL ($gate_name)" >&2
    fire_failed=1
  fi
}

echo "[improvement-loop] Gate: typecheck"
bun run typecheck || fire_failed=1

echo "[improvement-loop] Gate: project-context tests"
bun test tests/project-context.test.ts || fire_failed=1

echo "[improvement-loop] Gate: config check"
bun run check || fire_failed=1

echo "[improvement-loop] Gate: conflict scan"
bun scripts/cli/scan-conflicts.ts --json || fire_failed=1

if [[ "$fire_failed" -eq 1 ]]; then
  attempts_today=$((attempts_today + 1))
  echo "[improvement-loop] GATE FAILURE. Attempt $attempts_today of $MAX_ATTEMPTS"

  if [[ "$attempts_today" -ge "$MAX_ATTEMPTS" ]]; then
    daily_finished=1
    echo "[improvement-loop] 3 failed attempts. Leaving the day."
  else
    next_retry_at="$(date -u -d "+1 hour" +'%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date -v+1H +'%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo 'unknown')"
    echo "[improvement-loop] Next retry at $next_retry_at"
  fi
else
  attempts_today=0
  consecutive_failures=0
  echo "[improvement-loop] All health gates passed."
fi

# Persist state (keep the day/attempt/next-retry info durable).
{
  echo "day=$today"
  echo "consecutive_failures=$consecutive_failures"
  echo "attempts_today=$attempts_today"
  echo "next_retry_at=$next_retry_at"
  echo "daily_finished=$daily_finished"
} > "$STATE"

if [[ "$fire_failed" -eq 1 ]] && [[ "$attempts_today" -ge "$MAX_ATTEMPTS" ]]; then
  exit 2
elif [[ "$fire_failed" -eq 1 ]]; then
  exit 1
fi

# Learning capture / recall: only after the health gates pass. Both steps are
# advisory - they never turn a healthy day into a failed one.
if [[ "$fire_failed" -eq 0 ]]; then
  echo "[improvement-loop] Learning review (proposals only; master/ops apply)"
  bun scripts/cli/learning.ts review || echo "[improvement-loop] WARN: learning review failed" >&2
  echo "[improvement-loop] Refresh learning graph"
  bun scripts/cli/memory-graph.ts build || echo "[improvement-loop] WARN: graph build failed" >&2
fi

exit 0
