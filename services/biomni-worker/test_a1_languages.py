"""Guardrails for the two bugs that only the deployment probe caught.

Bug 1 -- language whitelist drift
    `cli` was added to two of seven hard-coded language sets. The unit tests
    passed because they used a fake session, and production answered
    `503 a1_request_invalid` instead of a clean `422 chat_language_invalid`,
    because a layer nobody had edited still rejected the value.
    Fix: one `a1_languages.LANGUAGES`; this file fails if any module reintroduces
    an inline literal.

Bug 2 -- binding an upstream that needs the network
    `bind_upstream()` originally bound all 52 importable tools, including
    upstream functions that call `urllib`/`requests`. That replaced a frozen,
    offline-correct mirror with a call that hangs in the sandbox: measured on
    GCP 2026-11-14 as pass=43 fail=1, the failure being
    `get_pylabrobot_documentation_liquid`.
    Fix: `UPSTREAM_NEEDS_NETWORK` is skipped and recorded, never bound.
"""
from __future__ import annotations

import ast
import pathlib
import sys
import types
import unittest
from unittest import mock

import a1_languages
import a1_sandbox_payload as payload
import offline_tools

HERE = pathlib.Path(__file__).resolve().parent

#: The only two files allowed to spell out a language set:
#:   * a1_languages.py -- the definition itself;
#:   * a1_sandbox_payload.py -- runs under `python -I` inside the sandbox with
#:     the script directory removed from sys.path, so it cannot import the
#:     shared module and must stay self-contained.
LITERAL_ALLOWED = {"a1_languages.py", "a1_sandbox_payload.py"}
LANGUAGE_VALUES = {"python", "bash", "r", "cli"}


def _is_language_literal(node: ast.Set) -> bool:
    if len(node.elts) < 2:
        return False
    values = []
    for element in node.elts:
        if not isinstance(element, ast.Constant) or not isinstance(element.value, str):
            return False
        values.append(element.value)
    return set(values) <= LANGUAGE_VALUES and len(set(values)) >= 2


class NoInlineLanguageSetTest(unittest.TestCase):
    def test_no_module_hard_codes_a_language_set(self):
        offenders = []
        for path in sorted(HERE.glob("*.py")):
            if path.name in LITERAL_ALLOWED or path.name.startswith("test_"):
                continue
            tree = ast.parse(path.read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                if isinstance(node, ast.Set) and _is_language_literal(node):
                    offenders.append(f"{path.name}:{node.lineno}")
        self.assertEqual(
            offenders, [],
            "hard-coded language set reintroduced; import a1_languages.LANGUAGES "
            f"instead: {offenders}",
        )

    def test_sandbox_payload_matches_the_shared_definition(self):
        # The payload cannot import the shared module, so equality is asserted
        # here instead. A drift would make the innermost layer reject a value
        # the outer layers accepted -- exactly the original 503.
        self.assertEqual(set(payload.LANGUAGES), set(a1_languages.LANGUAGES))
        self.assertEqual(set(payload.SHELL_ALIASES), set(a1_languages.SHELL_ALIASES))

    def test_every_layer_accepts_cli(self):
        import a1_chat_sessions
        import a1_container_runtime
        import a1_control_adapter
        import a1_docker_frames
        import a1_docker_session
        import a1_sandbox_session

        for module in (a1_chat_sessions, a1_container_runtime, a1_control_adapter,
                       a1_docker_frames, a1_docker_session, a1_sandbox_session):
            with self.subTest(module=module.__name__):
                self.assertIn("cli", module.LANGUAGES)

    def test_chat_layer_exposes_the_shared_set(self):
        import a1_chat_sessions

        self.assertEqual(set(a1_chat_sessions._LANGUAGES), set(a1_languages.LANGUAGES))

    def test_shell_aliases_are_exactly_bash_and_cli(self):
        self.assertEqual(set(a1_languages.SHELL_ALIASES), {"bash", "cli"})
        self.assertTrue(set(a1_languages.SHELL_ALIASES) <= set(a1_languages.LANGUAGES))


class NetworkBoundUpstreamTest(unittest.TestCase):
    def test_every_skipped_name_exists_in_the_registry(self):
        # A typo here would silently disable the protection and bring back the
        # 20-second hang, because the name would never match an entry.
        # Checked against both tables: four of the five are fail-closed today
        # (they raise before executing), but they would be bound the moment
        # someone promotes them into OFFLINE_TOOLS.
        names = ({entry["name"] for entry in offline_tools.OFFLINE_TOOLS}
                 | {entry["name"] for entry in offline_tools.FAIL_CLOSED_TOOLS})
        missing = sorted(offline_tools.UPSTREAM_NEEDS_NETWORK - names)
        self.assertEqual(missing, [], f"network-bound set names not in any registry: {missing}")

    def test_the_registered_network_tool_is_the_offline_one(self):
        # Exactly one member of the set is a mirrored tool today; if that ever
        # changes, the binding table should be re-measured rather than assumed.
        mirrored = {entry["name"] for entry in offline_tools.OFFLINE_TOOLS}
        self.assertEqual(sorted(offline_tools.UPSTREAM_NEEDS_NETWORK & mirrored),
                         ["get_pylabrobot_documentation_liquid"])

    def test_network_tool_is_skipped_not_bound(self):
        target = "get_pylabrobot_documentation_liquid"
        fake_module = types.ModuleType("biomni.tool.lab_automation")
        setattr(fake_module, target, lambda: "upstream-value-from-the-network")
        registry = ({"name": target, "upstream_module": "biomni.tool.lab_automation"},)
        with mock.patch.dict(sys.modules, {
            "pandas": mock.MagicMock(),
            "biomni.tool.lab_automation": fake_module,
        }), mock.patch.object(offline_tools, "OFFLINE_TOOLS", registry):
            bindings = offline_tools.bind_upstream("auto")
        self.assertNotIn(target, bindings)
        self.assertEqual(offline_tools.UPSTREAM_BIND_SKIPPED.get(target), "upstream_requires_network")
        self.assertNotIn(target, offline_tools.UPSTREAM_BIND_FAILURES)
        # The offline mirror must still be the callable that gets executed.
        self.assertIs(offline_tools.__dict__[target].__module__, "offline_tools")

    def test_upstream_mode_refuses_rather_than_hanging(self):
        target = "get_pylabrobot_documentation_liquid"
        registry = ({"name": target, "upstream_module": "biomni.tool.lab_automation"},)
        with mock.patch.dict(sys.modules, {"pandas": mock.MagicMock()}), \
                mock.patch.object(offline_tools, "OFFLINE_TOOLS", registry):
            with self.assertRaises(RuntimeError) as caught:
                offline_tools.bind_upstream("upstream")
        self.assertIn("requires_network", str(caught.exception))

    def test_local_mode_binds_nothing(self):
        self.assertEqual(offline_tools.bind_upstream("local"), {})
        self.assertEqual(offline_tools.UPSTREAM_BIND_SKIPPED, {})


class ServiceUnitTest(unittest.TestCase):
    def test_restart_is_bounded_so_a_bind_failure_is_visible(self):
        text = (HERE / "a1-chat.service.example").read_text(encoding="utf-8")
        self.assertIn("RestartSec=30", text)
        self.assertIn("StartLimitBurst=5", text)
        self.assertNotIn("RestartSec=3\n", text)


if __name__ == "__main__":
    unittest.main()
