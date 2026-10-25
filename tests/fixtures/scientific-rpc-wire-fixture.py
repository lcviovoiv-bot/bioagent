"""Temporary real HTTP/vault endpoint for the opt-in Windows-to-WSL test.

The executor is intentionally synthetic: this verifies the cross-language
custody wire contract, not model execution or Linux sandbox isolation.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "biomni-worker"))
import rpc_server as rpc
from scientific_data import ScientificDataStore


def main() -> None:
    token = os.environ["BIOGENIUS_TEST_RPC_TOKEN"]
    owner_root = Path(tempfile.mkdtemp(prefix="biogenius-scientific-wire-"))
    data_root = owner_root / "data"
    store = ScientificDataStore(data_root)
    execution_count = 0

    def executor(plan, budget, config, run_id, revision):
        nonlocal execution_count
        execution_count += 1
        data = plan["_scientificData"]
        context = data["stagedInputs"]
        resolved = store.resolve(context, data["inputReceipts"])
        assert len(resolved) == 1
        (input_path, input_sha), = resolved.values()
        assert hashlib.sha256(input_path.read_bytes()).hexdigest() == input_sha
        payload = json.dumps({"custody": "verified", "inputSha256": input_sha}, sort_keys=True).encode() + b"\n"
        export_root = owner_root / "exports" / run_id
        export_root.mkdir(mode=0o700, parents=True)
        output_path = export_root / "result.json"
        output_path.write_bytes(payload)
        artifact = {"name": "result.json", "mime": "application/json", "size": len(payload),
                    "sha256": hashlib.sha256(payload).hexdigest(), "path": str(output_path)}
        public = store.publish(context, [artifact], export_root, data["outputFiles"])
        return {"status": "completed", "text": "synthetic custody fixture", "toolCalls": execution_count,
                "artifacts": public}

    config = rpc.Config(token=token, db_path=owner_root / "rpc.sqlite3", enabled=True,
        sandbox_policy=rpc.A1_BROKER_POLICY, max_cpu_seconds=60, max_memory_mb=1024,
        max_tool_calls=12, execution_timeout=60, duplicate_wait=5,
        source_root=ROOT / "upstream" / "biomni", data_path=data_root, service_uid=os.getuid(),
        egress_policy="broker-only-v1", https_proxy="", a1_broker_enabled=True,
        a1_broker_client_config=owner_root / "unused-client-config.json", a1_data_enabled=True)
    app = rpc.RpcApplication(config, executor=executor, preflight_fn=lambda _config: None)
    base_handler = rpc.make_handler(app)
    shutdown_event = threading.Event()

    class FixtureHandler(base_handler):
        def do_GET(self):
            if self.path == "/__fixture_count":
                payload = json.dumps({"executorCalls": execution_count}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            super().do_GET()

        def do_POST(self):
            if self.path == "/__fixture_shutdown":
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()
                shutdown_event.set()
                return
            super().do_POST()

    server = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        print(json.dumps({"port": server.server_address[1]}), flush=True)
        shutdown_event.wait(90)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
        import shutil
        shutil.rmtree(owner_root)


if __name__ == "__main__":
    main()
