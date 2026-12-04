"""Counterexample and contract tests for the official A1 tool budget and process lifecycle.

These tests exercise the real execution hook in ``a1_executor.py`` (which wraps the
locked ``biomni.agent.A1`` choke point ``run_with_timeout``) and the worker RPC
boundary in ``rpc_server.py``. Standard library only; no Biomni dependencies and no
network access.

Two capabilities are gated in ``rpc_server.py``:

- ``A1_TOOL_CALL_COUNTER_SUPPORTED`` stays False: the hook counts execution
  blocks, not actual tool invocations inside arbitrary generated code.
- ``A1_PROCESS_TREE_EXIT_PROVEN`` remains False pending full deployed acceptance.
  The namespace tests below measure process-tree behavior only; they do not
  establish per-run memory/CPU limits, network isolation or broker acceptance.
"""
from __future__ import annotations

import importlib.util
import json
import os
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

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

    def test_one_block_can_exceed_real_tool_budget(self) -> None:
        counter = a1_executor.install_tool_call_counter(self.module, max_tool_calls=1)
        calls = []
        def block():
            for _ in range(4):
                calls.append("tool invocation")
        self.module.run_with_timeout(block)
        self.assertEqual(len(calls), 4)
        self.assertEqual(counter["count"], 1)
        self.assertFalse(rpc.A1_TOOL_CALL_COUNTER_SUPPORTED)
        self.assertFalse(rpc.A1_PROCESS_TREE_EXIT_PROVEN)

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
            "plan": {"planId": "plan-test", "pipelineId": "biomni-v1", "params": {"goal": "inspect a test sequence"}},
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
        self.assertEqual(ctx.exception.code, "preflight_tool_call_budget_invalid")

    def test_budget_one_and_n_are_accepted_and_bound(self) -> None:
        for max_tool_calls in (1, 3, 12):
            clean = rpc.validate_request(self._with_budget(max_tool_calls), f"{self.run_id}:1", self.config)
            self.assertEqual(clean["budget"]["maxToolCalls"], max_tool_calls)

    def test_budget_above_config_cap_is_rejected(self) -> None:
        with self.assertRaises(rpc.RpcError) as ctx:
            rpc.validate_request(self._with_budget(13), f"{self.run_id}:1", self.config)
        self.assertEqual(ctx.exception.code, "preflight_tool_call_budget_invalid")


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
    """A setsid descendant outlives its original process group.

    A pipe writer held only by the detached descendant is the liveness witness;
    this test never reads or signals a PID from a child namespace.
    """

    def test_grandchild_survives_killpg(self) -> None:
        with tempfile.TemporaryDirectory(prefix="biomni-descendant-"):
            read_fd, write_fd = os.pipe()
            os.set_inheritable(write_fd, True)
            child = subprocess.Popen(
                [sys.executable, "-c", _pipe_witness_helper(2), str(write_fd)],
                start_new_session=True, pass_fds=(write_fd,),
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            os.close(write_fd)
            try:
                self.assertTrue(_pipe_has_data(read_fd, b"R", timeout=5), "setsid descendant did not start")
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=5)
                readable, _, _ = select.select([read_fd], [], [], 0.2)
                self.assertFalse(readable, "pipe should remain open while escaped descendant lives")
                self.assertTrue(_pipe_eof(read_fd, timeout=4), "escaped descendant did not close its pipe")
            finally:
                _stop_owned_group(child)
                _pipe_eof(read_fd, timeout=3)
                os.close(read_fd)


@unittest.skipUnless(os.name == "posix" and shutil.which("unshare"), "requires POSIX + unshare(1)")
class PidNamespaceWholeTreeExitTests(unittest.TestCase):
    """Check unprivileged PID namespace cleanup with a pipe-lifetime witness."""

    @classmethod
    def setUpClass(cls) -> None:
        # Probe the actual user+PID+mount namespace flags before running the
        # lifecycle assertion. Treat only known kernel permission refusals as
        # unavailable; unexpected errors are failures, not silent skips.
        try:
            probe = subprocess.run(
                [*rpc._A1_UNSHARE_ARGV, sys.executable, "-c", "pass"],
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                text=True, timeout=5, check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise AssertionError("unshare preflight timed out") from error
        if probe.returncode != 0 and _unshare_denial(probe.stderr):
            raise unittest.SkipTest(f"unprivileged user namespace unavailable: {probe.stderr.strip()}")
        if probe.returncode != 0:
            raise AssertionError(f"unshare preflight failed unexpectedly: {probe.stderr.strip()}")

    def test_escaped_grandchild_reaped_by_pid_namespace_teardown(self) -> None:
        with tempfile.TemporaryDirectory(prefix="biomni-pidns-"):
            read_fd, write_fd = os.pipe()
            os.set_inheritable(write_fd, True)
            argv = [*rpc._A1_UNSHARE_ARGV, sys.executable, "-c", _pipe_witness_helper(5), str(write_fd)]
            child = subprocess.Popen(
                argv, start_new_session=True, pass_fds=(write_fd,),
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            )
            os.close(write_fd)
            try:
                started = _pipe_has_data(read_fd, b"R", timeout=5)
                if not started:
                    child.wait(timeout=2)
                    stderr = child.stderr.read().decode("utf-8", "replace") if child.stderr else ""
                    if child.returncode != 0 and _unshare_denial(stderr):
                        self.skipTest("unprivileged user namespace is unavailable")
                    self.fail(f"setsid descendant did not start; status={child.returncode}")
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=5)
                self.assertTrue(_pipe_eof(read_fd, timeout=3), "namespace teardown did not close the descendant pipe")
            finally:
                _stop_owned_group(child)
                # On assertion failure the child exits by its own bounded timeout.
                _pipe_eof(read_fd, timeout=6)
                os.close(read_fd)
                if child.stderr is not None:
                    child.stderr.close()


def _pipe_witness_helper(timeout: int) -> str:
    return (
        "import os, sys, time\n"
        "fd = int(sys.argv[1])\n"
        "pid = os.fork()\n"
        "if pid == 0:\n"
        "    os.setsid()\n"
        "    os.write(fd, b'R')\n"
        f"    time.sleep({timeout})\n"
        "    os.close(fd)\n"
        "    os._exit(0)\n"
        "else:\n"
        "    os.close(fd)\n"
        "    time.sleep(60)\n"
        "    os._exit(0)\n"
    )


def _pipe_has_data(fd: int, expected: bytes, timeout: float) -> bool:
    readable, _, _ = select.select([fd], [], [], timeout)
    return bool(readable and os.read(fd, len(expected)) == expected)


def _pipe_eof(fd: int, timeout: float) -> bool:
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        readable, _, _ = select.select([fd], [], [], remaining)
        if not readable:
            return False
        if os.read(fd, 1) == b"":
            return True


def _stop_owned_group(child: subprocess.Popen) -> None:
    if child.poll() is None:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait(timeout=5)


def _unshare_denial(stderr: str) -> bool:
    value = stderr.lower()
    return any(message in value for message in (
        "operation not permitted", "permission denied", "user namespaces are disabled",
    ))

class A1RuntimeParityTests(unittest.TestCase):
    """Defaults that used to be pinned by the worker instead of upstream.

    Both are read on the RPC path: ``Config.from_env`` caps the budget a caller
    may declare, and ``a1_executor.execute_in_process`` decides whether upstream
    ``A1.__init__`` runs its data-lake download branch. Upstream A1 has no
    product tool cap (LangGraph ``recursion_limit: 500``) and downloads the data
    lake by default, so the worker must expose both instead of hard-coding
    stricter values.
    """

    def test_default_tool_call_ceiling_is_the_upstream_recursion_limit(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=True):
            config = rpc.Config.from_env()
        self.assertEqual(config.max_tool_calls, 500)

    def test_data_lake_stays_offline_unless_upstream_init_is_opted_into(self) -> None:
        self.assertEqual(a1_executor.data_lake_selection({}), [])
        self.assertEqual(a1_executor.data_lake_selection({"BIOMNI_A1_DATA_LAKE_DOWNLOAD": "0"}), [])
        self.assertIsNone(a1_executor.data_lake_selection({"BIOMNI_A1_DATA_LAKE_DOWNLOAD": "1"}))

    def test_self_critic_defaults_stay_at_the_upstream_configure_values(self) -> None:
        self.assertEqual(a1_executor.self_critic_options({}), (False, 0))
        self.assertEqual(a1_executor.self_critic_options({"BIOMNI_A1_SELF_CRITIC": "0"}), (False, 0))
        self.assertEqual(a1_executor.self_critic_options({"BIOMNI_A1_SELF_CRITIC": "1"}), (True, 0))
        self.assertEqual(
            a1_executor.self_critic_options({"BIOMNI_A1_TEST_TIME_SCALE_ROUND": "3"}), (False, 3)
        )

    def test_self_critic_rejects_values_upstream_would_not_accept(self) -> None:
        for bad in ({"BIOMNI_A1_SELF_CRITIC": "maybe"}, {"BIOMNI_A1_TEST_TIME_SCALE_ROUND": "11"},
                    {"BIOMNI_A1_TEST_TIME_SCALE_ROUND": "-1"}):
            with self.assertRaises(ValueError):
                a1_executor.self_critic_options(bad)

    def test_execution_switches_are_forwarded_to_the_child(self) -> None:
        # The executor runs in a filtered child env; a switch that is not in the
        # allowlist never reaches it and silently does nothing.
        for name in ("BIOMNI_A1_DATA_LAKE_DOWNLOAD", "BIOMNI_A1_SELF_CRITIC",
                     "BIOMNI_A1_TEST_TIME_SCALE_ROUND"):
            self.assertIn(name, rpc.A1_CHILD_ENV_ALLOWLIST)


if __name__ == "__main__":
    unittest.main()
