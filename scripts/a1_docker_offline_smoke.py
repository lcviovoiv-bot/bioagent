"""Run only fixed, local, unprivileged Docker fixtures; never contacts a model."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import secrets
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from a1_docker_offline_probe import IMAGE_ID, OfflineProbe, ProbeJournal


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--docker-executable", required=True)
    parser.add_argument("--docker-config", required=True)
    parser.add_argument("--docker-host", required=True)
    parser.add_argument("--journal", required=True)
    args = parser.parse_args()
    journal = Path(args.journal)
    # No existing database is ever opened or overwritten by this helper.
    with journal.open("x", encoding="utf-8"):
        pass
    runner = OfflineProbe(journal=ProbeJournal(journal), docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    evidence = {"schemaVersion": 1, "fixtureImageId": IMAGE_ID, "results": [],
                "a1Executed": False, "productionReady": False}
    expected = {"success": "completed", "timeout": "deadline_reached", "cancel": "cancel_requested", "nonzero": "failed"}
    for label, case in [("success", "success"), ("timeout", "wait"), ("cancel", "wait"), ("nonzero", "scratch_exhaustion")]:
        key = f"probe-{secrets.token_hex(8)}-{label}"
        cancel = threading.Event()
        def cancel_after_running():
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline and not cancel.is_set():
                try:
                    if runner.journal.get(key)[3] == "running":
                        cancel.set()
                        return
                except Exception:
                    pass
                time.sleep(0.05)
        thread = threading.Thread(target=cancel_after_running, daemon=True) if label == "cancel" else None
        if thread: thread.start()
        try:
            result = runner.run(run_key=key, case=case, timeout_seconds=1.5 if label == "timeout" else 8,
                                cancel=cancel if thread else None)
        except Exception as error:
            result = {"outcome": "unknown", "docker_container_removed": "unknown", "a1_cleanup_proof": "unknown", "errorType": type(error).__name__}
            try:
                result["reconcile"] = runner.reconcile_remove(key)
            except Exception:
                result["reconcile"] = {"outcome": "unknown", "docker_container_removed": "unknown"}
        finally:
            if thread:
                cancel.set()
                thread.join(timeout=1)
        evidence["results"].append({"case": label, **result})
    print(json.dumps(evidence, sort_keys=True))
    return 0 if all(item["outcome"] == expected[item["case"]] and item["docker_container_removed"] is True
                    and item["a1_cleanup_proof"] == "unknown" for item in evidence["results"]) else 1

if __name__ == "__main__":
    raise SystemExit(main())
