"""
VULNAI Local Companion Service (FastAPI)

Runs locally on loopback (127.0.0.1:8765) to discover and communicate with
local AI inference engines (Ollama, Magnitude, LM Studio, llama.cpp, etc.)
and proxy Hugging Face Hub metadata safely without exposing local services
to the public internet.

Usage:
    pip install -r requirements.txt
    uvicorn main:app --host 127.0.0.1 --port 8765
"""

from __future__ import annotations

import ipaddress
import os
import re
import time
from typing import Any, Literal, Optional
from urllib.parse import quote, urlparse

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DEFAULT_OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
DEFAULT_MAGNITUDE_URL = os.getenv("MAGNITUDE_URL", "http://127.0.0.1:10100").rstrip("/")
HF_BASE_URL = "https://huggingface.co"
HF_TOKEN = os.getenv("HF_TOKEN", "").strip()
TIMEOUT_SECONDS = float(os.getenv("VULNAI_REQUEST_TIMEOUT", "10.0"))
INFERENCE_TIMEOUT_SECONDS = float(os.getenv("VULNAI_INFERENCE_TIMEOUT", "60.0"))

# Strict CORS allowlist for local development & explicitly configured origins
RAW_ALLOWED_ORIGINS = os.getenv(
    "VULNAI_ALLOWED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173",
)
ALLOWED_ORIGINS = [origin.strip() for origin in RAW_ALLOWED_ORIGINS.split(",") if origin.strip()]
MODEL_ID_PATTERN = re.compile(r"^[a-zA-Z0-9._-]+(?:/[a-zA-Z0-9._-]+)?$")

app = FastAPI(
    title="VULNAI Local Companion Service",
    version="1.0.0",
    docs_url="/docs",
    redoc_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


def validate_loopback_url(raw_url: str, allow_lan: bool = False) -> str:
    """Validate that a local inference endpoint uses HTTP/HTTPS and resolves to loopback by default."""
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Endpoint URL must start with http:// or https://")

    host = parsed.hostname.lower()
    if host == "localhost":
        return cleaned

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Only loopback hosts (127.0.0.1, ::1, localhost) are permitted by default.",
        )

    if ip.is_loopback:
        return cleaned
    if allow_lan and ip.is_private and not ip.is_link_local:
        return cleaned

    raise HTTPException(
        status_code=400,
        detail="Remote or non-loopback endpoint rejected for local safety.",
    )


def build_hf_headers() -> dict[str, str]:
    headers = {
        "Accept": "application/json",
        "User-Agent": "VULNAI-Companion/1.0",
    }
    if HF_TOKEN:
        headers["Authorization"] = f"Bearer {HF_TOKEN}"
    return headers


class ProviderTestRequest(BaseModel):
    provider_type: Literal["ollama", "magnitude", "custom"]
    base_url: str
    model_id: Optional[str] = None
    api_key: Optional[str] = None


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(..., min_length=1, max_length=24000)


class InferenceChatRequest(BaseModel):
    provider_type: Literal["ollama", "magnitude", "custom"]
    base_url: str
    model_id: str = Field(..., min_length=1, max_length=200)
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=20)
    api_key: Optional[str] = None
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=512, ge=16, le=4096)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "online",
        "service": "vulnai-local-companion",
        "binding": "127.0.0.1",
        "ollama_default": DEFAULT_OLLAMA_URL,
        "magnitude_default": DEFAULT_MAGNITUDE_URL,
        "system_metrics": collect_system_metrics(),
    }


def collect_system_metrics() -> dict[str, Any]:
    metrics: dict[str, Any] = {
        "ram_used_gb": None,
        "ram_total_gb": None,
        "ram_percent": None,
        "vram_used_gb": None,
        "vram_total_gb": None,
    }
    try:
        import psutil  # type: ignore

        vm = psutil.virtual_memory()
        metrics["ram_used_gb"] = round((vm.total - vm.available) / (1024 ** 3), 2)
        metrics["ram_total_gb"] = round(vm.total / (1024 ** 3), 2)
        metrics["ram_percent"] = round(vm.percent, 1)
    except Exception:
        pass
    return metrics


async def fetch_ollama_models(base_url: str) -> dict[str, Any]:
    url = f"{validate_loopback_url(base_url)}/api/tags"
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            resp = await client.get(url)
        latency_ms = round((time.perf_counter() - started) * 1000, 1)
        resp.raise_for_status()
        payload = resp.json()
        raw_models = payload.get("models", []) if isinstance(payload, dict) else []
        models = []
        for item in raw_models:
            details = item.get("details") or {}
            models.append(
                {
                    "id": item.get("name") or item.get("model"),
                    "name": item.get("name") or item.get("model"),
                    "family": details.get("family"),
                    "parameter_size": details.get("parameter_size"),
                    "quantization_level": details.get("quantization_level"),
                    "format": details.get("format"),
                    "size_bytes": item.get("size"),
                    "modified_at": item.get("modified_at"),
                    "status": "downloaded",
                }
            )
        return {
            "provider": "ollama",
            "display_name": "Ollama (Alpaca-compatible)",
            "associated_client": "Alpaca desktop client (uses Ollama daemon)",
            "base_url": base_url,
            "connected": True,
            "latency_ms": latency_ms,
            "models": models,
            "error": None,
        }
    except Exception as exc:
        return {
            "provider": "ollama",
            "display_name": "Ollama (Alpaca-compatible)",
            "associated_client": "Alpaca desktop client (uses Ollama daemon)",
            "base_url": base_url,
            "connected": False,
            "latency_ms": None,
            "models": [],
            "error": str(exc),
        }


async def fetch_magnitude_models(base_url: str) -> dict[str, Any]:
    safe_base = validate_loopback_url(base_url)
    started = time.perf_counter()
    health_ok = False
    error_message: Optional[str] = None
    models: list[dict[str, Any]] = []
    latency_ms: Optional[float] = None

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            health_resp = await client.get(f"{safe_base}/health")
            health_ok = health_resp.is_success
            models_resp = await client.get(f"{safe_base}/inference/v1/models")
            latency_ms = round((time.perf_counter() - started) * 1000, 1)
            if models_resp.is_success:
                data = models_resp.json()
                raw_list = data.get("data", []) if isinstance(data, dict) else []
                for item in raw_list:
                    mid = item.get("id")
                    if not mid:
                        continue
                    models.append(
                        {
                            "id": mid,
                            "name": mid,
                            "owned_by": item.get("owned_by"),
                            "status": item.get("status") or "discovered",
                        }
                    )
            elif not health_ok:
                error_message = f"Magnitude returned HTTP {health_resp.status_code} on /health"
    except Exception as exc:
        error_message = str(exc)

    return {
        "provider": "magnitude",
        "display_name": "Magnitude",
        "base_url": safe_base,
        "connected": health_ok or len(models) > 0,
        "health_ok": health_ok,
        "latency_ms": latency_ms,
        "models": models,
        "error": error_message,
        "supports_download": False,
        "model_management_note": "Use Magnitude's own model manager to install or remove models.",
    }


@app.get("/api/providers")
async def get_providers() -> dict[str, Any]:
    ollama = await fetch_ollama_models(DEFAULT_OLLAMA_URL)
    magnitude = await fetch_magnitude_models(DEFAULT_MAGNITUDE_URL)
    return {
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "providers": [ollama, magnitude],
        "connected_count": sum(1 for p in (ollama, magnitude) if p["connected"]),
        "total_models": len(ollama["models"]) + len(magnitude["models"]),
    }


@app.get("/api/providers/ollama/models")
async def ollama_models(base_url: str = Query(default=DEFAULT_OLLAMA_URL)) -> dict[str, Any]:
    return await fetch_ollama_models(base_url)


@app.get("/api/providers/magnitude/models")
async def magnitude_models(base_url: str = Query(default=DEFAULT_MAGNITUDE_URL)) -> dict[str, Any]:
    return await fetch_magnitude_models(base_url)


@app.post("/api/providers/test")
async def test_provider(req: ProviderTestRequest) -> dict[str, Any]:
    safe_base = validate_loopback_url(req.base_url)
    if req.provider_type == "ollama":
        return await fetch_ollama_models(safe_base)
    if req.provider_type == "magnitude":
        return await fetch_magnitude_models(safe_base)

    # Custom OpenAI-compatible local provider
    headers: dict[str, str] = {"Accept": "application/json"}
    if req.api_key:
        headers["Authorization"] = f"Bearer {req.api_key}"

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            resp = await client.get(f"{safe_base}/v1/models", headers=headers)
            if resp.status_code == 404:
                resp = await client.get(f"{safe_base}/models", headers=headers)
        latency_ms = round((time.perf_counter() - started) * 1000, 1)
        resp.raise_for_status()
        payload = resp.json()
        raw_list = payload.get("data", []) if isinstance(payload, dict) else []
        models = [
            {
                "id": item.get("id"),
                "name": item.get("id"),
                "owned_by": item.get("owned_by"),
                "status": "discovered",
            }
            for item in raw_list
            if isinstance(item, dict) and item.get("id")
        ]
        return {
            "provider": "custom",
            "base_url": safe_base,
            "connected": True,
            "latency_ms": latency_ms,
            "models": models,
            "error": None,
        }
    except Exception as exc:
        return {
            "provider": "custom",
            "base_url": safe_base,
            "connected": False,
            "latency_ms": None,
            "models": [],
            "error": str(exc),
        }


@app.post("/api/inference/chat")
async def inference_chat(req: InferenceChatRequest) -> dict[str, Any]:
    safe_base = validate_loopback_url(req.base_url)
    started = time.perf_counter()
    messages_payload = [{"role": m.role, "content": m.content} for m in req.messages]
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if req.api_key:
        headers["Authorization"] = f"Bearer {req.api_key}"

    try:
        async with httpx.AsyncClient(timeout=INFERENCE_TIMEOUT_SECONDS) as client:
            if req.provider_type == "ollama":
                endpoint = f"{safe_base}/api/chat"
                body = {
                    "model": req.model_id,
                    "messages": messages_payload,
                    "stream": False,
                    "options": {"temperature": req.temperature, "num_predict": req.max_tokens},
                }
                resp = await client.post(endpoint, json=body, headers=headers)
                resp.raise_for_status()
                data = resp.json()
                latency_ms = round((time.perf_counter() - started) * 1000, 1)
                eval_count = data.get("eval_count")
                eval_duration_ns = data.get("eval_duration")
                tok_per_s = None
                if isinstance(eval_count, (int, float)) and isinstance(eval_duration_ns, (int, float)) and eval_duration_ns > 0:
                    tok_per_s = round(eval_count / (eval_duration_ns / 1e9), 1)
                return {
                    "ok": True,
                    "provider": "ollama",
                    "model_id": req.model_id,
                    "content": (data.get("message") or {}).get("content", ""),
                    "latency_ms": latency_ms,
                    "tokens_per_second": tok_per_s,
                }

            if req.provider_type == "magnitude":
                endpoint = f"{safe_base}/inference/v1/chat/completions"
            else:
                endpoint = f"{safe_base}/v1/chat/completions"

            body = {
                "model": req.model_id,
                "messages": messages_payload,
                "temperature": req.temperature,
                "max_tokens": req.max_tokens,
            }
            resp = await client.post(endpoint, json=body, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            latency_ms = round((time.perf_counter() - started) * 1000, 1)
            choices = data.get("choices") or []
            content = ((choices[0] or {}).get("message") or {}).get("content", "") if choices else ""
            usage = data.get("usage") or {}
            completion_tokens = usage.get("completion_tokens")
            tok_per_s = None
            if isinstance(completion_tokens, (int, float)) and latency_ms > 0:
                tok_per_s = round(completion_tokens / (latency_ms / 1000), 1)

            return {
                "ok": True,
                "provider": req.provider_type,
                "model_id": req.model_id,
                "content": content,
                "latency_ms": latency_ms,
                "tokens_per_second": tok_per_s,
            }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Inference request failed: {exc}")


@app.get("/api/huggingface/models")
async def hf_models(
    search: str = Query(default="", max_length=120),
    author: str = Query(default="", max_length=80),
    pipeline_tag: str = Query(default="", max_length=60),
    sort: str = Query(default="downloads", max_length=40),
    limit: int = Query(default=24, ge=1, le=48),
    gguf: bool = Query(default=False),
) -> dict[str, Any]:
    params: list[tuple[str, str]] = [
        ("sort", sort if sort in {"downloads", "likes", "lastModified", "trendingScore"} else "downloads"),
        ("direction", "-1"),
        ("limit", str(limit)),
        ("full", "true"),
    ]
    if search.strip():
        params.append(("search", search.strip()))
    if author.strip():
        params.append(("author", author.strip()))
    if pipeline_tag.strip() and pipeline_tag != "all":
        params.append(("pipeline_tag", pipeline_tag.strip()))
    if gguf:
        params.append(("filter", "gguf"))

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            resp = await client.get(f"{HF_BASE_URL}/api/models", params=params, headers=build_hf_headers())
        resp.raise_for_status()
        return {"connected": True, "models": resp.json()}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Hugging Face Hub query failed: {exc}")


@app.get("/api/huggingface/models/{model_id:path}")
async def hf_model_detail(model_id: str) -> dict[str, Any]:
    cleaned = model_id.strip()
    if not MODEL_ID_PATTERN.match(cleaned):
        raise HTTPException(status_code=400, detail="Invalid Hugging Face model ID.")
    safe_path = "/".join(quote(part, safe="") for part in cleaned.split("/"))
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            resp = await client.get(f"{HF_BASE_URL}/api/models/{safe_path}", headers=build_hf_headers())
        resp.raise_for_status()
        return {"connected": True, "model": resp.json()}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Hugging Face repository fetch failed: {exc}")
