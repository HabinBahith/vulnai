#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$ROOT/.local/vulnai"
LOG_DIR="$STATE_DIR/logs"
PID_DIR="$STATE_DIR/pids"
BACKEND_ENV="$ROOT/backend/.env"
VENV="$ROOT/backend/.venv"
MAGNITUDE_URL="${MAGNITUDE_URL:-http://127.0.0.1:10100}"
OPENCODE_URL="${OPENCODE_URL:-http://127.0.0.1:4096}"
BRIDGE_URL="${VULNAI_BRIDGE_URL:-http://127.0.0.1:8765}"
FRONTEND_URL="${VULNAI_FRONTEND_URL:-http://127.0.0.1:3000}"
OPENCODE_PASSWORD_FILE="$STATE_DIR/opencode.password"

mkdir -p "$LOG_DIR" "$PID_DIR"
chmod 700 "$STATE_DIR" "$LOG_DIR" "$PID_DIR"

for cmd in python3 node npm curl ss; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'Missing required command: %s\n' "$cmd" >&2
    exit 1
  fi
done

if [[ ! -f "$BACKEND_ENV" ]]; then
  cp "$ROOT/backend/.env.example" "$BACKEND_ENV"
  chmod 600 "$BACKEND_ENV"
  printf 'Created backend/.env from its example (existing files are never overwritten).\n'
fi

if [[ -n "${OPENCODE_PASSWORD:-}" ]]; then
  export OPENCODE_PASSWORD
elif [[ -n "${OPENCODE_SERVER_PASSWORD:-}" ]]; then
  OPENCODE_PASSWORD="$OPENCODE_SERVER_PASSWORD"
  export OPENCODE_PASSWORD
else
  if [[ ! -s "$OPENCODE_PASSWORD_FILE" ]]; then
    python3 -c 'import secrets; print(secrets.token_urlsafe(36))' >"$OPENCODE_PASSWORD_FILE"
  fi
  chmod 600 "$OPENCODE_PASSWORD_FILE"
  IFS= read -r OPENCODE_PASSWORD <"$OPENCODE_PASSWORD_FILE"
  export OPENCODE_PASSWORD
fi
if [[ -z "$OPENCODE_PASSWORD" ]]; then
  printf 'The local OpenCode password file is empty: %s\n' "$OPENCODE_PASSWORD_FILE" >&2
  exit 1
fi

port_listening() {
  ss -ltnH "sport = :$1" 2>/dev/null | grep -q .
}

wait_for_url() {
  local url="$1"
  local attempt
  for attempt in $(seq 1 30); do
    if curl --silent --fail --max-time 2 "$url" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

opencode_curl() {
  curl --config <(printf 'user = "opencode:%s"\n' "$OPENCODE_PASSWORD") "$@"
}

process_matches() {
  local name="$1" pid="$2" marker="$3"
  [[ -f "$PID_DIR/$name.pid" ]] || return 1
  [[ "$(cat "$PID_DIR/$name.pid")" == "$pid" ]] || return 1
  local expected_start actual_start args
  expected_start="$(sed -n '2p' "$PID_DIR/$name.pid")"
  actual_start="$(ps -p "$pid" -o lstart= 2>/dev/null | sed 's/^[[:space:]]*//')"
  args="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  [[ -n "$expected_start" && "$actual_start" == "$expected_start" && "$args" == *"$marker"* ]]
}

start_owned() {
  local name="$1" marker="$2"
  shift 2
  local pid_file="$PID_DIR/$name.pid"
  if [[ -f "$pid_file" ]]; then
    local old_pid
    old_pid="$(head -n 1 "$pid_file")"
    if [[ "$old_pid" =~ ^[0-9]+$ ]] && process_matches "$name" "$old_pid" "$marker"; then
      printf '%s is already running under VULNAI (PID %s).\n' "$name" "$old_pid"
      return 0
    fi
    rm -f "$pid_file"
  fi

  nohup "$@" >>"$LOG_DIR/$name.log" 2>&1 </dev/null &
  local pid=$!
  sleep 1
  if ! kill -0 "$pid" 2>/dev/null; then
    printf '%s failed to start. See %s\n' "$name" "$LOG_DIR/$name.log" >&2
    return 1
  fi
  {
    printf '%s\n' "$pid"
    ps -p "$pid" -o lstart= | sed 's/^[[:space:]]*//'
  } >"$pid_file"
  chmod 600 "$pid_file"
  printf 'Started %s (PID %s); log: %s\n' "$name" "$pid" "$LOG_DIR/$name.log"
}

printf '\n[VULNAI] Checking Magnitude at %s\n' "$MAGNITUDE_URL"
if curl --silent --fail --max-time 3 "$MAGNITUDE_URL/health" >/dev/null; then
  printf 'Magnitude health: online\n'
  if models_json="$(curl --silent --fail --show-error --max-time 10 "$MAGNITUDE_URL/inference/v1/models" 2>/dev/null)"; then
    printf '%s' "$models_json" | python3 -c '
import json, sys
data=json.load(sys.stdin)
models=data.get("data", []) if isinstance(data, dict) else []
for model in models:
    if isinstance(model, dict) and isinstance(model.get("id"), str):
        name = model.get("name") or model["id"]
        print("  - " + str(name) + ": " + model["id"])
if not models:
    print("Magnitude returned no models.")
'
  else
    printf 'Magnitude is reachable but its live model list could not be retrieved.\n'
  fi
else
  printf 'Magnitude: OFFLINE. Start the Magnitude desktop service; VULNAI will not download or install models.\n'
fi

if [[ ! -x "$VENV/bin/python" ]] || ! "$VENV/bin/python" -m pip --version >/dev/null 2>&1; then
  printf '\n[VULNAI] Creating Python virtual environment\n'
  python3 -m venv "$VENV"
fi
if ! "$VENV/bin/python" -c 'import fastapi, httpx, pydantic, dotenv, uvicorn' >/dev/null 2>&1; then
  printf '[VULNAI] Installing missing bridge dependencies from backend/requirements.txt\n'
  "$VENV/bin/python" -m pip install -r "$ROOT/backend/requirements.txt"
fi

if [[ ! -x "$ROOT/node_modules/.bin/tsx" ]]; then
  printf '\n[VULNAI] Installing missing frontend dependencies\n'
  (cd "$ROOT" && npm install --no-audit --no-fund --no-package-lock)
fi

if curl --silent --fail --max-time 2 "$BRIDGE_URL/api/health" >/dev/null; then
  printf 'FastAPI bridge already responds at %s; leaving it untouched.\n' "$BRIDGE_URL"
elif port_listening 8765; then
  printf 'Port 8765 is already occupied by an unrecognized service; refusing to replace it.\n' >&2
  exit 1
else
  (cd "$ROOT" && start_owned bridge 'backend.magnitude_bridge' "$VENV/bin/uvicorn" backend.magnitude_bridge:app --host 127.0.0.1 --port 8765)
  if ! wait_for_url "$BRIDGE_URL/api/health"; then
    printf 'FastAPI bridge did not become healthy. See %s\n' "$LOG_DIR/bridge.log" >&2
    exit 1
  fi
fi

printf '\n[VULNAI] Checking OpenCode at %s\n' "$OPENCODE_URL"
if opencode_curl --silent --fail --max-time 3 "$OPENCODE_URL/api/info" >/dev/null; then
  printf 'OpenCode server: online\n'
elif port_listening 4096; then
  printf 'Port 4096 has a listener, but its OpenCode API/authentication did not validate. Leaving it untouched.\n'
else
  OPENCODE_BIN="$(command -v opencode || true)"
  if [[ -z "$OPENCODE_BIN" ]]; then
    printf 'OpenCode CLI not found; investigation will show Offline until the official CLI is installed.\n'
  else
    VERSION="$("$OPENCODE_BIN" --version 2>&1 || true)"
    HELP="$("$OPENCODE_BIN" --help 2>&1 || true)"
    SERVE_HELP=''
    if [[ "$VERSION" != *opencode-rune* ]] && grep -Eq '(^|[[:space:]])serve([[:space:]]|$)' <<<"$HELP"; then
      SERVE_HELP="$("$OPENCODE_BIN" serve --help 2>&1 || true)"
    fi
    if [[ "$VERSION" == *opencode-rune* ]] || ! grep -Eq '(^|[[:space:]])serve([[:space:]]|$)' <<<"$HELP" || ! grep -Eq -- '--(hostname|port)' <<<"$SERVE_HELP"; then
      printf 'The executable at %s is not the OpenCode agent CLI (reported: %s).\n' "$OPENCODE_BIN" "${VERSION%%$'\n'*}"
      printf 'It will not be launched. Install/use the official OpenCode CLI; Magnitude configuration will remain untouched.\n'
    else
      printf 'Starting OpenCode with loopback binding and VULNAI-managed Basic Auth.\n'
      start_owned opencode 'opencode serve' "$OPENCODE_BIN" serve --hostname 127.0.0.1 --port 4096
      for _ in $(seq 1 30); do
        if opencode_curl --silent --fail --max-time 2 "$OPENCODE_URL/api/info" >/dev/null; then
          break
        fi
        sleep 1
      done
    fi
  fi
fi

if curl --silent --fail --max-time 2 "$FRONTEND_URL/" >/dev/null; then
  printf '\nFrontend already responds at %s; leaving it untouched.\n' "$FRONTEND_URL"
elif port_listening 3000; then
  printf 'Port 3000 is occupied by an unrecognized service; refusing to replace it.\n' >&2
  exit 1
else
  (cd "$ROOT" && start_owned frontend 'server.ts' env -u OPENCODE_PASSWORD -u OPENCODE_SERVER_PASSWORD HOST=127.0.0.1 PORT=3000 "$ROOT/node_modules/.bin/tsx" "$ROOT/server.ts")
  if ! wait_for_url "$FRONTEND_URL/"; then
    printf 'Frontend did not become healthy. See %s\n' "$LOG_DIR/frontend.log" >&2
    exit 1
  fi
fi

printf '\n[VULNAI] Startup summary\n'
"$ROOT/scripts/check-vulnai.sh" || true
printf '\nOpen VULNAI: %s\n' "$FRONTEND_URL"
printf 'Stop VULNAI-managed processes: %s/scripts/stop-vulnai.sh\n' "$ROOT"
