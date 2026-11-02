import importlib.util
import os
import sys
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
worker = root / "services" / "biomni-worker"
sys.path.insert(0, str(worker))
import a1_docker_offline_probe as probe
import a1_docker_policy as policy
import a1_docker_cleanup as cleanup


class ProbeRecoveryTest(unittest.TestCase):
    def setUp(self):
        self.path = Path(tempfile.mkdtemp(dir=os.environ.get("BIOAGENT_TEST_TMPDIR")))
        self.addCleanup(self.remove_temp)
        self.journal = probe.ProbeJournal(self.path / "probe.db")
        self.driver = probe.OfflineProbe(journal=self.journal, docker_executable=str(self.path / "docker"),
                                         docker_config=str(self.path), daemon_host="test-daemon")
        self.owner = "a" * 64
        self.cid = "b" * 64
        budget = policy.ResourceEnvelope(160, 32, 128, 500, 250, 250, 1000, 32, 1, 10)
        argv = policy.payload_create_argv("recover-1", probe.IMAGE, budget)
        self.name = argv[argv.index("--name") + 1]
        self.journal.claim("recover-1", self.owner, self.name)

    def remove_temp(self):
        (self.path / "probe.db").unlink(missing_ok=True)
        self.path.rmdir()

    def info(self, owner=None, name=None, cid=None):
        return {"Id": cid or self.cid, "Name": "/" + (name or self.name),
                "Config": {"Labels": {cleanup.OWNER_LABEL: owner or self.owner}}}

    def test_real_generated_name_reconciles_exact_owner_and_leaves_outcome_unknown(self):
        with patch.object(self.driver, "_inspect", return_value=self.info()) as inspect, \
             patch.object(cleanup, "remove_owned_container", return_value=cleanup.CleanupResult("confirmed")) as remove:
            result = self.driver.reconcile_remove("recover-1")
        self.assertEqual(result, {"outcome": "unknown", "docker_container_removed": "confirmed"})
        inspect.assert_called_once_with("container", self.name)
        self.assertEqual(remove.call_args.kwargs["container_id"], self.cid)
        self.assertEqual(self.journal.get("recover-1")[2:], (self.cid, "unknown"))

    def test_mismatch_or_daemon_failure_never_removes(self):
        for info in (self.info(owner="c" * 64), self.info(name="bioagent-a1-" + "d" * 32)):
            with patch.object(self.driver, "_inspect", return_value=info), \
                 patch.object(cleanup, "remove_owned_container") as remove:
                self.assertEqual(self.driver.reconcile_remove("recover-1")["outcome"], "unknown")
                remove.assert_not_called()
        with patch.object(self.driver, "_inspect", side_effect=probe.ProbeError("docker_unavailable")), \
             patch.object(cleanup, "remove_owned_container") as remove:
            self.assertEqual(self.driver.reconcile_remove("recover-1")["docker_container_removed"], "unknown")
            remove.assert_not_called()

    def test_recorded_id_mismatch_never_removes(self):
        self.journal.record("recover-1", "running", "e" * 64)
        with patch.object(self.driver, "_inspect", return_value=self.info()), \
             patch.object(cleanup, "remove_owned_container") as remove:
            self.driver.reconcile_remove("recover-1")
            remove.assert_not_called()

    def test_late_success_observation_does_not_report_completed(self):
        cid = "f" * 64
        with patch.object(self.driver, "_verify_image"), patch.object(self.driver, "_verify_container"), \
             patch.object(self.driver, "_call", side_effect=[cid, cid]), \
             patch.object(self.driver, "_inspect", side_effect=[{}, {"State": {"Running": False, "ExitCode": 0}}]), \
             patch.object(probe.time, "monotonic", side_effect=[0.0, 0.1, 1.1]), \
             patch.object(cleanup, "remove_owned_container", return_value=cleanup.CleanupResult("confirmed")):
            result = self.driver.run(run_key="late-success", case="success", timeout_seconds=1)
        self.assertEqual(result, {"outcome": "deadline_reached", "docker_container_removed": True, "a1_cleanup_proof": "unknown"})

    def test_daemon_error_after_create_keeps_unknown_even_if_removed(self):
        cid = "f" * 64
        with patch.object(self.driver, "_verify_image"), \
             patch.object(self.driver, "_call", return_value=cid), \
             patch.object(self.driver, "_inspect", side_effect=probe.ProbeError("docker_unavailable")), \
             patch.object(cleanup, "remove_owned_container", return_value=cleanup.CleanupResult("confirmed")):
            result = self.driver.run(run_key="daemon-error", case="success", timeout_seconds=1)
        self.assertEqual(result, {"outcome": "unknown", "docker_container_removed": True, "a1_cleanup_proof": "unknown"})

    def test_inspected_container_must_match_fixed_identity_and_security_profile(self):
        import copy
        cid, owner = self.cid, self.owner
        info = {"Id": cid, "Image": probe.IMAGE_ID, "Config": {"Labels": {cleanup.OWNER_LABEL: owner},
                "User": "65534:65534", "Entrypoint": ["/bin/sh"], "Cmd": ["-c", probe.SCRIPTS["success"]], "Env": ["PATH=/bin"]},
                "HostConfig": {"NetworkMode": "none", "ReadonlyRootfs": True, "Privileged": False,
                "Binds": None, "Devices": None, "CapDrop": ["ALL"], "SecurityOpt": ["no-new-privileges"],
                "Memory": 128 * 1024 * 1024, "MemorySwap": 128 * 1024 * 1024,
                "NanoCpus": 250_000_000, "PidsLimit": 32, "Tmpfs": {"/tmp": "rw,nosuid,nodev,noexec,size=1m,mode=1777"}}, "Mounts": []}
        def verify(candidate):
            self.driver._verify_container(candidate, cid=cid, owner=owner, memory=128 * 1024 * 1024,
                                          pids=32, script=probe.SCRIPTS["success"])
        verify(info)
        for category, key, value in [("HostConfig", "Privileged", True), ("HostConfig", "NetworkMode", "host"),
                                     ("HostConfig", "Binds", ["/var/run/docker.sock:/tmp/sock"]),
                                     ("Config", "Cmd", ["-c", "unexpected"]), ("Config", "Env", ["API_KEY=secret"])]:
            bad = copy.deepcopy(info)
            bad[category][key] = value
            with self.assertRaises(probe.ProbeError): verify(bad)

    def test_claim_is_unique_and_cannot_implicitly_rerun(self):
        import sqlite3
        with self.assertRaises(sqlite3.IntegrityError): self.journal.claim("recover-1", self.owner, self.name)


if __name__ == "__main__": unittest.main()
