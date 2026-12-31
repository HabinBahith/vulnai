#!/usr/bin/env bash
set -u

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="$ROOT/.local/vulnai"
MAGNITUDE_URL="${MAGNITUDE_URL:-http://127.0.0.1:10100}"
OPENCODE_URL="${OPENCODE_URL:-http://127.0.0.1:4096}"
BRIDGE_URL="${VULNAI_BRIDGE_URL:-http://127.0.0.1:8765}"
FRONTEND_URL="${VULNAI_FRONTEND_URL:-http://127.0.0.1:3000}"
FAILED=0

status() {
  local label="$1" url="$2"
  if curl --silent --fail --max-time 4 "$url" >/dev/null; then
    printf '[ONLINE ] %s\n' "$label"
  else
    printf '[OFFLINE] %s (%s)\n' "$label" "$url"
    FAILED=1
  fi
}

opencode_status() {
  local password_file="$STATE_DIR/opencode.password" result
  if [[ -n "${OPENCODE_PASSWORD:-}${OPENCODE_SERVER_PASSWORD:-}" ]]; then
    local password="${OPENCODE_PASSWORD:-$OPENCODE_SERVER_PASSWORD}"
    result="$(curl --config <(printf 'user = "opencode:%s"\n' "$password") --silent --fail --max-time 4 "$OPENCODE_URL/api/info" 2>/dev/null || true)"
  elif [[ -s "$password_file" ]]; then
    local password
    IFS= read -r password <"$password_file"
    result="$(curl --config <(printf 'user = "opencode:%s"\n' "$password") --silent --fail --max-time 4 "$OPENCODE_URL/api/info" 2>/dev/null || true)"
  else
    result="$(curl --silent --fail --max-time 4 "$OPENCODE_URL/api/info" 2>/dev/null || true)"
  fi
  if [[ -n "$result" ]]; then
    local version
    version="$(printf '%s' "$result" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("version", "unknown") if isinstance(d,dict) else "unknown")' 2>/dev/null || printf 'unknown')"
    printf '[ONLINE ] OpenCode API (version %s)\n' "$version"
  else
    printf '[OFFLINE] OpenCode API (%s/api/info; authenticated with local VULNAI credentials when available)\n' "$OPENCODE_URL"
    FAILED=1
  fi
}

printf 'VULNAI local service status\n'
status 'Magnitude health' "$MAGNITUDE_URL/health"
if models="$(curl --silent --fail --max-time 8 "$MAGNITUDE_URL/inference/v1/models" 2>/dev/null)"; then
  printf '[ONLINE ] Magnitude model discovery\n'
  printf '%s' "$models" | python3 -c '
import json,sys
data=json.load(sys.stdin)
models=data.get("data",[]) if isinstance(data,dict) else []
print("         " + str(len(models)) + " model(s) discovered")
for model in models:
    if isinstance(model,dict) and isinstance(model.get("id"),str):
        print("         - " + str(model.get("name") or model["id"]) + " [" + model["id"] + "]")
' 2>/dev/null || printf '         Could not parse Magnitude model list.\n'
else
  printf '[OFFLINE] Magnitude model discovery\n'
  FAILED=1
fi

status 'VULNAI FastAPI bridge' "$BRIDGE_URL/api/health"
opencode_status
status 'VULNAI website' "$FRONTEND_URL/"

exit "$FAILED"
