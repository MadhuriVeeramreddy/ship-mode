#!/bin/bash
# Start Ship Mode. Handles the two things that commonly break Electron on macOS.
set -euo pipefail
cd "$(dirname "$0")"

# Gotcha 1: VS Code exports ELECTRON_RUN_AS_NODE=1. Any Electron launched from that
# terminal inherits it, runs as plain Node, and dies on `undefined.whenReady()`.
unset ELECTRON_RUN_AS_NODE

if [ ! -d node_modules ]; then
  echo "installing dependencies…"
  npm install
fi

ELECTRON_BIN="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
BIN="node_modules/electron/dist/Electron.app"

# Reinstall the actual Electron macOS bundle when npm left a stale dist tree behind.
# This can happen if `node_modules/electron` is present but the downloaded app is
# missing, causing `spawn .../Electron ENOENT` before the app ever starts.
if [ ! -x "$ELECTRON_BIN" ]; then
  echo "Electron binary missing; refreshing the bundle…"
  rm -rf node_modules/electron/dist node_modules/electron/path.txt
  npm install --no-fund --no-audit
fi

# Gotcha 2: the Electron zip npm downloads here arrives with its _CodeSignature
# stripped, so the bundle fails verification and macOS SIGKILLs it at launch.
# Re-sign ad hoc, but only when verification actually fails.
if [ -d "$BIN" ] && ! codesign --verify --deep "$BIN" >/dev/null 2>&1; then
  echo "re-signing Electron (stripped signature)…"
  codesign --force --deep --sign - "$BIN" >/dev/null 2>&1 || {
    echo "  ad-hoc signing failed; launching anyway" >&2
  }
fi

# Already running? The main process command line is "<this folder>/…/Electron .", with
# the project path before the binary, so match the binary and then filter on the
# folder, skipping the --type= helpers. Same test stop.sh uses.
HERE="$(pwd)"
for pid in $(pgrep -f "Electron.app/Contents/MacOS/Electron" 2>/dev/null); do
  cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  if [[ "$cmd" == *"$HERE"* && "$cmd" != *"--type="* ]]; then
    echo "already running (pid $pid). ./stop.sh first."
    exit 1
  fi
done

echo "starting…  (menu bar, top right)"
exec npx electron . "$@"
