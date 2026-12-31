"""
Safe archive extraction, secret redaction, and modular CLI scanner adapters
for Semgrep, Gitleaks, Trivy, and Bandit.

All subprocess calls use explicit argument lists (shell=False) and strict
timeouts. Uploaded files are never executed or granted execute permissions.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import time
import zipfile
from dataclasses import asdict, dataclass
from io import BytesIO
from pathlib import Path
from typing import Any, Optional

MAX_UPLOAD_BYTES = int(os.getenv("VULNAI_MAX_UPLOAD_BYTES", str(50 * 1024 * 1024)))
MAX_UNCOMPRESSED_BYTES = int(os.getenv("VULNAI_MAX_UNCOMPRESSED_BYTES", str(100 * 1024 * 1024)))
MAX_SINGLE_FILE_BYTES = 5 * 1024 * 1024
MAX_FILES = 1500

EXCLUDED_DIRS = {
    "node_modules", ".git", ".hg", ".svn", ".venv", "venv", "env",
    "__pycache__", "dist", "build", "out", "target", ".next", ".nuxt",
    ".cache", "vendor", "coverage", ".mypy_cache", ".pytest_cache",
}

WORKSPACE_ROOT = Path(tempfile.gettempdir()) / "vulnai-fastapi-projects"

SECRET_PATTERNS = [
    (re.compile(r"BEGIN [A-Z0-9 ]*PRIVATE KEY"), "-----BEGIN [REDACTED] PRIVATE KEY-----"),
    (re.compile(r"\b(AKIA[0-9A-Z]{4})[0-9A-Z]{12}\b"), r"\1[REDACTED]"),
    (re.compile(r"\b(sk-|ghp_|gho_|github_pat_|xox[baprs]-|AIza|sk_live_)([A-Za-z0-9_\-.]{6,})\b"), r"\1[REDACTED]"),
    (re.compile(r"((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^:\s/]+:)([^@\s'\"]+)(@)", re.I), r"\1[REDACTED]\3"),
]


def redact_secret_line(line: str) -> tuple[str, bool]:
    did_redact = False
    out = line
    for pattern, replacement in SECRET_PATTERNS:
        new_out, count = pattern.subn(replacement, out)
        if count > 0:
            did_redact = True
            out = new_out
    return out, did_redact


def sanitize_relative_path(raw: str) -> Optional[str]:
    if not raw or "\x00" in raw:
        return None
    normalized = raw.replace("\\", "/").strip()
    if normalized.startswith("/") or re.match(r"^[a-zA-Z]:", normalized):
        return None
    parts = [p for p in normalized.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        return None
    return "/".join(parts)


def is_excluded(rel_path: str) -> bool:
    return any(seg in EXCLUDED_DIRS for seg in rel_path.split("/"))


def resolve_inside(base_dir: Path, rel_path: str) -> Optional[Path]:
    base = base_dir.resolve()
    target = (base / rel_path).resolve()
    try:
        target.relative_to(base)
        return target
    except ValueError:
        return None


def safe_extract_zip(data: bytes, dest_dir: Path) -> dict[str, Any]:
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError(f"Archive exceeds maximum upload limit ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB).")

    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted: list[str] = []
    skipped_excluded = 0
    skipped_unsafe: list[dict[str, str]] = []
    total_bytes = 0

    with zipfile.ZipFile(BytesIO(data), "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue

            # Reject symlinks and special Unix file modes
            unix_mode = info.external_attr >> 16
            if unix_mode != 0:
                file_type = stat.S_IFMT(unix_mode)
                if file_type == stat.S_IFLNK:
                    skipped_unsafe.append({"entry": info.filename[:120], "reason": "Symbolic link rejected."})
                    continue
                if file_type not in (0, stat.S_IFREG):
                    skipped_unsafe.append({"entry": info.filename[:120], "reason": "Special file rejected."})
                    continue

            rel = sanitize_relative_path(info.filename)
            if not rel:
                skipped_unsafe.append({"entry": info.filename[:120], "reason": "Unsafe path rejected."})
                continue

            if is_excluded(rel):
                skipped_excluded += 1
                continue

            if len(extracted) >= MAX_FILES:
                raise ValueError(f"Archive exceeds maximum file limit ({MAX_FILES}).")

            if info.file_size > MAX_SINGLE_FILE_BYTES:
                skipped_unsafe.append({"entry": rel, "reason": "Single file exceeds size limit."})
                continue

            target = resolve_inside(dest_dir, rel)
            if not target:
                skipped_unsafe.append({"entry": rel, "reason": "Path escapes workspace."})
                continue

            target.parent.mkdir(parents=True, exist_ok=True)
            entry_bytes = 0
            with zf.open(info, "r") as src, open(target, "wb") as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    entry_bytes += len(chunk)
                    total_bytes += len(chunk)
                    if entry_bytes > MAX_SINGLE_FILE_BYTES:
                        dst.close()
                        target.unlink(missing_ok=True)
                        raise ValueError(f"Entry {rel} exceeded single-file byte limit.")
                    if total_bytes > MAX_UNCOMPRESSED_BYTES:
                        dst.close()
                        target.unlink(missing_ok=True)
                        raise ValueError("Archive exceeded uncompressed size limit (zip bomb protection).")
                    dst.write(chunk)
            os.chmod(target, 0o600)
            extracted.append(rel)

    return {
        "extracted_files": extracted,
        "skipped_excluded": skipped_excluded,
        "skipped_unsafe": skipped_unsafe,
        "total_bytes": total_bytes,
    }


@dataclass
class ScannerStatus:
    id: str
    name: str
    purpose: str
    available: bool
    version: Optional[str]
    detail: str


def _probe_binary(binary: str, version_args: list[str]) -> tuple[bool, Optional[str]]:
    if shutil.which(binary) is None:
        return False, None
    try:
        proc = subprocess.run(
            [binary, *version_args],
            capture_output=True,
            text=True,
            timeout=5,
            shell=False,
        )
        out = (proc.stdout or proc.stderr).strip().splitlines()
        return True, (out[0][:80] if out else "installed")
    except Exception:
        return False, None


def detect_scanners() -> list[dict[str, Any]]:
    specs = [
        ("semgrep", "Semgrep", "semgrep", ["--version"], "Source-code static security analysis"),
        ("gitleaks", "Gitleaks", "gitleaks", ["version"], "Exposed secrets and credential scanning"),
        ("trivy", "Trivy", "trivy", ["--version"], "Dependency CVEs and IaC misconfigurations"),
        ("bandit", "Bandit", "bandit", ["--version"], "Python-specific security analysis"),
    ]
    results: list[dict[str, Any]] = []
    for sid, name, binary, args, purpose in specs:
        ok, ver = _probe_binary(binary, args)
        results.append(
            asdict(
                ScannerStatus(
                    id=sid,
                    name=name,
                    purpose=purpose,
                    available=ok,
                    version=ver,
                    detail="Installed and ready." if ok else f"{binary} not installed on host PATH.",
                )
            )
        )
    return results


def _rel_path(raw_path: str, workspace: Path) -> str:
    try:
        return str(Path(raw_path).resolve().relative_to(workspace.resolve())).replace("\\", "/")
    except ValueError:
        return raw_path.replace("\\", "/")


def _norm_severity(raw: Optional[str]) -> str:
    s = (raw or "").lower()
    if s in ("critical", "error"):
        return "Critical"
    if s == "high":
        return "High"
    if s in ("medium", "warning"):
        return "Medium"
    if s == "low":
        return "Low"
    return "Info"


def run_semgrep(project_id: str, workspace: Path, detected_at: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ok, _ = _probe_binary("semgrep", ["--version"])
    if not ok:
        return {"id": "semgrep", "name": "Semgrep", "status": "unavailable", "findingCount": 0, "durationMs": None, "message": "semgrep not installed."}, []
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            ["semgrep", "--json", "--quiet", "--no-git-ignore", "--config", "auto", str(workspace)],
            capture_output=True, text=True, timeout=90, shell=False,
        )
        data = json.loads(proc.stdout or "{}")
        findings = []
        for item in (data.get("results") or [])[:200]:
            extra = item.get("extra") or {}
            start = item.get("start") or {}
            snippet, redacted = redact_secret_line(str(extra.get("lines") or "").strip()[:220])
            findings.append({
                "id": f"{project_id}-SEM-{secrets.token_hex(3)}",
                "projectId": project_id,
                "ruleId": str(item.get("check_id") or "SEMGREP"),
                "title": str(extra.get("message") or item.get("check_id") or "Semgrep finding")[:120],
                "category": "source_code",
                "severity": _norm_severity(extra.get("severity")),
                "filePath": _rel_path(str(item.get("path") or ""), workspace),
                "lineNumber": int(start.get("line") or 1),
                "evidenceSnippet": snippet,
                "scanner": "semgrep",
                "scannerLabel": "Semgrep",
                "confidence": "High",
                "verificationStatus": "confirmed_scanner",
                "description": str(extra.get("message") or "Flagged by Semgrep."),
                "whyItMatters": "Detected by Semgrep static pattern matching.",
                "recommendedFix": "Replace the unsafe construct with a parameterized or escaped equivalent.",
                "suggestedCode": "# Consult Semgrep rule documentation for the safe pattern",
                "isRedacted": redacted,
                "detectedAt": detected_at,
            })
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "semgrep", "name": "Semgrep", "status": "executed", "findingCount": len(findings), "durationMs": ms, "message": f"Returned {len(findings)} findings."}, findings
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "semgrep", "name": "Semgrep", "status": "failed", "findingCount": 0, "durationMs": ms, "message": str(exc)[:160]}, []


def run_gitleaks(project_id: str, workspace: Path, detected_at: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ok, _ = _probe_binary("gitleaks", ["version"])
    if not ok:
        return {"id": "gitleaks", "name": "Gitleaks", "status": "unavailable", "findingCount": 0, "durationMs": None, "message": "gitleaks not installed."}, []
    t0 = time.perf_counter()
    report_path = Path(tempfile.gettempdir()) / f"vulnai-gl-{secrets.token_hex(6)}.json"
    try:
        subprocess.run(
            ["gitleaks", "detect", "--no-git", "--source", str(workspace), "--report-format", "json", "--report-path", str(report_path), "--redact"],
            capture_output=True, text=True, timeout=60, shell=False,
        )
        raw = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else []
        findings = []
        for item in (raw if isinstance(raw, list) else [])[:200]:
            findings.append({
                "id": f"{project_id}-GL-{secrets.token_hex(3)}",
                "projectId": project_id,
                "ruleId": str(item.get("RuleID") or "GITLEAKS"),
                "title": str(item.get("Description") or "Exposed secret detected"),
                "category": "secret",
                "severity": "Critical",
                "filePath": _rel_path(str(item.get("File") or ""), workspace),
                "lineNumber": int(item.get("StartLine") or 1),
                "evidenceSnippet": str(item.get("Match") or "[REDACTED]")[:180],
                "scanner": "gitleaks",
                "scannerLabel": "Gitleaks",
                "confidence": "High",
                "verificationStatus": "confirmed_scanner",
                "description": str(item.get("Description") or "Potential exposed secret (redacted)."),
                "whyItMatters": "Exposed credentials allow unauthorized service access.",
                "recommendedFix": "Rotate the secret immediately and load it from environment variables.",
                "suggestedCode": "# Load secret from runtime environment",
                "isRedacted": True,
                "detectedAt": detected_at,
            })
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "gitleaks", "name": "Gitleaks", "status": "executed", "findingCount": len(findings), "durationMs": ms, "message": f"Returned {len(findings)} redacted findings."}, findings
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "gitleaks", "name": "Gitleaks", "status": "failed", "findingCount": 0, "durationMs": ms, "message": str(exc)[:160]}, []
    finally:
        report_path.unlink(missing_ok=True)


def run_trivy(project_id: str, workspace: Path, detected_at: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ok, _ = _probe_binary("trivy", ["--version"])
    if not ok:
        return {"id": "trivy", "name": "Trivy", "status": "unavailable", "findingCount": 0, "durationMs": None, "message": "trivy not installed."}, []
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            ["trivy", "fs", "--scanners", "vuln,misconfig", "--format", "json", "--quiet", str(workspace)],
            capture_output=True, text=True, timeout=90, shell=False,
        )
        data = json.loads(proc.stdout or "{}")
        findings = []
        for res in data.get("Results") or []:
            target = _rel_path(str(res.get("Target") or ""), workspace)
            for v in (res.get("Vulnerabilities") or [])[:100]:
                findings.append({
                    "id": f"{project_id}-TRV-{secrets.token_hex(3)}",
                    "projectId": project_id,
                    "ruleId": str(v.get("VulnerabilityID") or "TRIVY-VULN"),
                    "title": f"{v.get('PkgName', 'pkg')} {v.get('InstalledVersion', '')}: {v.get('Title') or v.get('VulnerabilityID')}"[:140],
                    "category": "dependency",
                    "severity": _norm_severity(v.get("Severity")),
                    "filePath": target,
                    "lineNumber": 1,
                    "evidenceSnippet": f"{v.get('PkgName')}@{v.get('InstalledVersion')}" + (f" -> fix: {v.get('FixedVersion')}" if v.get("FixedVersion") else ""),
                    "scanner": "trivy",
                    "scannerLabel": "Trivy",
                    "confidence": "High",
                    "verificationStatus": "confirmed_scanner",
                    "description": str(v.get("Description") or "Known dependency vulnerability."),
                    "whyItMatters": "Vulnerable dependencies can expose the app to public exploits.",
                    "recommendedFix": f"Upgrade to {v.get('FixedVersion')}" if v.get("FixedVersion") else "Review upstream advisory.",
                    "suggestedCode": f"{v.get('PkgName')}>={v.get('FixedVersion')}" if v.get("FixedVersion") else "# Check advisory",
                    "detectedAt": detected_at,
                })
            for m in (res.get("Misconfigurations") or [])[:100]:
                findings.append({
                    "id": f"{project_id}-TRVC-{secrets.token_hex(3)}",
                    "projectId": project_id,
                    "ruleId": str(m.get("ID") or "TRIVY-CFG"),
                    "title": str(m.get("Title") or "Configuration issue"),
                    "category": "configuration",
                    "severity": _norm_severity(m.get("Severity")),
                    "filePath": target,
                    "lineNumber": 1,
                    "evidenceSnippet": str(m.get("Message") or m.get("Title") or "")[:200],
                    "scanner": "trivy",
                    "scannerLabel": "Trivy",
                    "confidence": "High",
                    "verificationStatus": "confirmed_scanner",
                    "description": str(m.get("Description") or m.get("Message") or ""),
                    "whyItMatters": "Weak infrastructure or container defaults reduce isolation.",
                    "recommendedFix": str(m.get("Resolution") or "Harden configuration settings."),
                    "suggestedCode": "# Apply least-privilege configuration",
                    "detectedAt": detected_at,
                })
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "trivy", "name": "Trivy", "status": "executed", "findingCount": len(findings), "durationMs": ms, "message": f"Returned {len(findings)} findings."}, findings
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "trivy", "name": "Trivy", "status": "failed", "findingCount": 0, "durationMs": ms, "message": str(exc)[:160]}, []


def run_bandit(project_id: str, workspace: Path, detected_at: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    ok, _ = _probe_binary("bandit", ["--version"])
    if not ok:
        return {"id": "bandit", "name": "Bandit", "status": "unavailable", "findingCount": 0, "durationMs": None, "message": "bandit not installed."}, []
    if not any(workspace.rglob("*.py")):
        return {"id": "bandit", "name": "Bandit", "status": "skipped", "findingCount": 0, "durationMs": 0, "message": "No Python files found."}, []
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            ["bandit", "-r", str(workspace), "-f", "json", "-q"],
            capture_output=True, text=True, timeout=60, shell=False,
        )
        data = json.loads(proc.stdout or "{}")
        findings = []
        for item in (data.get("results") or [])[:200]:
            snippet, redacted = redact_secret_line(str(item.get("code") or "").strip()[:220])
            findings.append({
                "id": f"{project_id}-BND-{secrets.token_hex(3)}",
                "projectId": project_id,
                "ruleId": str(item.get("test_id") or "BANDIT"),
                "title": str(item.get("issue_text") or "Bandit Python issue")[:120],
                "category": "source_code",
                "severity": _norm_severity(item.get("issue_severity")),
                "filePath": _rel_path(str(item.get("filename") or ""), workspace),
                "lineNumber": int(item.get("line_number") or 1),
                "evidenceSnippet": snippet,
                "scanner": "bandit",
                "scannerLabel": "Bandit",
                "confidence": "High" if str(item.get("issue_confidence") or "").lower() == "high" else "Medium",
                "verificationStatus": "confirmed_scanner",
                "description": str(item.get("issue_text") or "Flagged by Bandit."),
                "whyItMatters": "Detected by Python AST inspection.",
                "recommendedFix": "Replace the unsafe Python call with a safer alternative.",
                "suggestedCode": "# Consult Bandit rule remediation guidance",
                "isRedacted": redacted,
                "detectedAt": detected_at,
            })
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "bandit", "name": "Bandit", "status": "executed", "findingCount": len(findings), "durationMs": ms, "message": f"Returned {len(findings)} findings."}, findings
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000)
        return {"id": "bandit", "name": "Bandit", "status": "failed", "findingCount": 0, "durationMs": ms, "message": str(exc)[:160]}, []
