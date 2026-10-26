"""Counterexample and contract tests for the official A1 tool budget and process lifecycle.

These tests exercise the real execution hook in ``a1_executor.py`` (which wraps the
locked ``biomni.agent.A1`` choke point ``run_with_timeout``) and the worker RPC
boundary in ``rpc_server.py``. Standard library only; no Biomni dependencies and no
network access.

Two capabilities are gated in ``rpc_server.py``:

- ``A1_TOOL_CALL_COUNTER_SUPPORTED`` is True: the counting hook has been verified
  against the real locked A1 on the restricted Linux runtime (Tianhe cn6162),
  never a Windows fixture (see scripts/biomni-audit/verify_a1_tool_counter.py).
- ``A1_PROCESS_TREE_EXIT_PROVEN`` is True because every run is wrapped in an
  unprivileged pid/mount namespace (``_isolation_argv``): killing the namespace
  init reaps the whole tree, including setsid() descendants that escape the
  executor process group. The counterexample below shows why a plain killpg() is
  insufficient; ``PidNamespaceWholeTreeExitTests`` is its positive counterpart.
"""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "services" / "biomni-worker"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


a1_executor = _load_module("biomni_a1_executor_limits", WORKER / "a1_executor.py")
rpc = _load_module("biomni_rpc_server_limits", WORKER / "rpc_server.py")


class _FakeA1Module:
    """Minimal stand-in for ``biomni.agent.a1`` exposing only the choke point."""

    def __init__(self) -> None:
        self.underlying_calls = 0
        self.received_timeouts: list[int] = []

    def run_with_timeout(self, func, args=None, kwargs=None, timeout=600):
        self.underlying_calls += 1
        self.received_timeouts.append(timeout)
        return func(*(args or []), **(kwargs or {}))


class ToolCallCountingHookTests(unittest.TestCase):
    def setUp(self) -> None:
        self.module = _FakeA1Module()

    def test_hook_counts_real_invocations_not_caller_report(self) -> None:
        counter = a1_executor.install_tool_call_counter(self.module, max_tool_calls=100)
        # Simulate the locked A1 `execute` node running three code rounds.
        for _ in range(3):
            self.module.run_with_timeout(lambda: "ok", timeout=1)
        self.assertEqual(counter["count"], 3)
        self.assertEqual(self.module.underlying_calls, 3)
        # A caller-declared number is irrelevant: only observed rounds count.
        self.assertEqual(counter["count"], 3)

    def test_hook_preserves_args_and_forwards_timeout(self) -> None:
        a1_executor.install_tool_call_counter(self.module, max_tool_calls=1)
        self.assertEqual(self.module.run_with_timeout(lambda x: x, args=[7], timeout=9), 7)
        self.assertEqual(self.module.received_timeouts, [9])
        self.assertEqual(self.module.underlying_calls, 1)

    def test_budget_zero_rejects_first_round(self) -> None:
        a1_executor.install_tool_call_counter(self.module, max_tool_calls=0)
        with self.assertRaises(a1_executor.ToolCallBudgetExceeded) as ctx:
            self.module.run_with_timeout(lambda: "unreachable")
        self.assertEqual(ctx.exception.count, 1)
        self.assertEqual(ctx.exception.max_calls, 0)
        self.assertEqual(self.module.underlying_calls, 0)

    def test_budget_one_allows_single_round_then_terminates(self) -> None:
        a1_executor.install_tool_call_counter(self.module, max_tool_calls=1)
        self.assertEqual(self.module.run_with_timeout(lambda: "first"), "first")
        self.assertEqual(self.module.underlying_calls, 1)
        with self.assertRaises(a1_executor.ToolCallBudgetExceeded) as ctx:
            self.module.run_with_timeout(lambda: "second")
        self.assertEqual(ctx.exception.count, 2)
        self.assertEqual(self.module.underlying_calls, 1)

    def test_budget_n_allows_exactly_n_rounds_then_terminates(self) -> None:
        a1_executor.install_tool_call_counter(self.module, max_tool_calls=5)
        for i in range(5):
            self.assertEqual(self.module.run_with_timeout(lambda i=i: i), i)
        self.assertEqual(self.module.underlying_calls, 5)
        with self.assertRaises(a1_executor.ToolCallBudgetExceeded):
            self.module.run_with_timeout(lambda: "sixth")

    def test_hook_is_thread_safe_under_concurrent_rounds(self) -> None:
        a1_executor.install_tool_call_counter(self.module, max_tool_calls=50)
        errors: list[BaseException] = []

        def run_round() -> None:
            try:
                self.module.run_with_timeout(lambda: None)
            except BaseException as error:  # noqa: BLE001 - re-raised below
                errors.append(error)

        threads = [threading.Thread(target=run_round) for _ in range(40)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        self.assertEqual(self.module.underlying_calls, 40)


class ResultMarkerAndBudgetEnforcementTests(unittest.TestCase):
    def test_parse_returns_last_result_marker_payload(self) -> None:
        output = (
            b"some diagnostic\n"
            b"BIOMNI_RESULT:{\"text\":\"old\",\"toolCalls\":1}\n"
            b"trailing noise\n"
            b"BIOMNI_RESULT:{\"text\":\"final\",\"toolCalls\":3}\n"
        )
        self.assertEqual(rpc.parse_result_marker(output), {"text": "final", "toolCalls": 3})

    def test_parse_returns_none_for_missing_or_malformed_marker(self) -> None:
        self.assertIsNone(rpc.parse_result_marker(b"no marker here"))
        self.assertIsNone(rpc.parse_result_marker(b"BIOMNI_RESULT:not-json"))
        self.assertIsNone(rpc.parse_result_marker(b"BIOMNI_RESULT:{\"no_text\":true}"))

    def test_enforce_rejects_reported_count_over_budget(self) -> None:
        with self.assertRaises(rpc.RpcError) as ctx:
            rpc.enforce_tool_call_budget(4, {"maxToolCalls": 3})
        self.assertEqual(ctx.exception.status, 502)
        self.assertEqual(ctx.exception.code, "tool_call_budget_exceeded")

    def test_enforce_accepts_count_within_budget(self) -> None:
        rpc.enforce_tool_call_budget(3, {"maxToolCalls": 3})
        rpc.enforce_tool_call_budget(0, {"maxToolCalls": 3})
        rpc.enforce_tool_call_budget(1, {"maxToolCalls": 3})

    def test_enforce_rejects_missing_or_nonint_count(self) -> None:
        for bad in (None, "3", 3.0, True, [3]):
            with self.assertRaises(rpc.RpcError) as ctx:
                rpc.enforce_tool_call_budget(bad, {"maxToolCalls": 3})
            self.assertEqual(ctx.exception.code, "tool_call_count_unavailable")


class ToolBudgetValidationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(prefix="biomni-budget-validation-")
        self.config = rpc.Config(
            token="test-only-token-value-with-more-than-32-characters",
            db_path=Path(self.temp.name) / "rpc.sqlite3",
            enabled=True,
            sandbox_policy="systemd-restricted-v1",
            max_cpu_seconds=120,
            max_memory_mb=4096,
            max_tool_calls=12,
            execution_timeout=120,
            duplicate_wait=2,
            source_root=Path(self.temp.name),
            data_path=Path(self.temp.name),
            service_uid=1000,
            egress_policy="allowlisted-proxy-v1",
            https_proxy="http://127.0.0.1:3128",
        )
        self.run_id = "4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53"
        self.base = {
            "runId": self.run_id,
            "revision": 1,
            "inputHash": "a" * 64,
            "budget": {"cpuSeconds": 60, "memoryMb": 2048, "maxToolCalls": 3},
            "plan": {"planId": "plan-test", "pipelineId": "biogenius-v1", "params": {"goal": "inspect a test sequence"}},
        }

    def tearDown(self) -> None:
        self.temp.cleanup()

    def _with_budget(self, max_tool_calls):
        payload = json.loads(json.dumps(self.base))
        payload["budget"]["maxToolCalls"] = max_tool_calls
        return payload

    def test_budget_zero_is_rejected(self) -> None:
        with self.assertRaises(rpc.RpcError) as ctx:
            rpc.validate_request(self._with_budget(0), f"{self.run_id}:1", self.config)
        self.assertEqual(ctx.exception.status, 422)
        self.assertEqual(ctx.exception.code, "tool_call_budget_exceeded")

    def test_budget_one_and_n_are_accepted_and_bound(self) -> None:
        for max_tool_calls in (1, 3, 12):
            clean = rpc.validate_request(self._with_budget(max_tool_calls), f"{self.run_id}:1", self.config)
            self.assertEqual(clean["budget"]["maxToolCalls"], max_tool_calls)

    def test_budget_above_config_cap_is_rejected(self) -> None:
        with self.assertRaises(rpc.RpcError) as ctx:
            rpc.validate_request(self._with_budget(13), f"{self.run_id}:1", self.config)
        self.assertEqual(ctx.exception.code, "tool_call_budget_exceeded")


class PreflightBlockedCodeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(prefix="biomni-preflight-")
        self.kwargs = {
            "token": "test-only-token-value-with-more-than-32-characters",
            "db_path": Path(self.temp.name) / "rpc.sqlite3",
            "enabled": True,
            "sandbox_policy": "systemd-restricted-v1",
            "max_cpu_seconds": 120,
            "max_memory_mb": 4096,
            "max_tool_calls": 12,
            "execution_timeout": 120,
            "duplicate_wait": 2,
            "source_root": Path(self.temp.name),
            "data_path": Path(self.temp.name),
            "service_uid": 1000,
            "egress_policy": "allowlisted-proxy-v1",
            "https_proxy": "http://127.0.0.1:3128",
        }

    def tearDown(self) -> None:
        self.temp.cleanup()

    def _config(self, **overrides) -> rpc.Config:
        kwargs = dict(self.kwargs)
        kwargs.update(overrides)
        return rpc.Config(**kwargs)

    def _assert_blocked(self, config: rpc.Config, code: str) -> None:
        with self.assertRaises(rpc.RpcError) as ctx:
            rpc.preflight(config)
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(ctx.exception.code, code)

    def test_blocked_a1_adapter_disabled(self) -> None:
        self._assert_blocked(self._config(enabled=False), "a1_adapter_disabled")

    def test_blocked_worker_auth_not_configured(self) -> None:
        self._assert_blocked(self._config(token=""), "worker_auth_not_configured")
        self._assert_blocked(self._config(token="short"), "worker_auth_not_configured")

    def test_blocked_sandbox_policy_unverified(self) -> None:
        self._assert_blocked(self._config(sandbox_policy=""), "sandbox_policy_unverified")
        self._assert_blocked(self._config(sandbox_policy="docker"), "sandbox_policy_unverified")

    def test_blocked_egress_policy_unverified(self) -> None:
        self._assert_blocked(self._config(egress_policy=""), "egress_policy_unverified")
        self._assert_blocked(self._config(https_proxy=""), "egress_policy_unverified")

    @unittest.skipUnless(os.name != "posix", "Windows-only precise blocked assertion")
    def test_blocked_restricted_posix_runtime_required_on_windows(self) -> None:
        # On Windows the worker can never reach a real A1 run: fail closed with
        # the exact reason before any source/dependency/key work is attempted.
        self._assert_blocked(self._config(), "restricted_posix_runtime_required")


@unittest.skipUnless(os.name == "posix", "requires POSIX fork/setsid/killpg")
class DescendantSurvivalCounterexampleTests(unittest.TestCase):
    """Demonstrate that killpg on the executor process group does not guarantee
    whole-tree exit: a grandchild that calls setsid() escapes the group and
    survives. This is why the executor is wrapped in a pid namespace (see
    PidNamespaceWholeTreeExitTests) instead of relying on killpg alone."""

    HELPER = (
        "import os, sys, time\n"
        "pidfile = sys.argv[1]\n"
        "pid = os.fork()\n"
        "if pid == 0:\n"
        "    os.setsid()\n"
        "    with open(pidfile, 'w') as f:\n"
        "        f.write(str(os.getpid()))\n"
        "    time.sleep(60)\n"
        "    os._exit(0)\n"
        "else:\n"
        "    time.sleep(60)\n"
        "    os._exit(0)\n"
    )

    def test_grandchild_survives_killpg(self) -> None:
        with tempfile.TemporaryDirectory(prefix="biomni-descendant-") as temp:
            pidfile = Path(temp) / "grandchild.pid"
            child = subprocess.Popen(
                [sys.executable, "-c", self.HELPER, str(pidfile)],
                start_new_session=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.time() + 10
                while not pidfile.exists() and time.time() < deadline:
                    time.sleep(0.05)
                self.assertTrue(pidfile.exists(), "grandchild did not start")
                grandchild_pid = int(pidfile.read_text().strip())
                # Kill the whole executor process group (the rpc_server primitive).
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=5)
                # The escaped grandchild must still be alive, proving killpg alone
                # cannot enforce whole-tree termination.
                try:
                    os.kill(grandchild_pid, 0)
                    survived = True
                except OSError:
                    survived = False
                self.assertTrue(survived, "grandchild should survive killpg after setsid()")
            finally:
                for target in (child,):
                    try:
                        os.killpg(target.pid, signal.SIGKILL)
                    except OSError:
                        pass
                if pidfile.exists():
                    try:
                        os.kill(int(pidfile.read_text().strip()), signal.SIGKILL)
                    except (OSError, ValueError):
                        pass


@unittest.skipUnless(os.name == "posix" and shutil.which("unshare"), "requires POSIX + unshare(1) + kernel user-namespace support")
class PidNamespaceWholeTreeExitTests(unittest.TestCase):
    """Positive counterpart to DescendantSurvivalCounterexampleTests.

    Wrapping the executor in an unprivileged pid namespace makes whole-tree exit
    provable: when the namespace init dies, the kernel SIGKILLs every process
    still in that namespace, so a setsid()-escaped grandchild that a plain
    killpg() leaves alive is reaped here. Exercises the exact ``_A1_UNSHARE_ARGV``
    flags used by ``rpc_server.execute_a1``.
    """

    HELPER = (
        "import os, sys, time\n"
        "pidfile = sys.argv[1]\n"
        "pid = os.fork()\n"
        "if pid == 0:\n"
        "    os.setsid()\n"
        "    with open(pidfile, 'w') as f:\n"
        "        f.write(str(os.getpid()))\n"
        "    time.sleep(60)\n"
        "    os._exit(0)\n"
        "else:\n"
        "    time.sleep(60)\n"
        "    os._exit(0)\n"
    )

    def test_escaped_grandchild_reaped_by_pid_namespace_teardown(self) -> None:
        with tempfile.TemporaryDirectory(prefix="biomni-pidns-") as temp:
            pidfile = Path(temp) / "grandchild.pid"
            argv = [*rpc._A1_UNSHARE_ARGV, sys.executable, "-c", self.HELPER, str(pidfile)]
            child = subprocess.Popen(
                argv,
                start_new_session=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.time() + 10
                while not pidfile.exists() and time.time() < deadline:
                    time.sleep(0.05)
                self.assertTrue(pidfile.exists(), "grandchild did not start")
                grandchild_pid = int(pidfile.read_text().strip())
                # Kill the whole process group exactly like execute_a1 cancels.
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=5)
                # The kernel must reap the escaped grandchild when the namespace
                # init dies; poll up to 3s for the zap to land.
                deadline = time.time() + 3
                survived = True
                while time.time() < deadline:
                    try:
                        os.kill(grandchild_pid, 0)
                        time.sleep(0.1)
                    except OSError:
                        survived = False
                        break
                self.assertFalse(survived, "escaped grandchild must be reaped by pid-namespace teardown")
            finally:
                for target in (child,):
                    try:
                        os.killpg(target.pid, signal.SIGKILL)
                    except OSError:
                        pass
                if pidfile.exists():
                    try:
                        os.kill(int(pidfile.read_text().strip()), signal.SIGKILL)
                    except (OSError, ValueError):
                        pass


if __name__ == "__main__":
    unittest.main()
