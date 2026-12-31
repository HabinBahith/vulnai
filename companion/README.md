# VULNAI Local Companion Service

Use `backend/magnitude_bridge.py` as the primary local FastAPI backend coordinating:

- **Magnitude** (primary local AI inference engine): `http://127.0.0.1:10100` (`GET /health`, `GET /inference/v1/models`, `POST /inference/v1/chat/completions`)
- **OpenCode** (optional local AI coding agent): `http://127.0.0.1:4096` (`opencode serve --hostname 127.0.0.1 --port 4096`)
- **Security Scanners**: Semgrep, Gitleaks, Trivy, Bandit

## Quick Start

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.magnitude_bridge:app --host 127.0.0.1 --port 8765
```

## Security Notes

- Binds strictly to `127.0.0.1` loopback.
- Enforces an explicit CORS origin allowlist (`VULNAI_ALLOWED_ORIGINS`, never wildcard `*`).
- Keeps optional `HF_TOKEN` strictly in server-side environment variables.
- Never silently approves OpenCode permission requests or auto-modifies uploaded projects.
