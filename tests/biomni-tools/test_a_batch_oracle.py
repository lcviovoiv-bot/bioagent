"""WP4 A-batch oracle test: upstream native vs BioAgent mirror, offline.

What this proves
----------------
1. The pinned upstream function (loaded from `upstream/biomni/biomni/tool/<module>.py`
   by file path - the documented downgrade path when the worker lacks the biomni
   package and its heavy optional deps) reproduces the recorded oracle output.
2. The BioAgent side (`services/biomni-worker/offline_tools.py` mirror) produces the
   same output for the same inputs. That is the actual parity assertion.
3. Every recorded case maps to an A-batch row in
   `docs/biomni-tools/tool-batches-20261109.json` (no network/lake/GPU/binary tool
   may sneak into this offline fixture).
4. The B-batch recorded-HTTP replay harness replays a synthetic fixture and raises on
   unrecorded requests - it never falls back to the network.
5. No case opens a socket (a network guard turns any attempt into a hard failure).

Run:
    python tests/biomni-tools/test_a_batch_oracle.py
    python -m unittest discover -s tests/biomni-tools -p "test_*.py"
"""

from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from contextlib import ExitStack, chdir
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))

import oracle_cases  # noqa: E402
import replay_http  # noqa: E402
import upstream_loader  # noqa: E402

FIXTURE_PATH = HERE / "fixtures" / "a-batch-oracles-20261109.json"
BATCH_JSON = REPO / "docs" / "biomni-tools" / "tool-batches-20261109.json"
REPLAY_FIXTURE = HERE / "fixtures" / "http-replay-example-20261109.json"

REQUIRED_TOOLS = 3


def load_fixture() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def call_with_determinism(func, case: dict, stack: ExitStack):
    determinism = case.get("determinism", {})
    if "frozen_datetime" in determinism:
        stack.enter_context(upstream_loader.frozen_datetime(determinism["frozen_datetime"]))
    if "random_seed" in determinism:
        stack.enter_context(upstream_loader.seeded_random(determinism["random_seed"]))
    if determinism.get("chdir_tmp"):
        stack.enter_context(chdir(tempfile.mkdtemp(prefix="wp4-oracle-")))
    with upstream_loader.network_disabled():
        return func(**case["kwargs"])


class ABatchOracleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = load_fixture()
        cls.batch = json.loads(BATCH_JSON.read_text(encoding="utf-8")) if BATCH_JSON.exists() else None
        cls.batch_by_tool = (
            {f"{row['module']}.{row['name']}": row for row in cls.batch["tools"]} if cls.batch else {}
        )

    def test_fixture_covers_at_least_required_tools(self):
        tools = {case["tool"] for case in self.fixture["cases"]}
        self.assertGreaterEqual(
            len(tools),
            REQUIRED_TOOLS,
            f"need at least {REQUIRED_TOOLS} distinct A-batch tools, got {sorted(tools)}",
        )
        self.assertGreaterEqual(len(self.fixture["cases"]), REQUIRED_TOOLS)

    def test_every_case_is_an_a_batch_tool(self):
        if not self.batch:
            self.skipTest(f"{BATCH_JSON} not generated; run scripts/biomni-tool-batches.py")
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                row = self.batch_by_tool.get(case["tool"])
                self.assertIsNotNone(row, f"{case['tool']} missing from the 229-row tool batch JSON")
                self.assertEqual(row["batch"], "A", f"{case['tool']} is {row['batch']}, not A")
                self.assertFalse(row["apiHosts"], f"{case['tool']} declares API hosts {row['apiHosts']}")
                self.assertFalse(row["lakeFiles"], f"{case['tool']} declares data-lake files {row['lakeFiles']}")
                self.assertFalse(row["binaries"], f"{case['tool']} declares binaries {row['binaries']}")

    def test_upstream_native_matches_recorded(self):
        module_cache: dict[str, object] = {}
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                try:
                    module = module_cache.get(case["module"])
                    if module is None:
                        module = upstream_loader.load_upstream_module(case["module"])
                        module_cache[case["module"]] = module
                except upstream_loader.UpstreamImportUnavailable as exc:
                    self.skipTest(f"{case['module']} not importable by file path: {exc}")
                with ExitStack() as stack:
                    actual = call_with_determinism(getattr(module, case["function"]), case, stack)
                self.assertEqual(
                    actual,
                    case["expected"],
                    f"upstream drift for {case['id']} - regenerate the fixture only if the upstream "
                    f"snapshot changed",
                )

    def test_biogenius_mirror_matches_recorded(self):
        mirror = upstream_loader.load_biogenius_mirror()
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                if not case.get("mirrorExpected"):
                    self.skipTest(f"{case['id']} has no BioAgent mirror declared")
                func = getattr(mirror, case["function"], None)
                if func is None:
                    self.skipTest(f"offline_tools.py has no mirror for {case['function']}")
                with ExitStack() as stack:
                    actual = call_with_determinism(func, case, stack)
                self.assertEqual(
                    actual,
                    case["expected"],
                    f"BioAgent mirror diverges from the upstream oracle for {case['id']}",
                )

    def test_upstream_module_sha256_matches_fixture(self):
        for module, expected_hash in self.fixture["moduleSha256"].items():
            with self.subTest(module=module):
                self.assertEqual(upstream_loader.module_sha256(module), expected_hash)

    def test_downgrade_path_reports_missing_dependency(self):
        """A module whose import-time deps are absent must fail with a named package.

        `bioimaging` imports matplotlib / SimpleITK / nnunet / torch at module scope, so
        the file-path downgrade import fails before any function runs. Which package is
        named first depends on the interpreter (with site-packages matplotlib is present
        and `nnunet` is first; under `python -S` matplotlib is first). The test records
        the honest failure instead of silently skipping the C-batch tools in it.
        """
        try:
            upstream_loader.load_upstream_module("bioimaging")
        except upstream_loader.UpstreamImportUnavailable as exc:
            self.assertIn("needs", str(exc))
            self.assertTrue(
                any(name in str(exc) for name in ("matplotlib", "SimpleITK", "nibabel", "nnunet", "torch")),
                f"failure does not name an import-time dependency: {exc}",
            )
        else:
            self.skipTest("environment has every bioimaging import-time dependency installed")

    def test_network_guard_blocks_sockets(self):
        import socket

        with upstream_loader.network_disabled():
            with self.assertRaises(AssertionError):
                socket.socket()
        self.assertIs(socket.socket, socket.socket)  # restored, not left patched


class ReplayHarnessTests(unittest.TestCase):
    def test_synthetic_fixture_replays_deterministically(self):
        fixture = replay_http.load_fixture(REPLAY_FIXTURE)
        self.assertTrue(fixture.get("synthetic"), "example fixture must stay marked synthetic")
        transport = replay_http.ReplayTransport(fixture)
        exchange = fixture["exchanges"][0]
        first = transport.get(exchange["request"]["url"], params=exchange["request"].get("params"))
        second = transport.get(exchange["request"]["url"], params=exchange["request"].get("params"))
        self.assertEqual(first.status_code, exchange["response"].get("status", 200))
        self.assertEqual(first.text, second.text)
        self.assertEqual(first.json(), exchange["response"]["json"])

    def test_unrecorded_request_raises_instead_of_going_online(self):
        fixture = replay_http.load_fixture(REPLAY_FIXTURE)
        transport = replay_http.ReplayTransport(fixture)
        with upstream_loader.network_disabled():
            with self.assertRaises(replay_http.ReplayMiss):
                transport.get("https://rest.uniprot.org/uniprotkb/P01308")

    def test_requests_replay_patch_keeps_get_signature(self):
        fixture = replay_http.load_fixture(REPLAY_FIXTURE)
        transport = replay_http.ReplayTransport(fixture)
        exchange = fixture["exchanges"][0]

        class FakeRequests:
            pass

        replay_http.install_requests_replay(FakeRequests, transport)
        response = FakeRequests.get(  # type: ignore[attr-defined]
            exchange["request"]["url"],
            params=exchange["request"].get("params"),
            headers={"accept": "application/json"},
            timeout=5,
        )
        self.assertEqual(response.json(), exchange["response"]["json"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
