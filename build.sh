#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")"

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js and npm are required." >&2
  exit 1
fi

if [ ! -f "node_modules/terser/package.json" ] || [ ! -f "node_modules/clean-css/package.json" ]; then
  echo "Installing build tools..."
  npm ci
fi

npm run build
