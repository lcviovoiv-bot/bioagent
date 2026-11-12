"""Event-order parity: the upstream A1 kernel against the local TypeScript loop.

tests/fixtures/a1-kernel-parity.json holds the scripted model responses and the
exact [type, round] order each side must produce. This file runs the real
upstream biomni.agent.a1.A1 graph through the adapter; tests/a1-kernel-parity
.test.ts runs the same fixture through src/lib/agent/biomni/a1-loop.ts.
"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = ROOT / "upstream" / "biomni"
FIXTURE = ROOT / "tests" / "fixtures" / "a1-kernel-parity.json"
sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter
import a1_kernel_contract as contract
from test_a1_kernel_adapter import ConstantExecutor

UPSTREAM_A1_PRESENT = (UPSTREAM / "biomni" / "agent" / "a1.py").is_file()


@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream/biomni source is not present")
class KernelEventOrderParityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def run_kernel(self, responses):
        result = adapter.run_turn(
            "q",
            responses,
            executor=ConstantExecutor(self.fixture["executorStdout"]),
            upstream_root=UPSTREAM,
            enabled=True,
        )
        mapped = [contract.map_kernel_event(event) for event in result.events]
        return [[event["type"], event["round"]] for event in mapped if event], result

    def test_every_recorded_case_matches_the_upstream_kernel(self):
        self.assertGreaterEqual(len(self.fixture["cases"]), 6)
        for case in self.fixture["cases"]:
            with self.subTest(case=case["name"]):
                events, result = self.run_kernel(case["responses"])
                self.assertEqual(events, case["kernel"])
                if case["answer"] is not None:
                    self.assertEqual(result.answer, case["answer"])

    def test_agreeing_cases_have_identical_order_and_divergences_are_explained(self):
        for case in self.fixture["cases"]:
            with self.subTest(case=case["name"]):
                if case["divergence"] is None:
                    self.assertEqual(case["kernel"], case["loop"])
                else:
                    self.assertNotEqual(case["kernel"], case["loop"])
                    self.assertGreater(len(case["divergence"]), 20)

    def test_the_executor_sees_exactly_the_execute_blocks_of_the_script(self):
        executor = ConstantExecutor("42")
        adapter.run_turn(
            "q",
            [
                "<think>a</think><execute>print(1)</execute>",
                "<think>b</think><execute>print(2)</execute>",
                "<think>c</think><solution>done</solution>",
            ],
            executor=executor,
            upstream_root=UPSTREAM,
            enabled=True,
        )
        self.assertEqual([call["code"] for call in executor.calls], ["print(1)", "print(2)"])


if __name__ == "__main__":
    unittest.main()
