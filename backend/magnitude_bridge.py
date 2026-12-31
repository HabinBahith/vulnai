"""
VULNAI Local Magnitude Bridge (FastAPI)

Runs locally on loopback (127.0.0.1:8765) on your Ubuntu laptop to connect
the VULNAI browser frontend directly to your local Magnitude service
(default http://127.0.0.1:10100) without exposing local inference publicly.

Usage:
    pip install -r requirements.txt
    uvicorn backend.magnitude_bridge:app --host 127.0.0.1 --port 8765
    # or from inside backend/:
    uvicorn magnitude_bridge:app --host 127.0.0.1 --port 8765
"""

from __future__ import annotations

import ipaddress
import os
import time
from typing import Any, Literal, Optional
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    from dotenv import load_dotenv

    load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
except ImportError:
    pass


def _validate_loopback_base_url(raw_url: str) -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("MAGNITUDE_URL must be a valid http:// or https:// URL.")
    host = parsed.hostname.lower()
    if host == "localhost":
        return cleaned
    try:
        ip = ipaddress.ip_address(host)
    except ValueError as exc:
        raise ValueError(
            "MAGNITUDE_URL must point to a loopback address (127.0.0.1, ::1, or localhost)."
        ) from exc
    if not ip.is_loopback:
        raise ValueError(
            "MAGNITUDE_URL must point to a loopback address (127.0.0.1, ::1, or localhost)."
        )
    return cleaned


MAGNITUDE_URL = _validate_loopback_base_url(
    os.getenv("MAGNITUDE_URL", "http://127.0.0.1:10100")
)
HEALTH_TIMEOUT_SECONDS = float(os.getenv("MAGNITUDE_HEALTH_TIMEOUT", "5.0"))
MODELS_TIMEOUT_SECONDS = float(os.getenv("MAGNITUDE_MODELS_TIMEOUT", "10.0"))
INFERENCE_TIMEOUT_SECONDS = float(os.getenv("MAGNITUDE_INFERENCE_TIMEOUT", "120.0"))

# Strict exact-origin CORS allowlist (never wildcard "*")
RAW_ALLOWED_ORIGINS = os.getenv(
    "VULNAI_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in RAW_ALLOWED_ORIGINS.split(",")
    if origin.strip() and origin.strip() != "*"
]
ALLOWED_ORIGIN_SET = set(ALLOWED_ORIGINS)

app = FastAPI(
    title="VULNAI Magnitude Local Bridge",
    version="1.0.0",
    docs_url="/docs",
    redoc_url=None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

try:
    from .scanners.router import router as scanner_router
    from .opencode_bridge import router as opencode_router
except ImportError:
    from scanners.router import router as scanner_router
    from opencode_bridge import router as opencode_router

app.include_router(scanner_router)
app.include_router(opencode_router)


@app.middleware("http")
async def add_private_network_header(request: Request, call_next: Any) -> Response:
    """
    Support Chromium Private Network Access (PNA) preflight ONLY for origins
    explicitly listed in VULNAI_ALLOWED_ORIGINS.
    """
    origin = (request.headers.get("origin") or "").rstrip("/")
    wants_pna = (
        request.headers.get("access-control-request-private-network", "").lower() == "true"
    )
    response: Response = await call_next(request)
    if origin in ALLOWED_ORIGIN_SET and wants_pna:
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(..., min_length=1, max_length=64000)


class MagnitudeChatRequest(BaseModel):
    model: str = Field(..., min_length=1, max_length=300)
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=64)
    max_tokens: int = Field(default=512, ge=1, le=8192)
    temperature: Optional[float] = Field(default=0.2, ge=0.0, le=2.0)


def _extract_health_fields(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {
            "service": None,
            "version": None,
            "gpu": None,
            "backend": None,
            "state": None,
            "hardware": {},
        }

    hw_nested = payload.get("hardware") if isinstance(payload.get("hardware"), dict) else {}
    device_nested = payload.get("device") if isinstance(payload.get("device"), dict) else {}

    service = payload.get("service") or payload.get("name") or payload.get("app")
    version = payload.get("version") or payload.get("app_version")
    gpu = (
        payload.get("gpu")
        or hw_nested.get("gpu")
        or device_nested.get("gpu")
        or device_nested.get("name")
    )
    backend = (
        payload.get("backend")
        or hw_nested.get("backend")
        or device_nested.get("backend")
        or payload.get("accelerator")
    )
    state = payload.get("state") or payload.get("status")

    return {
        "service": str(service) if service is not None else None,
        "version": str(version) if version is not None else None,
        "gpu": str(gpu) if gpu is not None else None,
        "backend": str(backend) if backend is not None else None,
        "state": str(state) if state is not None else None,
        "hardware": hw_nested or device_nested or {},
    }


def _extract_model_record(item: dict[str, Any]) -> Optional[dict[str, Any]]:
    raw_id = item.get("id") or item.get("model")
    if not raw_id or not isinstance(raw_id, str):
        return None

    context_length = (
        item.get("context_length")
        or item.get("max_model_len")
        or item.get("context_window")
        or item.get("n_ctx")
    )
    if not isinstance(context_length, (int, float)):
        meta = item.get("metadata") if isinstance(item.get("metadata"), dict) else {}
        ctx_meta = meta.get("context_length") or meta.get("max_model_len")
        context_length = ctx_meta if isinstance(ctx_meta, (int, float)) else None

    return {
        "id": raw_id,
        "name": item.get("name") or item.get("display_name") or raw_id,
        "owned_by": item.get("owned_by"),
        "context_length": int(context_length) if isinstance(context_length, (int, float)) else None,
        "status": item.get("status") or item.get("state") or "discovered",
        "object": item.get("object") or "model",
        "created": item.get("created"),
        "metadata": {
            k: v
            for k, v in item.items()
            if k not in {"id", "name", "owned_by", "context_length", "status", "object", "created"}
            and isinstance(v, (str, int, float, bool, type(None)))
        },
    }


@app.get("/api/magnitude/health")
async def magnitude_health() -> dict[str, Any]:
    target = f"{MAGNITUDE_URL}/health"
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=HEALTH_TIMEOUT_SECONDS) as client:
            resp = await client.get(target)
        latency_ms = round((time.perf_counter() - started) * 1000, 1)

        if not resp.is_success:
            return {
                "connected": False,
                "status": "error",
                "bridge": "vulnai-magnitude-bridge",
                "magnitude_url": MAGNITUDE_URL,
                "http_status": resp.status_code,
                "latency_ms": latency_ms,
                "service": None,
                "version": None,
                "gpu": None,
                "backend": None,
                "state": None,
                "hardware": {},
                "error": f"Magnitude /health returned HTTP {resp.status_code}.",
            }

        try:
            payload = resp.json()
        except ValueError:
            return {
                "connected": False,
                "status": "error",
                "bridge": "vulnai-magnitude-bridge",
                "magnitude_url": MAGNITUDE_URL,
                "http_status": resp.status_code,
                "latency_ms": latency_ms,
                "service": None,
                "version": None,
                "gpu": None,
                "backend": None,
                "state": None,
                "hardware": {},
                "error": "Magnitude /health returned invalid JSON.",
            }

        fields = _extract_health_fields(payload)
        state_val = (fields["state"] or "").strip().lower()
        is_ready = state_val in ("", "ready", "ok", "healthy", "online", "running")

        return {
            "connected": is_ready,
            "status": "connected" if is_ready else "error",
            "bridge": "vulnai-magnitude-bridge",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": resp.status_code,
            "latency_ms": latency_ms,
            "service": fields["service"],
            "version": fields["version"],
            "gpu": fields["gpu"],
            "backend": fields["backend"],
            "state": fields["state"],
            "hardware": fields["hardware"],
            "raw": payload,
            "error": None if is_ready else f"Magnitude reported state: {fields['state']}",
        }
    except httpx.TimeoutException:
        return {
            "connected": False,
            "status": "offline",
            "bridge": "vulnai-magnitude-bridge",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "service": None,
            "version": None,
            "gpu": None,
            "backend": None,
            "state": None,
            "hardware": {},
            "error": f"Timed out connecting to Magnitude at {MAGNITUDE_URL} after {HEALTH_TIMEOUT_SECONDS}s.",
        }
    except httpx.ConnectError:
        return {
            "connected": False,
            "status": "offline",
            "bridge": "vulnai-magnitude-bridge",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "service": None,
            "version": None,
            "gpu": None,
            "backend": None,
            "state": None,
            "hardware": {},
            "error": f"Magnitude is not reachable at {MAGNITUDE_URL}. Make sure Magnitude is running.",
        }
    except Exception as exc:
        return {
            "connected": False,
            "status": "error",
            "bridge": "vulnai-magnitude-bridge",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "service": None,
            "version": None,
            "gpu": None,
            "backend": None,
            "state": None,
            "hardware": {},
            "error": f"Unexpected error checking Magnitude health: {type(exc).__name__}",
        }


@app.get("/api/magnitude/models")
async def magnitude_models() -> dict[str, Any]:
    target = f"{MAGNITUDE_URL}/inference/v1/models"
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=MODELS_TIMEOUT_SECONDS) as client:
            resp = await client.get(target)
        latency_ms = round((time.perf_counter() - started) * 1000, 1)

        if not resp.is_success:
            return {
                "connected": False,
                "status": "error",
                "magnitude_url": MAGNITUDE_URL,
                "http_status": resp.status_code,
                "latency_ms": latency_ms,
                "count": 0,
                "models": [],
                "error": f"Magnitude /inference/v1/models returned HTTP {resp.status_code}.",
            }

        try:
            payload = resp.json()
        except ValueError:
            return {
                "connected": False,
                "status": "error",
                "magnitude_url": MAGNITUDE_URL,
                "http_status": resp.status_code,
                "latency_ms": latency_ms,
                "count": 0,
                "models": [],
                "error": "Magnitude /inference/v1/models returned invalid JSON.",
            }

        raw_list: list[Any] = []
        if isinstance(payload, dict):
            if isinstance(payload.get("data"), list):
                raw_list = payload["data"]
            elif isinstance(payload.get("models"), list):
                raw_list = payload["models"]
        elif isinstance(payload, list):
            raw_list = payload

        models: list[dict[str, Any]] = []
        for entry in raw_list:
            if isinstance(entry, dict):
                record = _extract_model_record(entry)
                if record is not None:
                    models.append(record)

        return {
            "connected": True,
            "status": "connected",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": resp.status_code,
            "latency_ms": latency_ms,
            "count": len(models),
            "models": models,
            "error": None,
        }
    except httpx.TimeoutException:
        return {
            "connected": False,
            "status": "offline",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "count": 0,
            "models": [],
            "error": f"Timed out listing models from Magnitude at {MAGNITUDE_URL}.",
        }
    except httpx.ConnectError:
        return {
            "connected": False,
            "status": "offline",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "count": 0,
            "models": [],
            "error": f"Magnitude is not reachable at {MAGNITUDE_URL}. Start Magnitude and retry.",
        }
    except Exception as exc:
        return {
            "connected": False,
            "status": "error",
            "magnitude_url": MAGNITUDE_URL,
            "http_status": None,
            "latency_ms": None,
            "count": 0,
            "models": [],
            "error": f"Unexpected error retrieving Magnitude models: {type(exc).__name__}",
        }


@app.post("/api/magnitude/chat")
async def magnitude_chat(req: MagnitudeChatRequest) -> dict[str, Any]:
    target = f"{MAGNITUDE_URL}/inference/v1/chat/completions"
    body: dict[str, Any] = {
        "model": req.model,
        "messages": [{"role": m.role, "content": m.content} for m in req.messages],
        "max_tokens": req.max_tokens,
    }
    if req.temperature is not None:
        body["temperature"] = req.temperature

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=INFERENCE_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                target,
                json=body,
                headers={"Content-Type": "application/json"},
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail=f"Magnitude inference timed out after {INFERENCE_TIMEOUT_SECONDS}s.",
        ) from exc
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Magnitude is not reachable at {MAGNITUDE_URL}. Verify it is running.",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed forwarding request to Magnitude: {type(exc).__name__}",
        ) from exc

    latency_ms = round((time.perf_counter() - started) * 1000, 1)

    if not resp.is_success:
        detail = f"Magnitude returned HTTP {resp.status_code}."
        try:
            err_json = resp.json()
            if isinstance(err_json, dict):
                err_obj = err_json.get("error")
                if isinstance(err_obj, dict) and isinstance(err_obj.get("message"), str):
                    detail = err_obj["message"]
                elif isinstance(err_json.get("detail"), str):
                    detail = err_json["detail"]
        except ValueError:
            pass
        raise HTTPException(
            status_code=resp.status_code if 400 <= resp.status_code < 600 else 502,
            detail=detail,
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=502,
            detail="Magnitude returned invalid JSON from /inference/v1/chat/completions.",
        ) from exc

    choices = data.get("choices") if isinstance(data, dict) else None
    assistant_text = ""
    if isinstance(choices, list) and len(choices) > 0 and isinstance(choices[0], dict):
        message_obj = choices[0].get("message")
        if isinstance(message_obj, dict) and isinstance(message_obj.get("content"), str):
            assistant_text = message_obj["content"]

    usage = data.get("usage") if isinstance(data, dict) and isinstance(data.get("usage"), dict) else {}
    prompt_tokens = usage.get("prompt_tokens") if isinstance(usage.get("prompt_tokens"), int) else None
    completion_tokens = usage.get("completion_tokens") if isinstance(usage.get("completion_tokens"), int) else None
    total_tokens = usage.get("total_tokens") if isinstance(usage.get("total_tokens"), int) else None

    timings = data.get("timings") if isinstance(data, dict) and isinstance(data.get("timings"), dict) else None
    tokens_per_second: Optional[float] = None
    if timings and isinstance(timings.get("predicted_per_second"), (int, float)):
        tokens_per_second = round(float(timings["predicted_per_second"]), 2)
    elif completion_tokens is not None and latency_ms > 0:
        tokens_per_second = round(completion_tokens / (latency_ms / 1000.0), 2)

    return {
        "ok": True,
        "model": data.get("model") if isinstance(data, dict) and isinstance(data.get("model"), str) else req.model,
        "content": assistant_text,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "latency_ms": latency_ms,
        "tokens_per_second": tokens_per_second,
        "timings": timings,
    }


if __name__ == "__main__":
    import uvicorn

    # Strictly loopback binding — never expose local inference to 0.0.0.0
    uvicorn.run(app, host="127.0.0.1", port=8765)
