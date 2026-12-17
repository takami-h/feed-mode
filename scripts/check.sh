#!/usr/bin/env bash
# Every check that decides whether a change passes. CI runs this on each PR.
# Works from a fresh clone: installs dependencies when node_modules is missing.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund
fi

run() {
  echo "==> $*"
  "$@"
}

run npm run -s typecheck
run npm run -s lint
run npm run -s format:check
run npm test -s
run npm run -s build

echo "==> all checks passed"
