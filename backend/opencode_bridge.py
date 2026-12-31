"""
VULNAI OpenCode Local Agent Bridge (FastAPI Router)

Connects the VULNAI FastAPI bridge to an optional local OpenCode server
running on loopback (default http://127.0.0.1:4096, started with
`opencode serve --hostname 127.0.0.1 --port 4096`).

Security properties:
- Strictly validates OPENCODE_URL resolves to loopback (127.0.0.1 / ::1 / localhost).
- Never accepts arbitrary filesystem paths or upstream URLs from the frontend.
- Scopes OpenCode sessions to isolated copies of registered uploaded projects.
- Never silently approves OpenCode permission requests; surfaces them to the UI.
- Never modifies the original uploaded project automatically; requires explicit
  user approval (`approved=True`) and preserves backups for rollback.
- Verifies fixes only by re-running available security scanners on the patched copy.
"""

from __future__ import annotations

import difflib
import ipaddress
import json
import os
import re
import secrets
import shutil
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

try:
    from .scanners.adapters import (
        WORKSPACE_ROOT,
        redact_secret_line,
        resolve_inside,
        run_bandit,
        run_gitleaks,
        run_semgrep,
        run_trivy,
        sanitize_relative_path,
    )
except ImportError:
    from scanners.adapters import (
        WORKSPACE_ROOT,
        redact_secret_line,
        resolve_inside,
        run_bandit,
        run_gitleaks,
        run_semgrep,
        run_trivy,
        sanitize_relative_path,
    )


def _validate_loopback_url(raw_url: str, label: str = "OPENCODE_URL") -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError(f"{label} must be a valid http:// or https:// URL.")
    host = parsed.hostname.lower()
    if host == "localhost":
        return cleaned
    try:
        ip = ipaddress.ip_address(host)
    except ValueError as exc:
        raise ValueError(
            f"{label} must point to a loopback address (127.0.0.1, ::1, or localhost)."
        ) from exc
    if not ip.is_loopback:
        raise ValueError(
            f"{label} must point to a loopback address (127.0.0.1, ::1, or localhost)."
        )
    return cleaned


OPENCODE_URL = _validate_loopback_url(
    os.getenv("OPENCODE_URL", "http://127.0.0.1:4096"),
    "OPENCODE_URL",
)
OPENCODE_HEALTH_TIMEOUT = float(os.getenv("OPENCODE_HEALTH_TIMEOUT", "4.0"))
OPENCODE_REQUEST_TIMEOUT = float(os.getenv("OPENCODE_REQUEST_TIMEOUT", "120.0"))

PATCH_ROOT = Path(tempfile.gettempdir()) / "vulnai-opencode-workspaces"
PROJECT_ID_RE = re.compile(r"^proj_[a-f0-9]{12}$")

# In-memory registry of VULNAI-managed project sessions & patch proposals
_SESSIONS: dict[str, dict[str, Any]] = {}
_PROPOSALS: dict[str, dict[str, Any]] = {}
_BACKUPS: dict[str, dict[str, str]] = {}  # proposal_id -> { rel_path: original_content }

router = APIRouter(prefix="/api/opencode", tags=["opencode"])


def _get_project_workspace(project_id: str) -> Path:
    if not PROJECT_ID_RE.match(project_id):
        raise HTTPException(status_code=400, detail="Invalid project identifier.")
    target = resolve_inside(WORKSPACE_ROOT, project_id)
    if target is None or not target.exists():
        raise HTTPException(status_code=404, detail="Registered project workspace not found.")
    return target


def _ensure_isolated_copy(project_id: str) -> Path:
    src = _get_project_workspace(project_id)
    PATCH_ROOT.mkdir(parents=True, exist_ok=True)
    copy_dir = resolve_inside(PATCH_ROOT, project_id)
    if copy_dir is None:
        raise HTTPException(status_code=400, detail="Invalid isolated workspace path.")
    if not copy_dir.exists():
        shutil.copytree(src, copy_dir, symlinks=False)
    return copy_dir


def _extract_assistant_text(payload: Any) -> str:
    """Safely extract text from OpenCode message responses across minor schema revisions."""
    if isinstance(payload, dict):
        parts = payload.get("parts")
        if isinstance(parts, list):
            chunks = [
                str(p.get("text"))
                for p in parts
                if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str)
            ]
            if chunks:
                return "\n".join(chunks).strip()
        for key in ("content", "text", "message", "output"):
            val = payload.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        info = payload.get("info")
        if isinstance(info, dict) and isinstance(info.get("content"), str):
            return info["content"].strip()
    if isinstance(payload, list):
        # Reverse search for last assistant message
        for item in reversed(payload):
            if not isinstance(item, dict):
                continue
            info = item.get("info") if isinstance(item.get("info"), dict) else {}
            role = info.get("role") or item.get("role")
            if role in (None, "assistant"):
                extracted = _extract_assistant_text(item)
                if extracted:
                    return extracted
    return ""


def _parse_json_object(raw_text: str) -> Optional[dict[str, Any]]:
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    candidate = fence.group(1).strip() if fence else cleaned
    start = candidate.find("{")
    end = candidate.rfind("}")
    if start >= 0 and end > start:
        try:
            parsed = json.loads(candidate[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except ValueError:
            return None
    return None


def _build_unified_diff(rel_path: str, original: str, proposed: str) -> str:
    diff_lines = list(
        difflib.unified_diff(
            original.splitlines(keepends=True),
            proposed.splitlines(keepends=True),
            fromfile=f"a/{rel_path}",
            tofile=f"b/{rel_path}",
            n=3,
        )
    )
    return "".join(diff_lines) if diff_lines else f"--- a/{rel_path}\n+++ b/{rel_path}\n(No line differences detected)\n"


async def _fetch_pending_permissions(client: httpx.AsyncClient, session_id: Optional[str] = None) -> list[dict[str, Any]]:
    """Query OpenCode for pending permission requests without approving anything."""
    candidates = ["/permission"]
    if session_id:
        candidates.insert(0, f"/session/{session_id}/permission")
    for path in candidates:
        try:
            resp = await client.get(f"{OPENCODE_URL}{path}")
            if not resp.is_success:
                continue
            data = resp.json()
            raw_items = data if isinstance(data, list) else data.get("permissions", []) if isinstance(data, dict) else []
            out: list[dict[str, Any]] = []
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                req_id = item.get("id") or item.get("requestID") or item.get("permissionID")
                sid = item.get("sessionID") or item.get("sessionId") or session_id
                if not req_id:
                    continue
                if session_id and sid and sid != session_id:
                    continue
                out.append(
                    {
                        "id": str(req_id),
                        "sessionId": str(sid or ""),
                        "action": str(item.get("action") or item.get("type") or item.get("permission") or "tool_use"),
                        "resource": str(item.get("resource") or item.get("title") or item.get("pattern") or ""),
                        "description": str(item.get("description") or item.get("title") or "OpenCode requested approval before continuing."),
                        "status": str(item.get("status") or "pending"),
                        "createdAt": str(item.get("createdAt") or datetime.now(timezone.utc).isoformat()),
                    }
                )
            return out
        except Exception:
            continue
    return []


class CreateSessionRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    title: Optional[str] = Field(default=None, max_length=120)


class FindingContext(BaseModel):
    finding_id: str = Field(..., min_length=1, max_length=120)
    rule_id: str = Field(..., min_length=1, max_length=120)
    title: str = Field(..., min_length=1, max_length=240)
    severity: str = Field(..., min_length=1, max_length=32)
    scanner_label: str = Field(default="Static Scanner", max_length=80)
    file_path: str = Field(..., min_length=1, max_length=400)
    line_number: int = Field(default=1, ge=1)
    evidence_snippet: str = Field(..., max_length=8000)
    magnitude_analysis: Optional[str] = Field(default=None, max_length=8000)


class InvestigateRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    session_id: Optional[str] = Field(default=None, max_length=120)
    finding: FindingContext


class GenerateFixRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    session_id: Optional[str] = Field(default=None, max_length=120)
    finding: FindingContext
    original_code: Optional[str] = Field(default=None, max_length=64000)


class PermissionDecisionRequest(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=120)
    response: Literal["allow", "deny"]
    remember: bool = False


class ApplyPatchRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    proposal_id: str = Field(..., min_length=1, max_length=120)
    approved: bool = Field(..., description="Must be explicitly true to apply patch to isolated copy.")


class RollbackPatchRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    proposal_id: str = Field(..., min_length=1, max_length=120)


class VerifyPatchRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=64)
    proposal_id: str = Field(..., min_length=1, max_length=120)
    original_rule_id: str = Field(..., min_length=1, max_length=120)
    original_file_path: str = Field(..., min_length=1, max_length=400)
    original_line_number: int = Field(default=1, ge=1)


async def _ensure_remote_session(client: httpx.AsyncClient, project_id: str, session_id: Optional[str]) -> dict[str, Any]:
    if session_id and session_id in _SESSIONS and _SESSIONS[session_id]["projectId"] == project_id:
        return _SESSIONS[session_id]

    copy_dir = _ensure_isolated_copy(project_id)
    body = {"title": f"VULNAI Audit: {project_id}"}
    resp = await client.post(
        f"{OPENCODE_URL}/session",
        params={"directory": str(copy_dir)},
        json=body,
        headers={"Content-Type": "application/json"},
    )
    if not resp.is_success:
        raise HTTPException(
            status_code=502,
            detail=f"OpenCode POST /session failed (HTTP {resp.status_code}). Check `opencode serve --hostname 127.0.0.1 --port 4096`.",
        )
    data = resp.json() if resp.content else {}
    remote_id = str(data.get("id") or data.get("sessionID") or "")
    if not remote_id:
        raise HTTPException(status_code=502, detail="OpenCode returned no session ID.")

    record = {
        "sessionId": remote_id,
        "projectId": project_id,
        "workspaceMode": "isolated_copy",
        "title": str(data.get("title") or body["title"]),
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "readOnlyDefault": True,
    }
    _SESSIONS[remote_id] = record
    return record


@router.get("/health")
async def opencode_health() -> dict[str, Any]:
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_HEALTH_TIMEOUT) as client:
            # Prefer /api/info as documented, fall back cleanly to /global/health if unavailable
            endpoint_used = "/api/info"
            resp = await client.get(f"{OPENCODE_URL}/api/info")
            if resp.status_code == 404:
                endpoint_used = "/global/health"
                resp = await client.get(f"{OPENCODE_URL}/global/health")
            latency_ms = round((time.perf_counter() - started) * 1000, 1)

            if not resp.is_success:
                return {
                    "connected": False,
                    "status": "error",
                    "opencode_url": OPENCODE_URL,
                    "endpoint_checked": endpoint_used,
                    "version": None,
                    "agent_ready": False,
                    "latency_ms": latency_ms,
                    "active_sessions": len(_SESSIONS),
                    "pending_permissions": [],
                    "error": f"OpenCode {endpoint_used} returned HTTP {resp.status_code}.",
                }

            payload = resp.json() if resp.content else {}
            version = payload.get("version") if isinstance(payload, dict) else None
            healthy_flag = payload.get("healthy", True) if isinstance(payload, dict) else True
            pending_perms = await _fetch_pending_permissions(client)

            return {
                "connected": bool(healthy_flag),
                "status": "connected" if healthy_flag else "error",
                "opencode_url": OPENCODE_URL,
                "endpoint_checked": endpoint_used,
                "version": str(version) if version is not None else None,
                "agent_ready": bool(healthy_flag),
                "latency_ms": latency_ms,
                "active_sessions": len(_SESSIONS),
                "pending_permissions": pending_perms,
                "server_info": payload if isinstance(payload, dict) else {},
                "error": None if healthy_flag else "OpenCode reported unhealthy status.",
            }
    except httpx.TimeoutException:
        return {
            "connected": False,
            "status": "offline",
            "opencode_url": OPENCODE_URL,
            "endpoint_checked": "/api/info",
            "version": None,
            "agent_ready": False,
            "latency_ms": None,
            "active_sessions": len(_SESSIONS),
            "pending_permissions": [],
            "error": f"Timed out connecting to OpenCode at {OPENCODE_URL}.",
        }
    except httpx.ConnectError:
        return {
            "connected": False,
            "status": "offline",
            "opencode_url": OPENCODE_URL,
            "endpoint_checked": "/api/info",
            "version": None,
            "agent_ready": False,
            "latency_ms": None,
            "active_sessions": len(_SESSIONS),
            "pending_permissions": [],
            "error": f"OpenCode is offline at {OPENCODE_URL}. Start it with: opencode serve --hostname 127.0.0.1 --port 4096",
        }
    except Exception as exc:
        return {
            "connected": False,
            "status": "error",
            "opencode_url": OPENCODE_URL,
            "endpoint_checked": "/api/info",
            "version": None,
            "agent_ready": False,
            "latency_ms": None,
            "active_sessions": len(_SESSIONS),
            "pending_permissions": [],
            "error": f"Unexpected error checking OpenCode: {type(exc).__name__}",
        }


@router.get("/sessions")
async def list_sessions() -> dict[str, Any]:
    return {"sessions": list(_SESSIONS.values())}


@router.post("/sessions")
async def create_session(req: CreateSessionRequest) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_REQUEST_TIMEOUT) as client:
            record = await _ensure_remote_session(client, req.project_id, None)
            if req.title:
                record["title"] = req.title
            return {"ok": True, "session": record}
    except HTTPException:
        raise
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"OpenCode is not reachable at {OPENCODE_URL}. Start it with: opencode serve --hostname 127.0.0.1 --port 4096",
        ) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed creating OpenCode session: {type(exc).__name__}") from exc


@router.get("/sessions/{session_id}")
async def get_session(session_id: str) -> dict[str, Any]:
    local_meta = _SESSIONS.get(session_id)
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_HEALTH_TIMEOUT) as client:
            resp = await client.get(f"{OPENCODE_URL}/session/{session_id}")
            pending = await _fetch_pending_permissions(client, session_id)
            if not resp.is_success:
                raise HTTPException(status_code=resp.status_code, detail="OpenCode session lookup failed.")
            return {
                "session": local_meta or {"sessionId": session_id},
                "remote": resp.json() if resp.content else {},
                "pendingPermissions": pending,
            }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Unable to reach OpenCode session: {type(exc).__name__}") from exc


@router.post("/investigate")
async def investigate_finding(req: InvestigateRequest) -> dict[str, Any]:
    safe_rel = sanitize_relative_path(req.finding.file_path)
    if not safe_rel:
        raise HTTPException(status_code=400, detail="Invalid finding file path.")
    redacted_snippet, _ = redact_secret_line(req.finding.evidence_snippet)

    prompt = "\n".join(
        [
            "READ-ONLY SECURITY INVESTIGATION MODE.",
            "Do NOT modify files, run destructive shell commands, or auto-apply edits.",
            "Investigate the security finding below inside this isolated project workspace and respond ONLY in JSON:",
            '{"root_cause":"...","exploitability":"High|Medium|Low|Unclear","affected_files":["..."],"evidence_summary":"...","recommended_next_steps":["..."],"needs_manual_review":true}',
            "",
            f"Finding Title: {req.finding.title}",
            f"Rule ID: {req.finding.rule_id}",
            f"Severity: {req.finding.severity}",
            f"Scanner: {req.finding.scanner_label}",
            f"File: {safe_rel}:{req.finding.line_number}",
            "Evidence Snippet (redacted):",
            redacted_snippet,
            "",
            f"Magnitude Initial Analysis: {req.finding.magnitude_analysis or 'Not run yet.'}",
        ]
    )

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_REQUEST_TIMEOUT) as client:
            session = await _ensure_remote_session(client, req.project_id, req.session_id)
            sid = session["sessionId"]
            resp = await client.post(
                f"{OPENCODE_URL}/session/{sid}/message",
                json={"parts": [{"type": "text", "text": prompt}]},
                headers={"Content-Type": "application/json"},
            )
            pending = await _fetch_pending_permissions(client, sid)
    except HTTPException:
        raise
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"OpenCode is offline at {OPENCODE_URL}. Start it with: opencode serve --hostname 127.0.0.1 --port 4096",
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="OpenCode investigation timed out.") from exc

    latency_ms = round((time.perf_counter() - started) * 1000, 1)
    if not resp.is_success:
        raise HTTPException(status_code=502, detail=f"OpenCode returned HTTP {resp.status_code} during investigation.")

    raw_text = _extract_assistant_text(resp.json() if resp.content else {})
    parsed = _parse_json_object(raw_text)

    return {
        "ok": True,
        "sessionId": sid,
        "findingId": req.finding.finding_id,
        "latencyMs": latency_ms,
        "validatedJson": parsed is not None,
        "rootCause": str(parsed.get("root_cause")) if parsed and parsed.get("root_cause") else raw_text[:600],
        "exploitability": str(parsed.get("exploitability", "Unclear")) if parsed else "Unclear",
        "affectedFiles": [str(f) for f in parsed.get("affected_files", [safe_rel])] if parsed and isinstance(parsed.get("affected_files"), list) else [safe_rel],
        "evidenceSummary": str(parsed.get("evidence_summary")) if parsed and parsed.get("evidence_summary") else raw_text[:600],
        "recommendedNextSteps": [str(s) for s in parsed.get("recommended_next_steps", [])][:8] if parsed and isinstance(parsed.get("recommended_next_steps"), list) else [],
        "rawResponse": raw_text,
        "pendingPermissions": pending,
        "investigatedAt": datetime.now(timezone.utc).isoformat(),
    }


@router.post("/generate-fix")
async def generate_fix(req: GenerateFixRequest) -> dict[str, Any]:
    safe_rel = sanitize_relative_path(req.finding.file_path)
    if not safe_rel:
        raise HTTPException(status_code=400, detail="Invalid finding file path.")
    copy_dir = _ensure_isolated_copy(req.project_id)
    target = resolve_inside(copy_dir, safe_rel)
    if target is None or not target.is_file():
        raise HTTPException(status_code=404, detail=f"File {safe_rel} not found in isolated workspace copy.")

    disk_original = target.read_text(encoding="utf-8", errors="replace")
    redacted_snippet, _ = redact_secret_line(req.finding.evidence_snippet)

    prompt = "\n".join(
        [
            "PATCH PROPOSAL MODE (ISOLATED COPY ONLY).",
            "Do NOT modify files directly or run destructive commands. Return a proposed fix ONLY in JSON matching:",
            '{"root_cause":"...","explanation":"...","side_effects":["..."],"affected_files":["' + safe_rel + '"],"proposed_code":"<full secure replacement file content>"}',
            "",
            f"Finding Title: {req.finding.title}",
            f"Rule ID: {req.finding.rule_id}",
            f"Severity: {req.finding.severity}",
            f"File: {safe_rel}:{req.finding.line_number}",
            "Evidence Snippet (redacted):",
            redacted_snippet,
            "",
            f"Magnitude Analysis: {req.finding.magnitude_analysis or 'None provided.'}",
        ]
    )

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_REQUEST_TIMEOUT) as client:
            session = await _ensure_remote_session(client, req.project_id, req.session_id)
            sid = session["sessionId"]
            resp = await client.post(
                f"{OPENCODE_URL}/session/{sid}/message",
                json={"parts": [{"type": "text", "text": prompt}]},
                headers={"Content-Type": "application/json"},
            )
            pending = await _fetch_pending_permissions(client, sid)
    except HTTPException:
        raise
    except httpx.ConnectError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"OpenCode is offline at {OPENCODE_URL}. Start it with: opencode serve --hostname 127.0.0.1 --port 4096",
        ) from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail="OpenCode fix generation timed out.") from exc

    latency_ms = round((time.perf_counter() - started) * 1000, 1)
    if not resp.is_success:
        raise HTTPException(status_code=502, detail=f"OpenCode returned HTTP {resp.status_code} during fix generation.")

    raw_text = _extract_assistant_text(resp.json() if resp.content else {})
    parsed = _parse_json_object(raw_text)
    proposed_code = (
        str(parsed.get("proposed_code"))
        if parsed and isinstance(parsed.get("proposed_code"), str) and parsed.get("proposed_code").strip()
        else disk_original
    )
    unified_diff = _build_unified_diff(safe_rel, disk_original, proposed_code)
    proposal_id = f"patch_{secrets.token_hex(6)}"

    proposal = {
        "proposalId": proposal_id,
        "sessionId": sid,
        "projectId": req.project_id,
        "findingId": req.finding.finding_id,
        "filePath": safe_rel,
        "affectedFiles": [str(f) for f in parsed.get("affected_files", [safe_rel])] if parsed and isinstance(parsed.get("affected_files"), list) else [safe_rel],
        "rootCause": str(parsed.get("root_cause") or "See explanation below.") if parsed else "Review raw OpenCode proposal.",
        "explanation": str(parsed.get("explanation") or raw_text[:800]) if parsed else raw_text[:800],
        "sideEffects": [str(s) for s in parsed.get("side_effects", [])][:8] if parsed and isinstance(parsed.get("side_effects"), list) else [],
        "originalCode": disk_original,
        "proposedCode": proposed_code,
        "unifiedDiff": unified_diff,
        "status": "pending_approval",
        "applied": False,
        "latencyMs": latency_ms,
        "pendingPermissions": pending,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    _PROPOSALS[proposal_id] = proposal
    return {"ok": True, "proposal": proposal}


@router.get("/permissions")
async def list_permissions(session_id: Optional[str] = None) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_HEALTH_TIMEOUT) as client:
            pending = await _fetch_pending_permissions(client, session_id)
            return {"connected": True, "permissions": pending}
    except Exception:
        return {"connected": False, "permissions": []}


@router.post("/permissions/{request_id}")
async def respond_permission(request_id: str, req: PermissionDecisionRequest) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=OPENCODE_HEALTH_TIMEOUT) as client:
            resp = await client.post(
                f"{OPENCODE_URL}/session/{req.session_id}/permissions/{request_id}",
                json={"response": req.response, "remember": bool(req.remember)},
                headers={"Content-Type": "application/json"},
            )
            if not resp.is_success:
                raise HTTPException(status_code=resp.status_code, detail="OpenCode rejected permission response.")
            return {"ok": True, "requestId": request_id, "decision": req.response}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Unable to reach OpenCode permission endpoint: {type(exc).__name__}") from exc


@router.post("/patches/apply")
async def apply_patch(req: ApplyPatchRequest) -> dict[str, Any]:
    if not req.approved:
        raise HTTPException(
            status_code=400,
            detail="Explicit user approval (approved=true) is required before applying any patch.",
        )
    proposal = _PROPOSALS.get(req.proposal_id)
    if not proposal or proposal["projectId"] != req.project_id:
        raise HTTPException(status_code=404, detail="Patch proposal not found.")

    copy_dir = _ensure_isolated_copy(req.project_id)
    target = resolve_inside(copy_dir, proposal["filePath"])
    if target is None:
        raise HTTPException(status_code=400, detail="Patch target path escaped isolated workspace.")

    # Preserve original content for rollback before writing to isolated copy
    _BACKUPS.setdefault(req.proposal_id, {})[proposal["filePath"]] = target.read_text(encoding="utf-8", errors="replace")
    target.write_text(proposal["proposedCode"], encoding="utf-8")
    os.chmod(target, 0o600)

    proposal["applied"] = True
    proposal["status"] = "applied_unverified"
    proposal["appliedAt"] = datetime.now(timezone.utc).isoformat()
    return {"ok": True, "proposal": proposal}


@router.post("/patches/rollback")
async def rollback_patch(req: RollbackPatchRequest) -> dict[str, Any]:
    proposal = _PROPOSALS.get(req.proposal_id)
    backups = _BACKUPS.get(req.proposal_id)
    if not proposal or not backups or proposal["projectId"] != req.project_id:
        raise HTTPException(status_code=404, detail="No backup found to roll back for this proposal.")

    copy_dir = _ensure_isolated_copy(req.project_id)
    for rel_path, original_content in backups.items():
        target = resolve_inside(copy_dir, rel_path)
        if target is None:
            continue
        target.write_text(original_content, encoding="utf-8")
        os.chmod(target, 0o600)

    proposal["applied"] = False
    proposal["status"] = "rolled_back"
    proposal["rolledBackAt"] = datetime.now(timezone.utc).isoformat()
    return {"ok": True, "proposal": proposal}


@router.post("/verify")
async def verify_patch(req: VerifyPatchRequest) -> dict[str, Any]:
    copy_dir = _ensure_isolated_copy(req.project_id)
    detected_at = datetime.now(timezone.utc).isoformat()
    scanners = []
    findings: list[dict[str, Any]] = []
    for fn in (run_semgrep, run_gitleaks, run_trivy, run_bandit):
        s_res, s_findings = fn(req.project_id, copy_dir, detected_at)
        scanners.append(s_res)
        findings.extend(s_findings)

    executed = [s for s in scanners if s["status"] == "executed"]
    still_present = any(
        f.get("ruleId") == req.original_rule_id and f.get("filePath") == req.original_file_path
        for f in findings
    )

    if len(executed) == 0:
        verification_status = "incomplete"
        summary = "No CLI scanners were executed on this host. Install Semgrep/Gitleaks/Trivy/Bandit to verify."
    elif still_present:
        verification_status = "still_present"
        summary = f"Re-scan still detected {req.original_rule_id} in {req.original_file_path}."
    else:
        verification_status = "verified_fixed"
        summary = f"{len(executed)} scanner(s) executed and no longer report {req.original_rule_id} in {req.original_file_path}."

    if req.proposal_id in _PROPOSALS:
        _PROPOSALS[req.proposal_id]["status"] = verification_status

    return {
        "ok": True,
        "proposalId": req.proposal_id,
        "verificationStatus": verification_status,
        "summary": summary,
        "verifiedAt": detected_at,
        "scannersExecuted": [s["name"] for s in executed],
        "remainingFindingCount": len(findings),
        "remainingMatchesForOriginal": [
            f for f in findings if f.get("ruleId") == req.original_rule_id and f.get("filePath") == req.original_file_path
        ],
    }
