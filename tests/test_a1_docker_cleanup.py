import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / "services" / "biomni-worker" / "a1_docker_cleanup.py"
spec = importlib.util.spec_from_file_location("a1_docker_cleanup", path)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)

CID = "a" * 64
OWNER = "b" * 64
ARGS = dict(container_id=CID, owner=OWNER, docker_executable=str(Path.cwd() / "docker"),
            docker_config=str(Path.cwd() / "config"), daemon_host="unix:///trusted/docker.sock")


def response(code=0, stdout=""):
    return subprocess.CompletedProcess([], code, stdout, "")


def inspect(cid=CID, owner=OWNER, running=False):
    return response(stdout=json.dumps([{"Id": cid, "Config": {"Labels": {module.OWNER_LABEL: owner}},
                                        "State": {"Running": running}}]))


class DockerCleanupTest(unittest.TestCase):
    @patch.object(module.subprocess, "run")
    def test_owned_exact_container_removed_without_shell(self, run):
        run.side_effect = [inspect(), response(stdout=CID + "\n")]
        result = module.remove_owned_container(**ARGS)
        self.assertEqual(result.docker_removal, "confirmed")
        self.assertEqual(result.a1_cleanup_proof, "unknown")
        self.assertEqual(run.call_count, 2)
        for call in run.call_args_list:
            self.assertFalse(call.kwargs["shell"])
            self.assertEqual(call.kwargs["env"], {})
            self.assertEqual(call.args[0][-1], CID)
        self.assertEqual(run.call_args.args[0][-3:], ["rm", "--force", CID])

    @patch.object(module.subprocess, "run")
    def test_invalid_inputs_never_call_docker(self, run):
        for change in ({"container_id": "a" * 12}, {"container_id": "-" + CID},
                       {"owner": ""}, {"docker_executable": "docker"},
                       {"timeout_seconds": float("nan")}, {"timeout_seconds": True}):
            self.assertEqual(module.remove_owned_container(**(ARGS | change)).docker_removal, "unknown")
        run.assert_not_called()

    @patch.object(module.subprocess, "run")
    def test_inspect_failure_or_mismatch_never_removes(self, run):
        for result in (response(1), response(stdout="not json"), inspect(cid="c" * 64),
                       inspect(owner="c" * 64), response(stdout="[]"),
                       subprocess.TimeoutExpired("docker", 1), OSError("offline")):
            run.reset_mock()
            run.side_effect = result if isinstance(result, Exception) else [result]
            self.assertEqual(module.remove_owned_container(**ARGS).docker_removal, "unknown")
            self.assertEqual(run.call_count, 1)

    @patch.object(module.subprocess, "run")
    def test_running_container_is_killed_before_removal(self, run):
        run.side_effect = [inspect(running=True), response(stdout=CID + "\n"), response(stdout=CID + "\n")]
        self.assertEqual(module.remove_owned_container(**ARGS).docker_removal, "confirmed")
        self.assertEqual(run.call_count, 3)
        self.assertEqual(run.call_args_list[1].args[0][-4:], ["kill", "--signal", "KILL", CID])
        self.assertEqual(run.call_args_list[2].args[0][-3:], ["rm", "--force", CID])

    @patch.object(module.subprocess, "run")
    def test_kill_failure_does_not_attempt_removal(self, run):
        for result in (response(1), response(stdout=""), response(stdout="c" * 64),
                       subprocess.TimeoutExpired("docker", 1), OSError("offline")):
            run.reset_mock()
            run.side_effect = [inspect(running=True), result]
            self.assertEqual(module.remove_owned_container(**ARGS).docker_removal, "unknown")
            self.assertEqual(run.call_count, 2)

    @patch.object(module.subprocess, "run")
    def test_running_state_must_be_boolean(self, run):
        for state in (None, 0, 1, "true", {}, []):
            run.reset_mock()
            run.side_effect = [inspect(running=state)]
            self.assertEqual(module.remove_owned_container(**ARGS).docker_removal, "unknown")
            self.assertEqual(run.call_count, 1)

    @patch.object(module.subprocess, "run")
    def test_ambiguous_removal_is_unknown(self, run):
        for result in (response(1), response(stdout=""), response(stdout="c" * 64),
                       subprocess.TimeoutExpired("docker", 1), OSError("offline")):
            run.side_effect = [inspect(), result]
            self.assertEqual(module.remove_owned_container(**ARGS).docker_removal, "unknown")


if __name__ == "__main__":
    unittest.main()
