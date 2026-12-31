#!/usr/bin/env bash
# Run, build, version and publish Git Board. Without a command it shows a menu. For the list: ./board.sh help
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22.18 or newer is needed. Get it from https://nodejs.org" >&2
  exit 1
fi
exec node "$(dirname -- "${BASH_SOURCE[0]}")/scripts/board.mts" "$@"
