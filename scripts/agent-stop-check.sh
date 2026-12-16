#!/bin/sh
# Claude Code Stop hook (Enforcement table, Agent loop row; plan A12).
# Blocks an agent from finishing while typecheck, lint or affected tests
# fail. Exit 2 sends the output back to the agent.
cd "$(dirname "$0")/.." || exit 0
if [ -z "$(git status --porcelain)" ]; then exit 0; fi
run() {
  if ! output=$("$@" 2>&1); then
    printf '%s failed:\n%s\n' "$*" "$(printf '%s' "$output" | tail -40)" >&2
    exit 2
  fi
}
run pnpm -s typecheck
run pnpm -s lint
run pnpm -s vitest run --changed HEAD --passWithNoTests
if [ -n "$LOCAL_POSTGRES_URL" ]; then run pnpm -s test:concurrency; fi
exit 0
