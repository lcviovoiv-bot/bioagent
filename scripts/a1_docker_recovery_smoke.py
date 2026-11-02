"""Exercise conservative journal recovery with an injected cleanup response loss.

Does not stop Docker or access existing containers. Not an A1 execution or a
real daemon restart test. Only the fixed offline Alpine fixture is launched.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import secrets
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
import a1_docker_cleanup as cleanup
from a1_docker_offline_probe import IMAGE_ID, OfflineProbe, ProbeJournal


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--docker-executable", required=True)
    parser.add_argument("--docker-config", required=True)
    parser.add_argument("--docker-host", required=True)
    parser.add_argument("--journal", required=True)
    args = parser.parse_args()
    path = Path(args.journal)
    with path.open("x", encoding="utf-8"):
        pass
    runner = OfflineProbe(journal=ProbeJournal(path), docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    key = "probe-recovery-" + secrets.token_hex(8)
    initial = {"outcome": "unknown", "docker_container_removed": False}
    recovered = {"outcome": "unknown", "docker_container_removed": "unknown"}
    try:
        # Simulate an unavailable/ambiguous cleanup response while leaving this
        # fixture's own exact container untouched for the recovery path.
        with patch.object(cleanup, "remove_owned_container", return_value=cleanup.CleanupResult("unknown")):
            initial = runner.run(run_key=key, case="success", timeout_seconds=8)
    finally:
        # Patch has ended; only exact identity plus random owner can be removed.
        try:
            recovered = runner.reconcile_remove(key)
        except Exception:
            pass
    evidence = {"schemaVersion": 1, "fixtureImageId": IMAGE_ID, "injectedCleanupResponseLoss": True,
        "initialOutcome": initial["outcome"], "initialRemoval": initial["docker_container_removed"],
        "recoveredOutcome": recovered["outcome"], "recoveredRemoval": recovered["docker_container_removed"],
        "a1CleanupProof": "unknown", "realDaemonRestartTested": False, "a1Executed": False, "productionReady": False}
    print(json.dumps(evidence, sort_keys=True))
    return 0 if (evidence["initialOutcome"] == "unknown" and evidence["initialRemoval"] is False
                 and evidence["recoveredOutcome"] == "unknown" and evidence["recoveredRemoval"] == "confirmed") else 1

if __name__ == "__main__":
    raise SystemExit(main())
