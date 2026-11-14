"""Guardrails added 2026-11-14 (M3): #!CLI acceptance, loopback-only bind, bind-error exit.

Each test pins one behaviour that previously had no coverage:
  - upstream supports the #!CLI marker (agent/a1.py:1505-1516) but the worker
    rejected language="cli" with 422;
  - BIOMNI_CHAT_A1_HOST accepted any address, so a bearer-only entry point
    could be published;
  - a bind failure escaped as a traceback and Restart=on-failure turned it into
    a 3-second crash loop.
"""
from __future__ import annotations

import os
import unittest
from unittest import mock

import a1_chat_server as server
import a1_chat_sessions as sessions_mod
import a1_sandbox_payload as payload

TOKEN = "t" * 40


class CliLanguageTest(unittest.TestCase):
    def test_sessions_accept_cli(self):
        self.assertIn("cli", sessions_mod._LANGUAGES)

    def test_sandbox_payload_accepts_cli(self):
        self.assertIn("cli", payload.LANGUAGES)

    def test_validate_does_not_reject_cli(self):
        chat = sessions_mod.ChatSessions.__new__(sessions_mod.ChatSessions)
        out = chat._validate("sid-1", "cli", "echo hi", 5)
        self.assertEqual(out[1], "cli")

    def test_validate_still_rejects_unknown_language(self):
        chat = sessions_mod.ChatSessions.__new__(sessions_mod.ChatSessions)
        with self.assertRaises(sessions_mod.ChatSessionError) as ctx:
            chat._validate("sid-1", "clojure", "echo hi", 5)
        self.assertEqual(str(ctx.exception), "chat_language_invalid")


class LoopbackBindTest(unittest.TestCase):
    def _env(self, **extra):
        base = {"BIOMNI_CHAT_A1_TOKEN": TOKEN}
        base.update(extra)
        return mock.patch.dict(os.environ, base, clear=True)

    def test_default_is_loopback(self):
        with self._env():
            self.assertEqual(server.ChatConfig.from_env().host, "127.0.0.1")

    def test_loopback_aliases_allowed(self):
        for host in ("127.0.0.1", "::1", "localhost"):
            with self._env(BIOMNI_CHAT_A1_HOST=host):
                self.assertEqual(server.ChatConfig.from_env().host, host)

    def test_public_host_rejected(self):
        with self._env(BIOMNI_CHAT_A1_HOST="0.0.0.0"):
            with self.assertRaises(RuntimeError) as ctx:
                server.ChatConfig.from_env()
        self.assertEqual(str(ctx.exception), "chat_a1_host_not_loopback")

    def test_public_host_allowed_only_with_explicit_optin(self):
        with self._env(BIOMNI_CHAT_A1_HOST="0.0.0.0", BIOMNI_CHAT_A1_ALLOW_NON_LOOPBACK="1"):
            self.assertEqual(server.ChatConfig.from_env().host, "0.0.0.0")


class BindErrorExitTest(unittest.TestCase):
    def test_bind_oserror_returns_3(self):
        # ChatConfig is a plain class with a from_env classmethod, so a stand-in
        # object is enough: main() only forwards it to serve().
        fake = mock.Mock()
        with mock.patch.dict(os.environ, {"BIOMNI_CHAT_A1_TOKEN": TOKEN}, clear=True), \
                mock.patch.object(server.ChatConfig, "from_env", return_value=fake), \
                mock.patch.object(server, "serve", side_effect=OSError(98, "Address already in use")):
            self.assertEqual(server.main(), 3)

    def test_runtime_error_still_returns_2(self):
        with mock.patch.dict(os.environ, {"BIOMNI_CHAT_A1_TOKEN": TOKEN}, clear=True), \
                mock.patch.object(server.ChatConfig, "from_env", side_effect=RuntimeError("chat_a1_token_missing")):
            self.assertEqual(server.main(), 2)


if __name__ == "__main__":
    unittest.main()
