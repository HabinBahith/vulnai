import unittest
import base64
import zipfile
from io import BytesIO
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend import magnitude_bridge


class BridgeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(magnitude_bridge.app)

    def test_bridge_health_is_local(self) -> None:
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["binding"], "127.0.0.1")

    def test_magnitude_health_parses_live_nested_ready_state(self) -> None:
        result = magnitude_bridge._extract_health_fields(
            {
                "service": "magnitude-acn",
                "version": "0.3.50",
                "state": {
                    "_tag": "Ready",
                    "hardware": {
                        "backend": "cuda",
                        "gpuName": "NVIDIA GeForce RTX 3050 Laptop GPU",
                    },
                },
            }
        )
        self.assertEqual(result["state"], "Ready")
        self.assertEqual(result["gpu"], "NVIDIA GeForce RTX 3050 Laptop GPU")
        self.assertEqual(result["backend"], "cuda")

    def test_cors_preflight_allows_exact_local_origin_and_private_network(self) -> None:
        response = self.client.options(
            "/api/magnitude/models",
            headers={
                "Origin": "http://127.0.0.1:3000",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Private-Network": "true",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["access-control-allow-origin"], "http://127.0.0.1:3000")
        self.assertEqual(response.headers["access-control-allow-private-network"], "true")

    def test_cors_rejects_unconfigured_origin(self) -> None:
        response = self.client.options(
            "/api/magnitude/models",
            headers={
                "Origin": "https://untrusted.invalid",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("access-control-allow-origin", response.headers)

    def test_workspace_rejects_paths_outside_configured_root(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            magnitude_bridge._validated_workspace("../")
        self.assertEqual(raised.exception.status_code, 400)

    def test_project_upload_preserves_nested_paths_and_lists_files(self) -> None:
        payload = {
            "name": "Nested test",
            "files": [
                {
                    "path": "src/main.py",
                    "content_base64": base64.b64encode(b"print('ok')\n").decode("ascii"),
                },
                {
                    "path": "config/settings.json",
                    "content_base64": base64.b64encode(b'{"enabled": true}\n').decode("ascii"),
                },
            ],
        }
        response = self.client.post("/api/projects", json=payload)
        self.assertEqual(response.status_code, 200)
        record = response.json()
        self.assertEqual(record["file_count"], 2)
        self.assertIn("Python", record["languages"])
        file_response = self.client.get(
            f"/api/projects/{record['project_id']}/file",
            params={"path": "src/main.py"},
        )
        self.assertEqual(file_response.status_code, 200)
        self.assertEqual(file_response.json()["content"], "print('ok')\n")
        self.assertEqual(self.client.delete(f"/api/projects/{record['project_id']}").status_code, 200)

    def test_project_upload_rejects_traversal(self) -> None:
        payload = {
            "name": "Unsafe",
            "files": [
                {
                    "path": "../../outside.py",
                    "content_base64": base64.b64encode(b"print('unsafe')").decode("ascii"),
                }
            ],
        }
        response = self.client.post("/api/projects", json=payload)
        self.assertEqual(response.status_code, 400)

    def test_zip_upload_extracts_and_rejects_malicious_paths(self) -> None:
        archive = BytesIO()
        with zipfile.ZipFile(archive, "w") as writer:
            writer.writestr("nested/app.py", "print('safe')\n")
        safe_payload = {
            "name": "ZIP test",
            "archive_base64": base64.b64encode(archive.getvalue()).decode("ascii"),
        }
        safe = self.client.post("/api/projects/zip", json=safe_payload)
        self.assertEqual(safe.status_code, 200)
        record = safe.json()
        self.assertEqual(record["file_count"], 1)
        self.assertEqual(self.client.delete(f"/api/projects/{record['project_id']}").status_code, 200)

        malicious = BytesIO()
        with zipfile.ZipFile(malicious, "w") as writer:
            writer.writestr("../../outside.txt", "unsafe")
        response = self.client.post(
            "/api/projects/zip",
            json={
                "name": "Malicious",
                "archive_base64": base64.b64encode(malicious.getvalue()).decode("ascii"),
            },
        )
        self.assertEqual(response.status_code, 400)

    def test_patch_requires_original_match_approve_and_revert(self) -> None:
        upload = self.client.post("/api/projects", json={
            "name": "Patch test",
            "files": [{
                "path": "src/app.py",
                "content_base64": base64.b64encode(b"print('before')\n").decode("ascii"),
            }],
        })
        self.assertEqual(upload.status_code, 200)
        project_id = upload.json()["project_id"]
        proposed = self.client.post(
            f"/api/projects/{project_id}/patches",
            json={
                "project_id": project_id,
                "finding_id": "finding_test",
                "file": "src/app.py",
                "original": "print('before')\n",
                "proposed": "print('after')\n",
                "explanation": "Test correction",
            },
        )
        self.assertEqual(proposed.status_code, 200)
        patch_id = proposed.json()["patch_id"]
        approved = self.client.post(f"/api/projects/{project_id}/patches/{patch_id}/approve")
        self.assertEqual(approved.status_code, 200)
        self.assertEqual(approved.json()["status"], "approved")
        reverted = self.client.post(f"/api/projects/{project_id}/patches/{patch_id}/revert")
        self.assertEqual(reverted.status_code, 200)
        self.assertEqual(reverted.json()["status"], "reverted")
        self.assertEqual(
            self.client.get(
                f"/api/projects/{project_id}/file",
                params={"path": "src/app.py"},
            ).json()["content"],
            "print('before')\n",
        )
        self.assertEqual(self.client.delete(f"/api/projects/{project_id}").status_code, 200)

    def test_opencode_session_id_rejects_path_separators(self) -> None:
        with self.assertRaises(HTTPException) as raised:
            magnitude_bridge._validate_opencode_id("../etc", "session ID")
        self.assertEqual(raised.exception.status_code, 400)

    def test_opencode_health_reports_live_server_version(self) -> None:
        response = httpx.Response(200, json={"version": "test-version"})
        with patch.object(
            magnitude_bridge,
            "_opencode_request",
            new=AsyncMock(return_value=response),
        ):
            result = self.client.get("/api/opencode/health").json()
        self.assertTrue(result["connected"])
        self.assertEqual(result["version"], "test-version")

    def test_opencode_session_uses_current_api_and_asks_before_edits_or_shell(self) -> None:
        response = httpx.Response(
            200,
            json={"data": {"id": "ses_test", "location": {"directory": str(magnitude_bridge.WORKSPACE_ROOT)}}},
        )
        with patch.object(magnitude_bridge, "_opencode_request", new=AsyncMock(return_value=response)) as request:
            result = self.client.post(
                "/api/opencode/sessions",
                json={"directory": str(magnitude_bridge.WORKSPACE_ROOT), "title": "VULNAI test"},
            )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["session_id"], "ses_test")
        args = request.await_args
        self.assertEqual(args.args[:2], ("POST", "/api/session"))
        self.assertEqual(args.kwargs["body"]["agent"], "plan")
        self.assertEqual(args.kwargs["body"]["location"]["directory"], str(magnitude_bridge.WORKSPACE_ROOT))
        rules = args.kwargs["body"]["permissions"]
        self.assertEqual({rule["action"] for rule in rules}, {"edit", "bash"})
        self.assertTrue(all(rule["effect"] == "ask" for rule in rules))

    def test_opencode_permission_reply_uses_current_route_and_never_grants_always(self) -> None:
        session_response = httpx.Response(
            200,
            json={
                "data": {
                    "id": "ses_test",
                    "location": {"directory": str(magnitude_bridge.WORKSPACE_ROOT)},
                }
            },
        )
        reply_response = httpx.Response(204)
        with patch.object(
            magnitude_bridge,
            "_opencode_request",
            new=AsyncMock(side_effect=[session_response, reply_response]),
        ) as request:
            result = self.client.post(
                "/api/opencode/sessions/ses_test/permissions/perm_test",
                json={"response": "once"},
            )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["response"], "once")
        self.assertEqual(request.await_args_list[1].args[:2], (
            "POST",
            "/api/session/ses_test/permission/perm_test/reply",
        ))
        self.assertEqual(request.await_args_list[1].kwargs["body"], {"decision": "once"})

    def test_opencode_investigation_queues_current_prompt_api_in_plan_mode(self) -> None:
        create_response = httpx.Response(200, json={"data": {"id": "ses_test"}})
        prompt_response = httpx.Response(200, json={"data": {"id": "msg_test"}})
        with (
            patch.object(
                magnitude_bridge,
                "_opencode_request",
                new=AsyncMock(side_effect=[create_response, prompt_response]),
            ) as request,
            patch.object(magnitude_bridge, "_wait_for_opencode_session", new=AsyncMock()),
        ):
            result = self.client.post(
                "/api/opencode/investigate",
                json={
                    "finding_title": "Unsafe query",
                    "rule_id": "SQL001",
                    "severity": "High",
                    "filename": "src/query.py",
                    "line_number": 12,
                    "evidence": "query = input",
                    "explanation": "Untrusted value reaches SQL.",
                    "recommended_fix": "Use parameters.",
                },
            )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["session_id"], "ses_test")
        self.assertEqual(request.await_args_list[1].args[:2], (
            "POST",
            "/api/session/ses_test/prompt",
        ))
        prompt_body = request.await_args_list[1].kwargs["body"]
        self.assertIn("read-only Plan mode", prompt_body["text"])
        self.assertEqual(prompt_body["delivery"], "steer")

    def test_opencode_response_reads_current_message_content_envelope(self) -> None:
        session_response = httpx.Response(
            200,
            json={
                "data": {
                    "id": "ses_test",
                    "location": {"directory": str(magnitude_bridge.WORKSPACE_ROOT)},
                    "time": {},
                }
            },
        )
        messages_response = httpx.Response(
            200,
            json={
                "data": [
                    {
                        "type": "assistant",
                        "id": "msg_test",
                        "content": [{"type": "text", "text": "Proposed read-only analysis."}],
                    }
                ],
                "cursor": {"next": None, "previous": None},
            },
        )
        with patch.object(
            magnitude_bridge,
            "_opencode_request",
            new=AsyncMock(side_effect=[session_response, messages_response]),
        ):
            result = self.client.get("/api/opencode/sessions/ses_test/response")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["response"], "Proposed read-only analysis.")
        self.assertEqual(result.json()["directory"], str(magnitude_bridge.WORKSPACE_ROOT))

    def test_legacy_companion_routes_are_available_on_unified_bridge(self) -> None:
        paths = {route.path for route in magnitude_bridge.app.routes if hasattr(route, "path")}
        self.assertIn("/api/providers/test", paths)
        self.assertIn("/api/inference/chat", paths)
        self.assertIn("/api/magnitude/chat", paths)
        self.assertIn("/api/opencode/investigate", paths)


if __name__ == "__main__":
    unittest.main()
