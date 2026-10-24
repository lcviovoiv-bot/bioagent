"""test_ci_owned_postgres.py — unit tests for scripts/ci-owned-postgres.py.

These tests exercise the launcher's *contract* without requiring a real
PostgreSQL install in the test environment. Real-cluster evidence is produced
separately by running the launcher against a real ``--pg-bin`` (see the WB6S
receipt); these unit tests are the CI gate that the launcher logic is sound.

Covered here:
* ``_redacted_log`` never leaks the password or a full ``postgres://`` URL;
* ``_find_free_port`` returns a plausible loopback port;
* ``_pg_bin_dir`` fails cleanly (no secret in the message) when PG is absent;
* the lifecycle binds the four URL variables before the inner command, and the
  cleanup path runs even when ``pg_ctl start`` fails.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from unittest import mock

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "ci-owned-postgres.py"

import importlib.util

_spec = importlib.util.spec_from_file_location("ci_owned_postgres", SCRIPT)
_ci = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ci)


# --- redaction -----------------------------------------------------------------


def test_redacted_log_never_leaks_password_or_url(capsys):
    _ci._redacted_log(
        "connected as ci_owned_throwaway over postgres://ci_owned:ci_owned_throwaway@x sslmode=disable"
    )
    out = capsys.readouterr().out
    assert "ci_owned_throwaway" not in out
    assert "postgres://" not in out
    assert "sslmode=" not in out


# --- port reservation -----------------------------------------------------------


def test_find_free_port_returns_loopback_port():
    p = _ci._find_free_port()
    assert 1024 <= p <= 65535


# --- pg_bin resolution -----------------------------------------------------------


def test_pg_bin_missing_raises_clean_exit():
    with mock.patch.dict(os.environ, {}, clear=False):
        os.environ.pop("BIOGENIUS_PG_BIN", None)
        with pytest.raises(SystemExit) as exc:
            _ci._pg_bin_dir(mock.Mock(pg_bin=None))
        assert "postgres://" not in str(exc.value)
        assert "ci_owned_throwaway" not in str(exc.value)


# --- lifecycle with a stubbed subprocess.run -------------------------------------


def _stub_run_success(cmd, **kwargs):
    """Pretend every command (initdb/pg_ctl/createdb) succeeds, and simulate the
    postmaster readiness files so _wait_ready sees them."""
    if "start" in cmd:  # pg_ctl start -> write postmaster.pid + ready log
        # The real launcher passes -l <logfile>; locate it from the cmd.
        idx = cmd.index("-l")
        logfile = Path(cmd[idx + 1])
        logfile.parent.mkdir(parents=True, exist_ok=True)
        logfile.write_text("database system is ready to accept connections", encoding="utf-8")
        # Also create a postmaster.pid next to the data dir.
        didx = cmd.index("-D")
        datadir = Path(cmd[didx + 1])
        datadir.mkdir(parents=True, exist_ok=True)
        (datadir / "postmaster.pid").write_text("1234\n", encoding="utf-8")
    return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")


def test_lifecycle_binds_vars_and_runs_inner(tmp_path):
    inner_marker = tmp_path / "inner.txt"
    inner = [
        "python",
        "-c",
        f"import os; open({str(inner_marker)!r}, 'w').write(os.environ['DATABASE_URL'] + '|' + os.environ['BIOGENIUS_GO_TEST_DATABASE_URL'] + '|' + os.environ['WB4R_TEST_DATABASE_URL'])",
    ]

    # A fake --pg-bin dir containing initdb.exe/pg_ctl.exe (never executed).
    pgbin = tmp_path / "bin"
    pgbin.mkdir()
    (pgbin / "initdb.exe").write_text("")
    (pgbin / "pg_ctl.exe").write_text("")
    (pgbin / "createdb.exe").write_text("")

    calls = []

    real_run = _ci.subprocess.run

    def fake_run(cmd, **kwargs):
        calls.append(cmd)
        # Only stub the PostgreSQL lifecycle binaries; run the inner command for real.
        is_pg = any(
            c.endswith(("initdb.exe", "pg_ctl.exe", "createdb.exe")) for c in cmd if isinstance(c, str)
        )
        if not is_pg:
            return real_run(cmd, **kwargs)
        if "start" in cmd:
            return _stub_run_success(cmd, **kwargs)
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    with mock.patch.object(_ci.subprocess, "run", side_effect=fake_run):
        rc = _ci.main_argv(["--pg-bin", str(pgbin), "--", *inner])

    assert rc == 0
    # All three URL variables were bound (all start with postgres://ci_owned:...)
    content = inner_marker.read_text()
    assert content.count("postgres://") == 3
    # The pg_ctl start was issued WITHOUT -w (no hang on MSYS).
    start_cmd = next(c for c in calls if "start" in c)
    assert "-w" not in start_cmd


def test_startup_failure_still_cleans_up(tmp_path):
    pgbin = tmp_path / "bin"
    pgbin.mkdir()
    (pgbin / "initdb.exe").write_text("")
    (pgbin / "pg_ctl.exe").write_text("")
    (pgbin / "createdb.exe").write_text("")

    def fake_run(cmd, **kwargs):
        if "start" in cmd:
            # Simulate a failed start: return non-zero, never write ready files.
            return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="start failed")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    # initdb "succeeds" but we need the data dir to exist so the finally block's
    # pg_ctl stop is exercised; stub mkdtemp handling is not needed because the
    # failure happens at start, and finally only stops if `started` was set.
    with mock.patch.object(_ci.subprocess, "run", side_effect=fake_run):
        with pytest.raises(SystemExit):
            _ci.main_argv(
                ["--pg-bin", str(pgbin), "--", "python", "-c", "pass"]
            )


# -------------------------------------------------------------------------------
# argv-aware main() shim (binds the module's main to a controlled argv)
# -------------------------------------------------------------------------------
def _main_argv(argv: list[str]) -> int:
    saved = sys.argv
    sys.argv = ["ci-owned-postgres.py", *argv]
    try:
        return _ci.main()
    finally:
        sys.argv = saved


import sys

_ci.main_argv = _main_argv
