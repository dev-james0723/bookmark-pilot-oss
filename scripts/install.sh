#!/usr/bin/env bash
set -euo pipefail

# Bookmark Pilot Open Source Edition — Reproducible Local-First Installer
# Idempotent, non-destructive, zero sudo required.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MODE="${1:---preview}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>=22 <26) is required. Install Node.js first." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ] || [ "$NODE_MAJOR" -ge 26 ]; then
  echo "Warning: Node.js v$NODE_MAJOR detected; tested range is >=22 <26." >&2
fi

case "$MODE" in
  --preview|--repair|--upgrade|--backup|--export|--rollback|--uninstall)
    exec node "$SCRIPT_DIR/setup-wizard.mjs" "$MODE" "${@:2}"
    ;;
  --install|--apply)
    node "$SCRIPT_DIR/setup-wizard.mjs" --apply "${@:2}"
    if [ ! -d "$REPO_ROOT/node_modules" ]; then
      (cd "$REPO_ROOT" && npm ci --no-audit --no-fund)
    fi
    echo "Bookmark Pilot ready. Start locally with: npm run dev"
    ;;
  *)
    echo "Usage: $0 [--preview|--install|--repair|--upgrade|--backup|--export|--rollback|--uninstall] [--json]" >&2
    exit 1
    ;;
esac
