# VULNAI Local Companion Service

The VULNAI Local Companion Service runs on your own machine (`127.0.0.1:8765`) so the web dashboard can safely inspect locally running AI engines without exposing them to the public internet.

## Quick Start

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8765
```

## Supported Local Engines

- **Ollama (Alpaca-compatible)**: `http://127.0.0.1:11434` (`GET /api/tags`, `POST /api/chat`)
- **Magnitude**: `http://127.0.0.1:10100` (`GET /health`, `GET /inference/v1/models`, `POST /inference/v1/chat/completions`)
- **Custom OpenAI-Compatible Engines**: LM Studio, llama.cpp server, vLLM (loopback URLs only by default)

## Security Notes

- Binds strictly to `127.0.0.1` loopback by default.
- Enforces an explicit CORS origin allowlist (`VULNAI_ALLOWED_ORIGINS`).
- Keeps optional `HF_TOKEN` strictly in server-side environment variables and never logs API keys.
- Does not download or execute arbitrary repository code.
