"""FastAPI router exposing local project upload and CLI scanner endpoints."""

from __future__ import annotations

import re
import secrets
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, UploadFile

from .adapters import (
    WORKSPACE_ROOT,
    detect_scanners,
    redact_secret_line,
    resolve_inside,
    run_bandit,
    run_gitleaks,
    run_semgrep,
    run_trivy,
    safe_extract_zip,
    sanitize_relative_path,
)

router = APIRouter()
PROJECT_ID_RE = re.compile(r"^proj_[a-f0-9]{12}$")


def _workspace_for(project_id: str) -> Path:
    if not PROJECT_ID_RE.match(project_id):
        raise HTTPException(status_code=400, detail="Invalid project identifier.")
    target = resolve_inside(WORKSPACE_ROOT, project_id)
    if target is None:
        raise HTTPException(status_code=400, detail="Invalid project workspace path.")
    return target


@router.get("/api/scanners/status")
async def scanner_status() -> dict[str, Any]:
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "scanners": detect_scanners(),
    }


@router.post("/api/projects/upload")
async def upload_project(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    if not files:
        raise HTTPException(status_code=400, detail="No files uploaded.")
    project_id = f"proj_{secrets.token_hex(6)}"
    workspace = _workspace_for(project_id)
    workspace.mkdir(parents=True, exist_ok=True)
    try:
        if len(files) == 1 and (files[0].filename or "").lower().endswith(".zip"):
            raw = await files[0].read()
            result = safe_extract_zip(raw, workspace)
            return {"projectId": project_id, **result}
        extracted: list[str] = []
        for f in files:
            rel = sanitize_relative_path(f.filename or "")
            if not rel:
                continue
            target = resolve_inside(workspace, rel)
            if not target:
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            data = await f.read()
            target.write_bytes(data)
            target.chmod(0o600)
            extracted.append(rel)
        if not extracted:
            raise ValueError("No valid project files accepted.")
        return {"projectId": project_id, "extracted_files": extracted, "skipped_excluded": 0, "skipped_unsafe": []}
    except Exception as exc:
        shutil.rmtree(workspace, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/projects/{project_id}/scan")
async def scan_project(project_id: str) -> dict[str, Any]:
    workspace = _workspace_for(project_id)
    if not workspace.exists():
        raise HTTPException(status_code=404, detail="Project workspace not found.")
    detected_at = datetime.now(timezone.utc).isoformat()
    scanners = []
    findings: list[dict[str, Any]] = []
    for fn in (run_semgrep, run_gitleaks, run_trivy, run_bandit):
        s_res, s_findings = fn(project_id, workspace, detected_at)
        scanners.append(s_res)
        findings.extend(s_findings)
    return {
        "projectId": project_id,
        "scannedAt": detected_at,
        "complete": not any(s["status"] == "failed" for s in scanners),
        "scanners": scanners,
        "findings": findings,
    }


@router.get("/api/projects/{project_id}/file")
async def read_project_file(project_id: str, path: str) -> dict[str, Any]:
    workspace = _workspace_for(project_id)
    rel = sanitize_relative_path(path)
    if not rel:
        raise HTTPException(status_code=400, detail="Invalid relative path.")
    target = resolve_inside(workspace, rel)
    if target is None or not target.is_file():
        raise HTTPException(status_code=404, detail="File not found.")
    text = target.read_text(encoding="utf-8", errors="replace")
    redacted = False
    safe_lines = []
    for line in text.splitlines():
        r_line, did = redact_secret_line(line)
        if did:
            redacted = True
        safe_lines.append(r_line)
    return {"path": rel, "content": "\n".join(safe_lines), "lineCount": len(safe_lines), "redacted": redacted}


@router.delete("/api/projects/{project_id}")
async def delete_project(project_id: str) -> dict[str, Any]:
    workspace = _workspace_for(project_id)
    existed = workspace.exists()
    shutil.rmtree(workspace, ignore_errors=True)
    return {"deleted": existed, "projectId": project_id}
