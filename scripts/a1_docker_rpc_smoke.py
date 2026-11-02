"""In-process RPC + real offline Docker fixture; never enables production A1.

The injected executor is a fixed synthetic sleep fixture. The test explicitly
bypasses A1 preflight and intentionally reports unknown after Docker removal,
because daemon removal alone is not an A1 cleanup proof.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import secrets
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
import rpc_server as rpc
from a1_docker_offline_probe import OfflineProbe, ProbeJournal


def main() -> int:
    parser = argparse.ArgumentParser()
    for name in ("docker-executable", "docker-config", "docker-host", "journal", "rpc-db"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    for path in (Path(args.journal), Path(args.rpc_db)):
        with path.open("x", encoding="utf-8"):
            pass
    journal = ProbeJournal(Path(args.journal))
    probe = OfflineProbe(journal=journal, docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    probe_key = "probe-rpc-" + secrets.token_hex(8)
    run_id = "00000000-0000-4000-8000-000000000081"
    key = run_id + ":1"
    stop = threading.Event()
    observed: dict = {}
    config = rpc.Config(token="synthetic-local-only", db_path=Path(args.rpc_db), enabled=True,
        sandbox_policy=rpc.A1_BROKER_POLICY, max_cpu_seconds=60, max_memory_mb=512,
        max_tool_calls=2, execution_timeout=30, duplicate_wait=1, source_root=Path(args.rpc_db).parent,
        data_path=Path(args.rpc_db).parent, service_uid=None, egress_policy="broker-only-v1", https_proxy="")
    body = {"runId": run_id, "revision": 1, "inputHash": "a" * 64,
        "budget": {"cpuSeconds": 10, "memoryMb": 128, "maxToolCalls": 1},
        "plan": {"planId": "synthetic", "pipelineId": "synthetic", "params": {}}}
    def executor(_plan, _budget, _config, _run_id, _revision):
        observed["fixture"] = probe.run(run_key=probe_key, case="wait", timeout_seconds=8, cancel=stop)
        # No A1 process-tree cleanup proof or ledger closure is available here.
        raise rpc.RpcError(409, "execution_outcome_unknown")
    def cancel_executor(cancel_key):
        if cancel_key != key: raise RuntimeError("unexpected synthetic key")
        stop.set()
    app = rpc.RpcApplication(config, executor=executor, preflight_fn=lambda _config: None,
                             cancel_executor=cancel_executor)
    def execute():
        try:
            app.execute(body, key)
            observed["execution"] = "unexpected_success"
        except rpc.RpcError as error:
            observed["execution"] = error.code
        except Exception:
            observed["execution"] = "unexpected_exception"
    thread = threading.Thread(target=execute, daemon=True)
    thread.start()
    cancellation = "not_requested"
    try:
        deadline = time.monotonic() + 8
        running_observed = False
        while time.monotonic() < deadline:
            try:
                if journal.get(probe_key)[3] == "running":
                    running_observed = True
                    break
            except Exception:
                pass
            if not thread.is_alive(): break
            time.sleep(0.05)
        if thread.is_alive() and running_observed:
            status, response = app.cancel(run_id, key)
            cancellation = response.get("status", "invalid") if status == 202 else "invalid"
        thread.join(timeout=12)
        if thread.is_alive():
            observed["execution"] = "thread_not_finished"
        try:
            _, status = app.get_status(run_id, key)
            observed["rpcStatus"] = status["status"]
            observed["rpcCleanupClaimed"] = "cleanupVerified" in status
        except rpc.RpcError:
            observed["rpcStatus"] = "unavailable"
            observed["rpcCleanupClaimed"] = False
        try:
            app.execute(body, key)
            observed["retry"] = "unexpectedly_allowed"
        except rpc.RpcError as error:
            observed["retry"] = error.code
    finally:
        stop.set()
        thread.join(timeout=12)
        if thread.is_alive():
            # Never reconcile concurrently with a create/start still in flight.
            # The private journal and probe key remain for an operator to check.
            observed["reconcile"] = {"outcome": "unknown", "docker_container_removed": "unknown"}
        elif (observed.get("fixture") or {}).get("docker_container_removed") is True:
            observed["reconcile"] = {"outcome": "unknown", "docker_container_removed": "already_confirmed"}
        else:
            try:
                observed["reconcile"] = probe.reconcile_remove(probe_key)
            except Exception:
                observed["reconcile"] = {"outcome": "unknown", "docker_container_removed": "unknown"}
    fixture = observed.get("fixture") or {}
    evidence = {"schemaVersion": 1, "probeKey": probe_key, "threadAlive": thread.is_alive(),
        "reconcile": observed["reconcile"], "preflightBypassedForFixture": True, "realA1Executed": False,
        "productionReady": False, "cancellation": cancellation, "execution": observed.get("execution"),
        "rpcStatus": observed.get("rpcStatus"), "rpcCleanupClaimed": observed.get("rpcCleanupClaimed"),
        "retry": observed.get("retry"), "fixtureOutcome": fixture.get("outcome"),
        "dockerRemoval": fixture.get("docker_container_removed"), "a1CleanupProof": fixture.get("a1_cleanup_proof")}
    print(json.dumps(evidence, sort_keys=True))
    return 0 if (not thread.is_alive() and cancellation == "cancellation_requested"
        and evidence["execution"] == "execution_outcome_unknown" and evidence["rpcStatus"] == "execution_unknown"
        and evidence["rpcCleanupClaimed"] is False and evidence["retry"] == "execution_outcome_unknown"
        and evidence["fixtureOutcome"] == "cancel_requested" and evidence["dockerRemoval"] is True
        and evidence["a1CleanupProof"] == "unknown") else 1

if __name__ == "__main__":
    raise SystemExit(main())
