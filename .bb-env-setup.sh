#!/usr/bin/env bash
set -euo pipefail

# Ensure pnpm/node are discoverable when BB's host daemon runs with a minimal PATH.
if ! command -v pnpm >/dev/null 2>&1; then
  for dir in \
    "$HOME/.local/share/mise/shims" \
    "$HOME/Library/pnpm" \
    "$HOME/.local/share/pnpm" \
    "/opt/homebrew/bin" \
    "/usr/local/bin"; do
    if [ -d "$dir" ]; then
      PATH="$dir:$PATH"
    fi
  done
  export PATH
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "Error: pnpm was not found on PATH. Install pnpm or expose it to the BB host daemon PATH." >&2
  exit 1
fi

pnpm install --frozen-lockfile
