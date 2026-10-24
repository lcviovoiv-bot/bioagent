#!/usr/bin/env python
"""ci-owned-postgres.py — self-hosted CI owned throwaway PostgreSQL launcher.

WB6S (WorkBuddy-6, V3.8 source-execution wave). Owns *only* its own temporary
PostgreSQL cluster: it ``initdb`` a fresh data directory under the worktree's
throwaway area, starts it on a loopback port with ``pg_ctl``, exports the four
database URL variables *before* any Go test module loads, runs the caller's
command, then stops the cluster and removes the data directory.

Hard rules (mirroring the task book acceptance criteria):

* It never touches a development, production, or pre-existing database. It only
  ever creates a cluster inside its own throwaway directory.
* The four database URL variables are bound *before* any test module loads, so
  a test that falls back to ``postgres://...@127.0.0.1:5432/...`` (see
  ``control/internal/auth/signup_test.go`` / ``control/internal/config/config.go``)
  can never reach a shared instance.
* Connection URLs and credentials are never printed. The script logs only the
  host/port/db *name*, never the password or full ``postgres://`` string.
* If cluster startup fails, the cleanup path still runs (stop + remove), so a
  failed run leaves no stray postgres processes or data directories behind.

Usage:
    python scripts/ci-owned-postgres.py --pg-bin <dir> -- <command...>

``--pg-bin`` must point at a directory containing ``initdb.exe`` and
``pg_ctl.exe`` (the EnterpriseDB Windows-x64-binaries zip layout is
``<pgsql>/bin``). When omitted, it falls back to ``BIOGENIUS_PG_BIN`` and then
to ``pg_config --bindir`` if PostgreSQL is on PATH.
"""

from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# The three Go test URL variables that exist in the control/ tree, plus the
# canonical listen address used by config.Load(). WB6S task book says "all four
# database variables are bound before any test module loads" — we bind all four
# to the same owned loopback cluster so no test can fall back to a shared db.
URL_ENV_NAMES = (
    "DATABASE_URL",
    "BIOGENIUS_GO_TEST_DATABASE_URL",
    "WB4R_TEST_DATABASE_URL",
)

# Superuser + database names for the owned cluster. These are throwaway, local,
# and never printed verbatim in a connection URL in logs.
_PG_USER = "ci_owned"
_PG_PASSWORD = "ci_owned_throwaway"
_PG_DB = "biogenius_ci_owned"
# WB4R freeze-replay tests validate that their DB name has a `bioagent_wb4r_`
# prefix (loopback only); use a dedicated database on the same owned cluster.
_PG_WB4R_DB = "bioagent_wb4r_ci_owned"


def _find_free_port() -> int:
    """Reserve a loopback port by binding then closing, minimising races."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_ready(port: int, datadir: Path, logfile: Path, timeout: float = 30.0) -> None:
    """Wait until the postmaster reports it is ready to accept connections.

    We cannot rely on ``pg_ctl -w`` on Windows/MSYS (it can hang), and a raw TCP
    probe from a sandboxed child can be blocked by the sandbox's network policy
    even when the postmaster is listening. So we wait on filesystem evidence
    instead: the ``postmaster.pid`` file must exist AND the server log must
    contain a "ready to accept connections" line. Both are local file reads.
    """
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        pidfile = datadir / "postmaster.pid"
        if pidfile.exists():
            try:
                text = logfile.read_text(encoding="utf-8", errors="replace")
            except OSError:
                text = ""
            if "ready to accept connections" in text or "database system is ready" in text:
                return
        time.sleep(0.3)
    raise SystemExit(
        f"ci-owned-postgres: postmaster did not become ready on 127.0.0.1:{port} "
        f"within {timeout}s (checked postmaster.pid + server log)"
    )


def _pg_bin_dir(args: argparse.Namespace) -> Path:
    candidates = []
    if args.pg_bin:
        candidates.append(Path(args.pg_bin))
    env = os.environ.get("BIOGENIUS_PG_BIN")
    if env:
        candidates.append(Path(env))
    for d in candidates:
        if (d / "initdb.exe").exists() and (d / "pg_ctl.exe").exists():
            return d
    # Last resort: pg_config on PATH.
    try:
        out = subprocess.run(
            ["pg_config", "--bindir"], check=True, capture_output=True, text=True
        ).stdout.strip()
        if out and (Path(out) / "initdb.exe").exists():
            return Path(out)
    except Exception:
        pass
    raise SystemExit(
        "ci-owned-postgres: cannot locate initdb.exe/pg_ctl.exe; "
        "pass --pg-bin <dir> or set BIOGENIUS_PG_BIN"
    )


def _run(
    cmd: list[str], *, check: bool = True, no_capture: bool = False
) -> subprocess.CompletedProcess:
    """Run a command without echoing secrets; return the CompletedProcess.

    ``no_capture=True`` redirects the child's stdio to ``DEVNULL``/a log file
    instead of a pipe. This is required for ``pg_ctl start``: the postmaster it
    spawns inherits any pipe handles, so ``subprocess.run(capture_output=True)``
    would block waiting for EOF that never comes (postgres keeps the handle).
    """
    if no_capture:
        proc = subprocess.run(
            cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, check=False,
        )
    else:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if check and proc.returncode != 0:
        if no_capture:
            raise SystemExit(f"ci-owned-postgres: command failed ({cmd[0]}), rc={proc.returncode}")
        # Print only stderr tail, never connection URLs.
        err = (proc.stderr or "").strip().splitlines()
        tail = "\n".join(err[-15:]) if err else "(no stderr)"
        raise SystemExit(f"ci-owned-postgres: command failed ({cmd[0]}):\n{tail}")
    return proc


def _redacted_log(msg: str) -> None:
    """Log a line that is guaranteed to contain no password or full URL."""
    # Strip anything that looks like a postgres:// URL or a password= token.
    for token in (_PG_PASSWORD, "postgres://", "sslmode="):
        msg = msg.replace(token, "<redacted>")
    print(f"[ci-owned-postgres] {msg}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", help="directory containing initdb.exe and pg_ctl.exe")
    parser.add_argument(
        "--cwd",
        help="working directory in which to run the inner command (default: inherit)",
    )
    parser.add_argument(
        "--keep-on-fail",
        action="store_true",
        help="leave the data directory in place if the inner command fails (for forensics)",
    )
    parser.add_argument("cmd", nargs=argparse.REMAINDER, help="command to run after cluster is up")
    args = parser.parse_args()

    # argparse.REMAINDER keeps a literal "--" as the first token when the caller
    # used `-- <cmd>`; strip it so the inner command is clean.
    cmd = list(args.cmd)
    if cmd and cmd[0] == "--":
        cmd = cmd[1:]
    if not cmd:
        raise SystemExit("ci-owned-postgres: no command to run after cluster startup")

    pgbin = _pg_bin_dir(args)
    initdb = pgbin / "initdb.exe"
    pg_ctl = pgbin / "pg_ctl.exe"

    # Owned throwaway directory. Resolved to a real path so cleanup is stable.
    workdir = Path(tempfile.mkdtemp(prefix="ci-owned-pg-", dir=Path.cwd()))
    datadir = workdir / "data"
    port = _find_free_port()

    started = False
    inner_rc = 1
    try:
        # 1) initdb a fresh cluster (trust auth on loopback only; throwaway).
        _redacted_log(f"initdb fresh cluster under owned dir (port {port})")
        _run(
            [
                str(initdb),
                "-D",
                str(datadir),
                "-U",
                _PG_USER,
                "--auth=trust",
                "--encoding=UTF8",
                "--no-locale",
            ],
            check=True,
        )

        # 2) start it on the loopback port only. We deliberately do NOT pass
        #    `-w` to pg_ctl: on Windows under MSYS/Git Bash, `pg_ctl -w start`
        #    can hang even after the postmaster is ready. Instead we start
        #    non-blocking and wait on filesystem readiness evidence.
        logfile = workdir / "postgres.log"
        _run(
            [
                str(pg_ctl),
                "-D",
                str(datadir),
                "-l",
                str(logfile),
                "-o",
                f"-p {port} -h 127.0.0.1",
                "start",
            ],
            check=True,
            no_capture=True,
        )
        started = True
        _redacted_log(f"start issued (127.0.0.1:{port}); waiting for readiness")
        _wait_ready(port, datadir, logfile)
        _redacted_log(f"cluster ready (127.0.0.1:{port})")

        # 3) create the throwaway databases. The WB4R freeze-replay tests
        #    require their own database whose name starts with `bioagent_wb4r_`
        #    (see control/internal/billing/freeze_replay_test.go), so we create
        #    two databases on the SAME owned cluster — one for the general
        #    tests and one for the WB4R transaction-evidence tests.
        createdb = pgbin / "createdb.exe"
        for dbname in (_PG_DB, _PG_WB4R_DB):
            _run(
                [
                    str(createdb),
                    "-h",
                    "127.0.0.1",
                    "-p",
                    str(port),
                    "-U",
                    _PG_USER,
                    dbname,
                ],
                check=True,
            )

        # 4) bind the four database variables to this owned cluster *before*
        #    any test module loads. We set env on the child process (and the
        #    current process) so a fallback in signup_test.go/config.go can
        #    never reach a shared instance.
        db_url = (
            f"postgres://{_PG_USER}:{_PG_PASSWORD}@127.0.0.1:{port}/{_PG_DB}?sslmode=disable"
        )
        wb4r_url = (
            f"postgres://{_PG_USER}:{_PG_PASSWORD}@127.0.0.1:{port}/{_PG_WB4R_DB}?sslmode=disable"
        )
        child_env = dict(os.environ)
        child_env["DATABASE_URL"] = db_url
        child_env["BIOGENIUS_GO_TEST_DATABASE_URL"] = db_url
        child_env["WB4R_TEST_DATABASE_URL"] = wb4r_url
        child_env["LISTEN_ADDR"] = f"127.0.0.1:{port}"

        _redacted_log("database variables bound; running inner command")
        inner = subprocess.run(cmd, env=child_env, cwd=args.cwd, check=False)
        inner_rc = inner.returncode
        _redacted_log(f"inner command exited {inner_rc}")
    finally:
        # 5) Always stop the cluster and remove the data dir — even on failure.
        if started:
            _run(
                [str(pg_ctl), "-D", str(datadir), "-m", "fast", "stop"],
                check=False,
                no_capture=True,
            )
            _redacted_log("cluster stopped")
        if workdir.exists():
            if inner_rc != 0 and args.keep_on_fail:
                _redacted_log(f"kept data dir for forensics: {workdir}")
            else:
                shutil.rmtree(workdir, ignore_errors=True)
                _redacted_log("owned dir removed")

    return inner_rc


if __name__ == "__main__":
    raise SystemExit(main())
