"""Trusted operator R-runtime configuration tests; no R install or execution."""
from __future__ import annotations

import os
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "services" / "biomni-worker"
sys.path.insert(0, str(WORKER))
import a1_control_runner as runner
import rpc_server as rpc


class OperatorRRuntimeConfigTests(unittest.TestCase):
    def setUp(self):
        self.runtime_env = {"BIOMNI_SANDBOX_RSCRIPT", "BIOMNI_SANDBOX_R_RUNTIME_ROOT"}
        self.saved = {key: os.environ.get(key) for key in self.runtime_env}
        for key in self.runtime_env:
            os.environ.pop(key, None)

    def tearDown(self):
        for key, value in self.saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value

    def test_rpc_config_defaults_to_r_unavailable_and_accepts_paired_operator_paths(self):
        self.assertIsNone(rpc._configured_r_runtime(rpc.Config.from_env()))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "runtime"
            root.mkdir(mode=0o755)
            script = root / "bin" / "Rscript"
            script.parent.mkdir()
            script.write_text("#!/bin/sh\nexit 0\n", encoding="ascii")
            script.chmod(0o755)
            os.environ["BIOMNI_SANDBOX_RSCRIPT"] = str(script)
            os.environ["BIOMNI_SANDBOX_R_RUNTIME_ROOT"] = str(root)
            config = rpc.Config.from_env()
            self.assertEqual((config.sandbox_rscript, config.sandbox_r_runtime_root), (script, root))
            if os.name == "posix":
                self.assertEqual(rpc._configured_r_runtime(config), (script.resolve(), root.resolve()))

    def test_rpc_rejects_unpaired_and_relative_paths(self):
        config = rpc.Config.from_env()
        config = rpc.Config(**{**config.__dict__, "sandbox_rscript": Path("relative/Rscript")})
        with self.assertRaisesRegex(rpc.RpcError, "a1_r_runtime_configuration_invalid"):
            rpc._configured_r_runtime(config)

    @unittest.skipUnless(os.name == "posix", "runtime permission checks require POSIX mode bits")
    def test_runner_requires_safe_paired_executable_inside_runtime_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "runtime"
            root.mkdir(mode=0o755)
            script = root / "bin" / "Rscript"
            script.parent.mkdir()
            script.write_text("#!/bin/sh\nexit 0\n", encoding="ascii")
            script.chmod(0o755)
            self.assertEqual(runner._validate_operator_r_runtime(script, root),
                             (str(script.resolve()), str(root.resolve())))
            with self.assertRaisesRegex(runner.SandboxError, "a1_r_runtime_configuration_invalid"):
                runner._validate_operator_r_runtime(script, None)
            outside = Path(tmp) / "outside"
            outside.write_text("#!/bin/sh\n", encoding="ascii")
            outside.chmod(0o755)
            with self.assertRaisesRegex(runner.SandboxError, "a1_r_runtime_configuration_invalid"):
                runner._validate_operator_r_runtime(outside, root)

    @unittest.skipUnless(os.name == "posix", "request-boundary filesystem checks require POSIX stat semantics")
    def test_plan_cannot_inject_host_r_paths_into_validated_request(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            broker = root / "broker.json"
            broker.write_text("{}", encoding="ascii")
            broker.chmod(0o600)
            data = root / "data"
            data.mkdir(mode=0o700)
            config = SimpleNamespace(cgroup_root=root / "cgroup")
            plan = {"params": {"goal": "run analysis", "rscript": "/host/Rscript",
                               "rRuntimeRoot": "/host/runtime"}}
            validated = runner._validate_request(
                plan, {"cpuSeconds": 10, "memoryMb": 64, "maxToolCalls": 1}, config,
                broker, "00000000-0000-4000-8000-000000000001", 1, data)
            self.assertEqual(len(validated), 6)
            self.assertNotIn("/host/Rscript", repr(validated))
            self.assertNotIn("/host/runtime", repr(validated))


if __name__ == "__main__":
    unittest.main()
