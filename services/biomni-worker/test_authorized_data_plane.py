"""Authorized loopback data plane: vault bytes show up at /inputs and come back as artifacts."""
from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
import unittest
import uuid
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
SPEC = importlib.util.spec_from_file_location("biomni_rpc_server_data_plane", HERE / "rpc_server.py")
assert SPEC and SPEC.loader
rpc = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = rpc
SPEC.loader.exec_module(rpc)

from a1_authorized_dispatch import canonical_digest  # noqa: E402
from input_vault import InputVault  # noqa: E402


TOKEN = "test-only-token-value-with-more-than-32-characters"
PAYLOAD = b"sample-input-bytes\n"


def _identity(run_id: str, input_hash: str, payload: bytes = PAYLOAD) -> dict:
    return {
        "runId": run_id, "revision": 1, "inputHash": input_hash, "ownerId": "owner1", "projectId": "project1",
        "fileId": "sample1", "name": "sample.txt", "sha256": hashlib.sha256(payload).hexdigest(), "sizeBytes": len(payload),
    }


def _plan(operations: list[dict] | None, outputs: list[str]) -> dict:
    params = {"execution": "a1", "goal": "bind the approved input", "inputFileIds": ["sample1"], "outputFiles": outputs}
    if operations is not None:
        params["dataPlane"] = {"schema": 1, "operations": operations}
    return {"planId": "plan1", "pipelineId": "biomni-v1", "params": params}


class LoopbackDataPlaneTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(prefix="biomni-authorized-plane-")
        self.root = Path(self.temp.name)
        self.config = rpc.Config(
            token=TOKEN, db_path=self.root / "rpc.sqlite3", enabled=True, sandbox_policy="bwrap-cgroup-v2-deny-v1",
            max_cpu_seconds=120, max_memory_mb=4096, max_tool_calls=12, execution_timeout=60, duplicate_wait=2,
            source_root=self.root, data_path=self.root, service_uid=os.getuid(), egress_policy="deny-all-v1",
            https_proxy="", a1_data_enabled=True, tool_sandbox_enabled=True,
        )
        self.calls = 0

        def executor(*_args, **_kwargs):
            self.calls += 1
            raise AssertionError("legacy executor entered")

        self.app = rpc.RpcApplication(self.config, executor, lambda _config: None)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), rpc.make_handler(self.app))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"
        self._env = os.environ.get("BIOMNI_A1_AUTHORIZED_DATA_PLANE")

    def tearDown(self) -> None:
        self.server.shutdown()
        self.thread.join(timeout=5)
        if self._env is None:
            os.environ.pop("BIOMNI_A1_AUTHORIZED_DATA_PLANE", None)
        else:
            os.environ["BIOMNI_A1_AUTHORIZED_DATA_PLANE"] = self._env
        self.temp.cleanup()

    def _request(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None):
        request = Request(self.base + path, data=body, headers=headers or {}, method=method)
        try:
            with urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            return error.code, json.loads(error.read().decode("utf-8"))

    def _auth(self, extra: dict | None = None) -> dict:
        headers = {"Authorization": f"Bearer {TOKEN}"}
        if extra:
            headers.update(extra)
        return headers

    def test_unconfigured_plane_stays_unavailable_and_does_not_execute(self) -> None:
        os.environ.pop("BIOMNI_A1_AUTHORIZED_DATA_PLANE", None)
        status, body = self._request("POST", "/v2/authorized-runs/execute", b"{}", self._auth({
            "Content-Type": "application/json", "Idempotency-Key": f"{uuid.uuid4()}:1",
            "X-Biomni-Execution-Ticket": "BAEG2.not-a-grant",
        }))
        self.assertEqual(status, 503)
        self.assertEqual(body, {"error": "authorized_dispatch_unavailable"})
        self.assertEqual(self.calls, 0)

    def test_false_broker_name_is_not_a_plane(self) -> None:
        os.environ["BIOMNI_A1_AUTHORIZED_DATA_PLANE"] = "https://broker-preprod.bioagent.cloud"
        status, body = self._request("POST", "/v2/authorized-runs/execute", b"{}", self._auth({
            "Content-Type": "application/json", "Idempotency-Key": f"{uuid.uuid4()}:1",
        }))
        self.assertEqual(status, 503)
        self.assertEqual(body, {"error": "authorized_data_plane_invalid"})
        self.assertEqual(self.calls, 0)

    def test_input_upload_names_a_protocol_skew_apart_from_a_bad_payload(self) -> None:
        # A process still running the pre-rename contract reads a header this
        # server no longer looks at, so the request arrives with no metadata at
        # all. Reporting that as `scientific_input_metadata_invalid` (the same
        # code a corrupt payload earns) made a stale rpc process look like a
        # base64 bug in the worker, so the absent-header case gets its own code.
        run_id = str(uuid.uuid4())
        encoded = base64.b64encode(json.dumps(_identity(run_id, "ab" * 32)).encode("utf-8")).decode("ascii")
        for label, headers in (
            ("missing", {}),
            # The header name must match exactly. A near miss that looks right
            # is still rejected, so the two sides cannot drift apart unnoticed.
            ("near-miss", {"X-BioAgent-Input-Metadata": encoded}),
        ):
            status, body = self._request(
                "POST", f"/v1/approved-runs/{run_id}/inputs/1/sample1", PAYLOAD,
                self._auth({"Content-Type": "application/octet-stream", **headers}))
            self.assertEqual(status, 400, label)
            self.assertEqual(body, {"error": "scientific_input_metadata_missing"}, label)
        status, body = self._request(
            "POST", f"/v1/approved-runs/{run_id}/inputs/1/sample1", PAYLOAD,
            self._auth({"Content-Type": "application/octet-stream", "X-Biomni-Input-Metadata": "not base64!"}))
        self.assertEqual(status, 400)
        self.assertEqual(body, {"error": "scientific_input_metadata_invalid"})

    def test_bound_input_is_visible_in_the_sandbox_and_artifact_matches(self) -> None:
        os.environ["BIOMNI_A1_AUTHORIZED_DATA_PLANE"] = "loopback"
        run_id = str(uuid.uuid4())
        input_hash = "ab" * 32
        identity = _identity(run_id, input_hash)
        upload_headers = self._auth({
            "Content-Type": "application/octet-stream",
            "X-Biomni-Input-Metadata": base64.b64encode(json.dumps(identity).encode("utf-8")).decode("ascii"),
        })
        status, receipt = self._request(
            "POST", f"/v1/approved-runs/{run_id}/inputs/1/sample1", PAYLOAD, upload_headers)
        self.assertEqual(status, 200, receipt)
        body = {
            "runId": run_id, "revision": 1, "inputHash": input_hash,
            "budget": {"cpuSeconds": 30, "memoryMb": 256, "maxToolCalls": 2},
            "plan": _plan([
                {"op": "copy", "input": "sample1", "output": "copy.txt"},
                {"op": "sha256", "input": "sample1", "output": "digest.txt"},
            ], ["copy.txt", "digest.txt"]),
            "stagedInputs": {key: identity[key] for key in ("runId", "revision", "inputHash", "ownerId", "projectId")} | {"inputs": [identity]},
            "inputReceipts": [{"fileId": "sample1", "receiptId": receipt["receiptId"], "identityDigest": receipt["identityDigest"]}],
        }
        digest = canonical_digest(body)
        dispatch = hashlib.sha256(b"loopback:" + digest.encode("ascii")).hexdigest()
        holder = json.dumps({"executionId": run_id, "instance": "a1-loopback", "startNonce": digest, "epoch": 1}, separators=(",", ":"))
        encoded = json.dumps(body).encode("utf-8")
        headers = self._auth({
            "Content-Type": "application/json", "Idempotency-Key": f"{run_id}:1",
            "X-Biomni-Execution-Ticket": f"BAEG2.{dispatch}", "X-Biomni-Dispatch-Id": dispatch,
            "X-Biomni-Execution-Holder": holder, "X-Biomni-Request-Digest": digest,
        })
        def boom(*_args, **_kwargs):
            raise AssertionError("model broker was contacted")
        import a1_control_adapter
        import a1_control_main
        originals = (a1_control_adapter.create_broker_llm, a1_control_main.create_broker_llm)
        try:
            a1_control_adapter.create_broker_llm = boom
            a1_control_main.create_broker_llm = boom
            status, result = self._request("POST", "/v2/authorized-runs/execute", encoded, headers)
        finally:
            a1_control_adapter.create_broker_llm, a1_control_main.create_broker_llm = originals
        self.assertEqual(status, 200, result)
        self.assertEqual(result["status"], "completed")
        self.assertIn("/inputs/f_sample1", result["text"])
        self.assertIn(identity["sha256"], result["text"])
        self.assertNotIn(str(self.root), result["text"])
        self.assertEqual(result["inputsMounted"], ["/inputs/f_sample1"])
        self.assertEqual(self.calls, 0)
        by_name = {item["name"]: item for item in result["artifacts"]}
        self.assertEqual(set(by_name), {"copy.txt", "digest.txt"})
        self.assertNotIn("_vaultIdentity", json.dumps(result))
        copy = self._artifact(run_id, by_name["copy.txt"])
        self.assertEqual(copy, PAYLOAD)
        digest_file = self._artifact(run_id, by_name["digest.txt"])
        self.assertEqual(digest_file, (identity["sha256"] + "\n").encode("ascii"))
        again, replay = self._request("POST", "/v2/authorized-runs/execute", encoded, headers)
        self.assertEqual(again, 200, replay)
        self.assertEqual(replay["artifacts"], result["artifacts"])

    def test_missing_receipt_and_unbound_output_do_not_succeed(self) -> None:
        os.environ["BIOMNI_A1_AUTHORIZED_DATA_PLANE"] = "loopback"
        run_id = str(uuid.uuid4())
        input_hash = "cd" * 32
        identity = _identity(run_id, input_hash, b"other\n")
        body = {
            "runId": run_id, "revision": 1, "inputHash": input_hash,
            "budget": {"cpuSeconds": 30, "memoryMb": 256, "maxToolCalls": 2},
            "plan": _plan([{"op": "copy", "input": "sample1", "output": "copy.txt"}], ["copy.txt"]),
            "stagedInputs": {key: identity[key] for key in ("runId", "revision", "inputHash", "ownerId", "projectId")} | {"inputs": [identity]},
            "inputReceipts": [{"fileId": "sample1", "receiptId": str(uuid.uuid4()), "identityDigest": "a" * 64}],
        }
        status, result = self._execute(body)
        self.assertEqual(status, 422, result)
        self.assertNotEqual(result.get("status"), "completed")
        self.assertNotIn("artifacts", result)
        unbound = dict(body)
        unbound["inputReceipts"] = [{"fileId": "sample1", "receiptId": str(uuid.uuid4()), "identityDigest": InputVault._identity_digest(identity)}]
        unbound["plan"] = _plan(None, ["copy.txt"])
        status, result = self._execute(unbound)
        self.assertEqual(status, 422, result)
        self.assertEqual(result, {"error": "authorized_data_plane_unbound"})
        self.assertEqual(self.calls, 0)

    def _execute(self, body: dict) -> tuple[int, dict]:
        digest = canonical_digest(body)
        dispatch = hashlib.sha256(b"loopback:" + digest.encode("ascii")).hexdigest()
        holder = json.dumps({"executionId": body["runId"], "instance": "a1-loopback", "startNonce": digest, "epoch": 1}, separators=(",", ":"))
        return self._request("POST", "/v2/authorized-runs/execute", json.dumps(body).encode("utf-8"), self._auth({
            "Content-Type": "application/json", "Idempotency-Key": f"{body['runId']}:1",
            "X-Biomni-Execution-Ticket": f"BAEG2.{dispatch}", "X-Biomni-Dispatch-Id": dispatch,
            "X-Biomni-Execution-Holder": holder, "X-Biomni-Request-Digest": digest,
        }))

    def _artifact(self, run_id: str, descriptor: dict) -> bytes:
        receipt_id, identity_digest = descriptor["uri"].removeprefix("biomni-rpc-artifact:").split(":")
        request = Request(
            f"{self.base}/v1/approved-runs/{run_id}/artifacts/1/{receipt_id}",
            headers=self._auth({"X-Biomni-Artifact-Digest": identity_digest}),
        )
        with urlopen(request, timeout=30) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(int(response.headers["Content-Length"]), descriptor["sizeBytes"])
            return response.read()


if __name__ == "__main__":
    unittest.main()
