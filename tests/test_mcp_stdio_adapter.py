import asyncio
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from mcp_stdio_adapter import run_fixture_case


class McpFixtureTests(unittest.TestCase):
    def run_case(self, case):
        result = asyncio.run(run_fixture_case(case))
        self.assertTrue(result["fixture_exited"], result)
        self.assertEqual(result["steps"][:2], ["initialize", "tools/list"], result)
        return result

    def test_real_initialize_discover_and_call_preserves_all_contents(self):
        with patch.dict(os.environ, {"BIOGENIUS_MCP_SECRET_SENTINEL": "must-not-be-forwarded"}):
            result = self.run_case("success")
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["calls_observed"], 1)
        self.assertFalse(result["sentinel_inherited"])
        self.assertEqual([c["text"] for c in result["content"]], ["local fixture", "second content retained"])

    def test_client_rejects_tool_and_bad_arguments_without_dispatch(self):
        for case in ["unknown_tool", "bad_arguments"]:
            with self.subTest(case=case):
                result = self.run_case(case)
                self.assertEqual(result["status"], "client_rejected")
                self.assertEqual(result["calls_observed"], 0)
                self.assertNotIn("tools/call", result["steps"])

    def test_tool_error_is_not_success_or_automatically_retried(self):
        result = self.run_case("tool_error")
        self.assertEqual(result["status"], "tool_error")
        self.assertEqual(result["calls_observed"], 1)

    def test_timeout_and_disconnect_are_unknown_without_replay(self):
        for case, expected in [("timeout", "timeout_unknown"), ("disconnect", "disconnected_unknown")]:
            with self.subTest(case=case):
                result = self.run_case(case)
                self.assertEqual(result["status"], expected)
                self.assertEqual(result["calls_observed"], 1)

    def test_no_arbitrary_configuration_entrypoint(self):
        with self.assertRaises(ValueError):
            asyncio.run(run_fixture_case("arbitrary-command"))

    def test_oversized_response_is_rejected_without_returning_contents_or_replay(self):
        result = self.run_case("oversized_result")
        self.assertEqual(len(result["content"]), 0)
        self.assertEqual(result["content"], [])
        self.assertEqual(result["status"], "result_rejected")
        self.assertEqual(result["calls_observed"], 1)
        self.assertEqual(result["steps"], ["initialize", "tools/list", "tools/call"])

    def test_serialized_content_limit_includes_json_overhead(self):
        accepted = self.run_case("result_at_limit")
        self.assertEqual(accepted["status"], "completed")
        self.assertEqual(len(json.dumps(accepted["content"]).encode("utf-8")), 8192)
        self.assertEqual(accepted["calls_observed"], 1)
        rejected = self.run_case("result_over_limit")
        self.assertEqual(rejected["status"], "result_rejected")
        self.assertEqual(rejected["content"], [])
        self.assertEqual(rejected["calls_observed"], 1)


if __name__ == "__main__":
    unittest.main()
