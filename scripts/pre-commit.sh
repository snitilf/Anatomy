#!/bin/sh
# The pre-commit hook: the fast checks only. CI stays the gate.
# Runs the type check, the linter, and the unit tests that import a staged file.
set -e
npm run --silent typecheck
npm run --silent lint
staged=$(git diff --cached --name-only --diff-filter=ACMR | grep -E '\.(ts|tsx)$' | grep -v '^e2e/' || true)
if [ -n "$staged" ]; then
  # shellcheck disable=SC2086
  npx vitest related --run --passWithNoTests $staged
fi
