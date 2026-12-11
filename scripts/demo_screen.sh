#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f dist/index.html ]]; then
  bun run build
fi

bun scripts/demo_screen.ts "${1:-docs/assets/workbench-demo.png}"
