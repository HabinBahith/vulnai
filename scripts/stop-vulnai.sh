#!/usr/bin/env bash
set -u

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PID_DIR="$ROOT/.local/vulnai/pids"

stop_owned() {
  local name="$1" marker="$2"
  local pid_file="$PID_DIR/$name.pid"
  [[ -f "$pid_file" ]] || return 0

  local pid expected_start actual_start args
  pid="$(sed -n '1p' "$pid_file")"
  expected_start="$(sed -n '2p' "$pid_file")"
  if [[ ! "$pid" =~ ^[0-9]+$ ]] || ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$pid_file"
    return 0
  fi

  actual_start="$(ps -p "$pid" -o lstart= 2>/dev/null | sed 's/^[[:space:]]*//')"
  args="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  if [[ -z "$expected_start" || "$actual_start" != "$expected_start" || "$args" != *"$marker"* ]]; then
    printf 'Not stopping %s: PID %s no longer matches the VULNAI process record.\n' "$name" "$pid"
    rm -f "$pid_file"
    return 0
  fi

  kill -TERM "$pid"
  for _ in $(seq 1 10); do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f "$pid_file"
      printf 'Stopped VULNAI-managed %s (PID %s).\n' "$name" "$pid"
      return 0
    fi
    sleep 1
  done
  printf '%s (PID %s) did not exit after SIGTERM; leaving it running.\n' "$name" "$pid" >&2
}

stop_owned frontend 'server.ts'
stop_owned bridge 'backend.magnitude_bridge'
stop_owned opencode 'opencode serve'
