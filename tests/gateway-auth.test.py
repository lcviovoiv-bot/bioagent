"""Unit tests for P0 gateway hardening (auth / task-id / workDir) — stdlib only.

Does not import gateway.py (which pulls FastAPI + the vendor LLM stack and
chdirs); it tests gateway_auth directly, which is the module wired into the
gateway middleware and route handlers.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "integrations" / "biogenius"
sys.path.insert(0, str(HERE))

import gateway_auth as ga  # noqa: E402


class TokenTest(unittest.TestCase):
    def test_tokens_match_constant_time_compare_and_fail_closed(self) -> None:
        self.assertTrue(ga.tokens_match("secret-token", "secret-token"))
        # any mismatch is False
        self.assertFalse(ga.tokens_match("secret-token", "secret-token "))
        self.assertFalse(ga.tokens_match("secret-token", "Secret-token"))
        # empty / None never match (fail closed both ways)
        self.assertFalse(ga.tokens_match("", "secret-token"))
        self.assertFalse(ga.tokens_match("secret-token", ""))
        self.assertFalse(ga.tokens_match(None, "secret-token"))
        self.assertFalse(ga.tokens_match("secret-token", None))
        self.assertFalse(ga.tokens_match(123, "secret-token"))
        # non-ascii input never crashes
        self.assertTrue(ga.tokens_match("令牌", "令牌"))

    def test_health_is_public_everything_else_requires_the_token(self) -> None:
        # /health (and its trailing-slash form) stays reachable without a token
        ga.authorize_request("/health", "", "")
        ga.authorize_request("/health/", "", "")
        # gateway without a token serves nothing else (fail closed, 503)
        for path in ("/plan", "/confirm", "/execute-step", "/debug", "/check", "/execute",
                     "/jobs/zs123", "/jobs/zs123/stop", "/docs", "/openapi.json"):
            with self.subTest(unconfigured=path):
                with self.assertRaises(ga.GatewayError) as cm:
                    ga.authorize_request(path, "anything", "")
                self.assertEqual(cm.exception.status_code, 503)
        # configured gateway: missing / wrong token is 401, correct token passes
        for bad in ("", "wrong", "X-BioGenius-Gateway-Token"):
            with self.subTest(bad=bad):
                with self.assertRaises(ga.GatewayError) as cm:
                    ga.authorize_request("/plan", bad, "real-token")
                self.assertEqual(cm.exception.status_code, 401)
        ga.authorize_request("/plan", "real-token", "real-token")
        ga.authorize_request("/jobs/zs123/stop", "real-token", "real-token")
        # header values are compared whole — no prefix match
        with self.assertRaises(ga.GatewayError):
            ga.authorize_request("/plan", "real-token-extra", "real-token")


class TaskIdTest(unittest.TestCase):
    def test_server_generated_ids_are_safe_and_unique(self) -> None:
        seen = set()
        for _ in range(200):
            task_id = ga.new_task_id()
            self.assertTrue(ga.is_safe_task_id(task_id), task_id)
            self.assertTrue(task_id.startswith("zs"))
            seen.add(task_id)
        self.assertEqual(len(seen), 200)

    def test_unsafe_and_traversal_ids_rejected(self) -> None:
        bad = [
            "",
            ".",
            "..",
            "../zs",
            "zs/../../etc/passwd",
            "zs\\..",
            "a:b",
            " zs",
            "zs ",
            "zs\t",
            "zs\n",
            "-zs",
            "_zs",
            "zs;rm -rf",
            "x" * (ga.TASK_ID_MAX_LEN + 1),
            "zs$HOME",
            None,
            123,
            ["zs"],
        ]
        for raw in bad:
            with self.subTest(raw=raw):
                self.assertFalse(ga.is_safe_task_id(raw))

    def test_safe_ids_accepted(self) -> None:
        for good in ("zs1760000000abcd1234", "bm20260919abc", "task-with-dash",
                     "t_underscore", "Z9", "a" * ga.TASK_ID_MAX_LEN):
            with self.subTest(good=good):
                self.assertTrue(ga.is_safe_task_id(good))

    def test_require_task_id_returns_validated_id_or_400(self) -> None:
        self.assertEqual(ga.require_task_id("zs1760000000abcd1234"), "zs1760000000abcd1234")
        for raw in ("../../etc/passwd", "", "..", None, 5):
            with self.subTest(raw=raw):
                with self.assertRaises(ga.GatewayError) as cm:
                    ga.require_task_id(raw)
                self.assertEqual(cm.exception.status_code, 400)


class WorkDirTest(unittest.TestCase):
    def setUp(self) -> None:
        self._saved = os.environ.get(ga.WORK_DIR_ROOTS_ENV)

    def tearDown(self) -> None:
        if self._saved is None:
            os.environ.pop(ga.WORK_DIR_ROOTS_ENV, None)
        else:
            os.environ[ga.WORK_DIR_ROOTS_ENV] = self._saved

    def test_absent_work_dir_is_none(self) -> None:
        os.environ.pop(ga.WORK_DIR_ROOTS_ENV, None)
        self.assertIsNone(ga.resolve_work_dir(None))
        self.assertIsNone(ga.resolve_work_dir(""))
        self.assertIsNone(ga.resolve_work_dir("   "))
        self.assertIsNone(ga.resolve_work_dir(123))

    def test_unconfigured_allowlist_rejects_every_work_dir(self) -> None:
        os.environ.pop(ga.WORK_DIR_ROOTS_ENV, None)
        for raw in ("/tmp/evil", "C:\\Windows\\Temp\\evil", "relative/path", "../../etc"):
            with self.subTest(raw=raw):
                with self.assertRaises(ga.GatewayError) as cm:
                    ga.resolve_work_dir(raw)
                self.assertEqual(cm.exception.status_code, 400)

    def test_null_byte_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            os.environ[ga.WORK_DIR_ROOTS_ENV] = tmp
            with self.assertRaises(ga.GatewayError):
                ga.resolve_work_dir(str(Path(tmp) / "jo\x00b"))

    def test_inside_root_resolved_outside_root_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            os.environ[ga.WORK_DIR_ROOTS_ENV] = str(root)
            inside = root / "u1" / "p1" / "job1"
            self.assertEqual(ga.resolve_work_dir(str(inside)), inside)
            self.assertEqual(ga.resolve_work_dir(str(root)), root)
            for raw in (
                str(root.parent / "evil"),
                str(root / "u1" / ".." / ".." / "evil"),
                "relative/path",
            ):
                with self.subTest(raw=raw):
                    with self.assertRaises(ga.GatewayError) as cm:
                        ga.resolve_work_dir(raw)
                    self.assertEqual(cm.exception.status_code, 400)

    def test_roots_parse_from_env(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            a = Path(tmp) / "a"
            b = Path(tmp) / "b"
            a.mkdir()
            b.mkdir()
            os.environ[ga.WORK_DIR_ROOTS_ENV] = os.pathsep.join([str(a), str(b), "  "])
            self.assertEqual({p for p in ga.work_dir_roots()}, {a.resolve(), b.resolve()})

    def test_symlink_escape_from_root_rejected(self) -> None:
        outside = Path(tempfile.mkdtemp())
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                os.environ[ga.WORK_DIR_ROOTS_ENV] = str(root)
                link = root / "escape"
                try:
                    link.symlink_to(outside, target_is_directory=True)
                except (OSError, NotImplementedError):
                    self.skipTest("symlinks unavailable on this platform")
                with self.assertRaises(ga.GatewayError) as cm:
                    ga.resolve_work_dir(str(link / "job"))
                self.assertEqual(cm.exception.status_code, 400)
                # a symlink pointing back inside the root is fine
                inner = root / "real"
                inner.mkdir()
                link2 = root / "inner-link"
                link2.symlink_to(inner, target_is_directory=True)
                self.assertEqual(ga.resolve_work_dir(str(link2)), inner)
        finally:
            shutil.rmtree(outside, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
