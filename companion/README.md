# VULNAI Local Companion API (unified bridge)

The existing companion routes are loaded into `backend/magnitude_bridge.py`, so provider discovery and Hugging Face requests share the same loopback FastAPI process as Magnitude and OpenCode. Do not start a second companion process on port 8765.

## Start the complete local environment

```bash
./scripts/start-vulnai.sh
./scripts/stop-vulnai.sh
```

`companion/main.py` is retained as the source for existing provider API handlers and can still be run separately for isolated development, but the normal VULNAI workflow uses the unified bridge.

## Existing provider routes

- **Ollama (Alpaca-compatible)**: `http://127.0.0.1:11434` (`GET /api/tags`, `POST /api/chat`)
- **Custom OpenAI-Compatible Engines**: LM Studio, llama.cpp server, vLLM (loopback URLs only by default)
- **Magnitude**: `http://127.0.0.1:10100` (`GET /health`, `GET /inference/v1/models`, `POST /inference/v1/chat/completions`); served by the bridge-specific Magnitude handlers.
- **OpenCode**: `http://127.0.0.1:4096` (authenticated server health, read-only investigation, response retrieval, explicit permission responses).

## Security Notes

- Binds strictly to `127.0.0.1` loopback by default.
- Enforces an explicit CORS origin allowlist (`VULNAI_ALLOWED_ORIGINS`).
- Keeps optional `HF_TOKEN` strictly in server-side environment variables and never logs API keys.
- Does not download or execute arbitrary repository code.
