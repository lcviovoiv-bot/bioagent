"""Safety tests for the isolated CI-owned PostgreSQL launcher (stdlib only)."""

from __future__ import annotations

import contextlib
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "ci-owned-postgres.py"
spec = importlib.util.spec_from_file_location("ci_owned_postgres", SCRIPT)
ci = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(ci)


class OwnedPostgresTests(unittest.TestCase):
    def test_redaction_and_port(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            ci._redacted_log(
                "postgres://other_user:unlisted-secret@localhost/db?sslmode=disable "
                "password=another-secret"
            )
        self.assertNotIn("unlisted-secret", output.getvalue())
        self.assertNotIn("another-secret", output.getvalue())
        self.assertNotIn("postgres://", output.getvalue())
        self.assertNotIn("sslmode=", output.getvalue())
        self.assertIn("<redacted-postgres-url>", output.getvalue())
        self.assertGreaterEqual(ci._find_free_port(), 1024)

    def test_password_assignment_with_quoted_and_unquoted_values(self):
        sanitized = ci._sanitize_diagnostic(
            "password=plain-value password='quoted value' PASSWORD=upper-value"
        )
        for secret in ("plain-value", "quoted value", "upper-value"):
            self.assertNotIn(secret, sanitized)
        self.assertEqual(sanitized.count("<redacted>"), 3)

    def test_failing_command_stderr_is_sanitized(self):
        stderr = (
            "connect failed: postgresql://service-user:stderr-secret@db.internal/private\n"
            "driver options password=stderr-password"
        )
        failed = subprocess.CompletedProcess(["pg_ctl.exe"], 1, stdout="", stderr=stderr)
        with mock.patch.object(ci.subprocess, "run", return_value=failed):
            with self.assertRaises(SystemExit) as raised:
                ci._run(["pg_ctl.exe"], check=True)
        diagnostic = str(raised.exception)
        for secret in ("stderr-secret", "stderr-password", "postgresql://", "service-user"):
            self.assertNotIn(secret, diagnostic)
        self.assertIn("<redacted-postgres-url>", diagnostic)
        self.assertIn("password=<redacted>", diagnostic)

    def test_pg_bin_fails_closed_without_configured_runtime(self):
        with mock.patch.dict(os.environ, {"BIOGENIUS_CI_PG_BIN": "", "BIOGENIUS_PG_BIN": ""}):
            with mock.patch.object(ci.subprocess, "run", side_effect=OSError("not found")):
                with self.assertRaises(SystemExit) as raised:
                    ci._pg_bin_dir(mock.Mock(pg_bin=None))
        self.assertIn("BIOGENIUS_CI_PG_BIN", str(raised.exception))
        self.assertNotIn("postgres://", str(raised.exception))

    def test_stop_failure_preserves_owned_directory_and_fails(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            datadir = workdir / "data"
            datadir.mkdir(parents=True)
            removed = []
            calls = []

            def fake_run(cmd, **kwargs):
                calls.append((cmd, kwargs))
                return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="stop failed")

            with self.assertRaisesRegex(RuntimeError, "preserving owned cluster directory"):
                ci._stop_and_remove_owned_cluster(
                    root / "pg_ctl.exe", datadir, workdir,
                    stop_may_have_started=True, run=fake_run,
                    remove_tree=lambda path: removed.append(path),
                )
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][0][-1], "stop")
            self.assertTrue(workdir.exists())
            self.assertEqual(removed, [])

    def test_stop_success_requires_status_confirmation_before_cleanup(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            datadir = workdir / "data"
            datadir.mkdir(parents=True)
            calls = []

            def fake_run(cmd, **kwargs):
                calls.append(cmd)
                rc = 0 if cmd[-1] == "stop" else 3
                return subprocess.CompletedProcess(cmd, rc, stdout="", stderr="")

            ci._stop_and_remove_owned_cluster(
                root / "pg_ctl.exe", datadir, workdir,
                stop_may_have_started=True, run=fake_run,
            )
            self.assertEqual([cmd[-1] for cmd in calls], ["stop", "status"])
            self.assertFalse(workdir.exists())

    def test_ambiguous_status_preserves_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            datadir = workdir / "data"
            datadir.mkdir(parents=True)
            calls = []

            def fake_run(cmd, **kwargs):
                calls.append(cmd)
                return subprocess.CompletedProcess(cmd, 0, stdout="still running", stderr="")

            with mock.patch.object(ci.time, "sleep"):
                with mock.patch.object(ci.time, "monotonic", side_effect=[0, 0, 16]):
                    with self.assertRaisesRegex(RuntimeError, "did not confirm"):
                        ci._stop_and_remove_owned_cluster(
                            root / "pg_ctl.exe", datadir, workdir,
                            stop_may_have_started=True, run=fake_run,
                        )
            self.assertEqual(calls[0][-1], "stop")
            self.assertGreater(len(calls), 1)
            self.assertTrue(workdir.exists())

    def test_no_start_attempt_removes_owned_init_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            (workdir / "data").mkdir(parents=True)
            calls = []
            ci._stop_and_remove_owned_cluster(
                root / "pg_ctl.exe", workdir / "data", workdir,
                stop_may_have_started=False,
                run=lambda *args, **kwargs: calls.append(args),
            )
            self.assertEqual(calls, [])
            self.assertFalse(workdir.exists())

    def test_failure_can_keep_data_only_after_cluster_stopped(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            datadir = workdir / "data"
            datadir.mkdir(parents=True)
            calls = []

            def fake_run(cmd, **kwargs):
                calls.append(cmd)
                return subprocess.CompletedProcess(cmd, 0 if cmd[-1] == "stop" else 3)

            ci._stop_and_remove_owned_cluster(
                root / "pg_ctl.exe", datadir, workdir,
                stop_may_have_started=True, remove_data=False, run=fake_run,
            )
            self.assertTrue(workdir.exists())
            self.assertEqual([cmd[-1] for cmd in calls], ["stop", "status"])

    def test_main_overrides_all_database_environment_before_child(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            marker = root / "child-env.txt"
            calls = []

            def fake_pg(cmd, **kwargs):
                calls.append(cmd)
                if cmd[0].endswith("pg_controldata"):
                    return subprocess.CompletedProcess(
                        cmd, 0, stdout="Database system identifier: 7412345678901234567\n", stderr=""
                    )
                if "-D" in cmd:
                    (Path(cmd[cmd.index("-D") + 1])).mkdir(parents=True, exist_ok=True)
                rc = 3 if cmd[-1] == "status" else 0
                return subprocess.CompletedProcess(cmd, rc, stdout="", stderr="")

            code = (
                "import os; "
                f"open({str(marker)!r}, 'w').write('|'.join(os.environ.get(k, '') for k in "
                "('DATABASE_URL','TEST_DATABASE_URL','BIOGENIUS_GO_TEST_DATABASE_URL',"
                "'WB4R_TEST_DATABASE_URL','LISTEN_ADDR','BIOAGENT_ISOLATED_PG_CLUSTER',"
                "'BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER','BIOAGENT_TEST_PG_DATA_DIRECTORY')))"
            )
            argv = ["ci-owned-postgres.py", "--", sys.executable, "-c", code]
            with mock.patch.object(sys, "argv", argv), \
                    mock.patch.object(ci, "_pg_bin_dir", return_value=root / "bin"), \
                    mock.patch.object(ci, "_find_free_port", return_value=54321), \
                    mock.patch.object(ci, "_wait_ready"), \
                    mock.patch.object(ci, "_run", side_effect=fake_pg), \
                    mock.patch.object(ci.tempfile, "mkdtemp", return_value=str(workdir)), \
                    mock.patch.dict(os.environ, {
                        "DATABASE_URL": "postgres://inherited.invalid/a",
                        "TEST_DATABASE_URL": "postgres://inherited.invalid/b",
                        "BIOGENIUS_GO_TEST_DATABASE_URL": "postgres://inherited.invalid/c",
                        "WB4R_TEST_DATABASE_URL": "postgres://inherited.invalid/d",
                    }):
                rc = ci.main()

            self.assertEqual(rc, 0)
            (
                database_url,
                test_url,
                go_url,
                wb4r_url,
                listen_addr,
                isolated_cluster,
                system_identifier,
                data_directory,
            ) = marker.read_text().split("|")
            self.assertNotIn("inherited.invalid", marker.read_text())
            self.assertEqual(database_url, test_url)
            self.assertEqual(database_url, go_url)
            # control/internal/testpgconfig rejects databases outside the
            # bioagent_funding_test_ / bioagent_wb4r_ prefixes.
            self.assertIn("/bioagent_funding_test_ci_owned?", database_url)
            self.assertIn("/bioagent_wb4r_ci_owned?", wb4r_url)
            # The Go fixtures abort unless the launcher declares the cluster
            # disposable; the child must inherit that guard.
            self.assertEqual(isolated_cluster, "1")
            # ...and pins the exact server it is allowed to touch.
            self.assertEqual(system_identifier, "7412345678901234567")
            self.assertTrue(Path(data_directory).is_absolute())
            self.assertEqual(listen_addr, "127.0.0.1:54321")
            start = next(cmd for cmd in calls if cmd[-1] == "start")
            self.assertEqual(Path(start[start.index("-D") + 1]), workdir / "data")
            options = start[start.index("-o") + 1]
            self.assertIn("-h 127.0.0.1", options)
            self.assertEqual(
                "dynamic_shared_memory_type=mmap" in options,
                sys.platform.startswith("linux"),
            )
            self.assertIn("stop", [cmd[-1] for cmd in calls])
            self.assertIn("status", [cmd[-1] for cmd in calls])
            self.assertFalse(workdir.exists())

    def test_start_failure_still_attempts_verified_stop_before_removal(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            workdir = root / "owned-cluster"
            calls = []

            def fake_pg(cmd, **kwargs):
                calls.append(cmd)
                if cmd[-1] == "start":
                    raise SystemExit("simulated start error")
                # initdb creates the data directory, and the launcher appends the
                # unix_socket_directories line to postgresql.conf inside it on
                # POSIX. The double has to leave that directory behind or the
                # next step fails on Linux only.
                if "-D" in cmd:
                    Path(cmd[cmd.index("-D") + 1]).mkdir(parents=True, exist_ok=True)
                rc = 3 if cmd[-1] == "status" else 0
                return subprocess.CompletedProcess(cmd, rc, stdout="", stderr="")

            argv = ["ci-owned-postgres.py", "--", sys.executable, "-c", "pass"]
            with mock.patch.object(sys, "argv", argv), \
                    mock.patch.object(ci, "_pg_bin_dir", return_value=root / "bin"), \
                    mock.patch.object(ci, "_find_free_port", return_value=54322), \
                    mock.patch.object(ci, "_wait_ready"), \
                    mock.patch.object(ci, "_run", side_effect=fake_pg), \
                    mock.patch.object(ci.tempfile, "mkdtemp", return_value=str(workdir)):
                with self.assertRaisesRegex(SystemExit, "simulated start error"):
                    ci.main()

            self.assertEqual([cmd[-1] for cmd in calls[-2:]], ["stop", "status"])
            self.assertFalse(workdir.exists())


if __name__ == "__main__":
    unittest.main()
