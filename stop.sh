#!/bin/bash
# Stop Ship Mode.
#
# Order matters: the main process respawns its GPU and network helpers, so killing
# helpers first accomplishes nothing at all. Main first, then sweep the orphans.
# Logged hours are flushed on will-quit, and again every minute regardless, so
# nothing is lost either way.
cd "$(dirname "$0")"
HERE="$(pwd)"

main_pids() {
  pgrep -f "Electron.app/Contents/MacOS/Electron" 2>/dev/null | while read -r pid; do
    if ps -o command= -p "$pid" 2>/dev/null | grep -qF "$HERE" &&
       ! ps -o command= -p "$pid" 2>/dev/null | grep -q -- "--type="; then
      echo "$pid"
    fi
  done
}

helper_pids() {
  pgrep -f "Electron Helper" 2>/dev/null | while read -r pid; do
    ppid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
    [ -n "$ppid" ] && ps -p "$ppid" >/dev/null 2>&1 || echo "$pid"
  done
}

pids=$(main_pids)
if [ -z "$pids" ]; then
  echo "not running."
else
  echo "stopping main process: $pids"
  # shellcheck disable=SC2086
  kill $pids 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 0.3
    [ -z "$(main_pids)" ] && break
  done
  # shellcheck disable=SC2086
  [ -n "$(main_pids)" ] && kill -9 $(main_pids) 2>/dev/null || true
fi

orphans=$(helper_pids)
if [ -n "$orphans" ]; then
  echo "sweeping orphaned helpers: $orphans"
  # shellcheck disable=SC2086
  kill -9 $orphans 2>/dev/null || true
fi

echo "stopped."
