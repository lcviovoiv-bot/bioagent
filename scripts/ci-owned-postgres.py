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
* ``DATABASE_URL``, ``TEST_DATABASE_URL``, ``BIOGENIUS_GO_TEST_DATABASE_URL``
  and ``WB4R_TEST_DATABASE_URL`` are bound before any test module loads, so
  a test that falls back to ``postgres://...@127.0.0.1:5432/...`` (see
  ``control/internal/auth/signup_test.go`` / ``control/internal/config/config.go``)
  can never reach a shared instance.
* Connection URLs and credentials are never printed. The script logs only the
  host/port/db *name*, never the password or full ``postgres://`` string.
* Cleanup attempts stop even after a failed startup. It removes the directory
  only after ``pg_ctl`` confirms shutdown; if stop fails or is ambiguous, it
  preserves the directory and fails loudly rather than deleting live files.

Usage:
    python scripts/ci-owned-postgres.py --pg-bin <dir> -- <command...>

``--pg-bin`` must point at a directory containing ``initdb``, ``pg_ctl`` and
``createdb`` (with or without the Windows ``.exe`` suffix). When omitted, it
uses ``BIOGENIUS_CI_PG_BIN`` (or legacy ``BIOGENIUS_PG_BIN``) and then
``pg_config --bindir`` if PostgreSQL is on PATH.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# Bind every database URL consumed by this test suite plus the canonical listen
# address. No inherited database value may direct a test to a shared instance.
URL_ENV_NAMES = (
    "DATABASE_URL",
    "TEST_DATABASE_URL",
    "BIOGENIUS_GO_TEST_DATABASE_URL",
    "WB4R_TEST_DATABASE_URL",
)

# Superuser + database names for the owned cluster. These are throwaway, local,
# and never printed verbatim in a connection URL in logs.
_PG_USER = "ci_owned"
_PG_PASSWORD = "ci_owned_throwaway"
# The Go fixtures call testpgconfig.Parse(raw, "bioagent_funding_test_",
# "bioagent_wb4r_") and reject any database outside those prefixes, so the
# general-purpose database has to carry the funding-test prefix rather than a
# neutral name.
_PG_DB = "bioagent_funding_test_ci_owned"
# WB4R freeze-replay tests validate that their DB name has a `bioagent_wb4r_`
# prefix (loopback only); use a dedicated database on the same owned cluster.
_PG_WB4R_DB = "bioagent_wb4r_ci_owned"
# Tools the launcher needs from the PostgreSQL bin dir. Resolved with or
# without the Windows `.exe` suffix so the same code runs on the Windows
# runner and on the Linux build host.
_PG_TOOLS = ("initdb", "pg_ctl", "createdb", "pg_controldata")
_POSTGRES_URL_RE = re.compile(r"\bpostgres(?:ql)?://[^\s\"'<>]+", re.IGNORECASE)
_PASSWORD_VALUE_RE = re.compile(
    r"(\bpassword\s*=\s*)(?:\"[^\"]*\"|'[^']*'|[^\s;,&#]+)",
    re.IGNORECASE,
)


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


def _pg_tool(bindir: Path, name: str) -> Path:
    """Resolve a PostgreSQL binary, tolerating the Windows ``.exe`` suffix.

    The launcher runs on the Windows self-hosted runner *and* on the Linux
    build host (``biomni-a1``), where the same directory holds extension-less
    binaries. Returning ``bindir/name`` for a missing tool keeps the failure
    path identical, so callers still fail closed on the first exec.
    """
    for candidate in (bindir / f"{name}.exe", bindir / name):
        if candidate.is_file():
            return candidate
    return bindir / name


def _has_pg_tools(bindir: Path) -> bool:
    return all(_pg_tool(bindir, name).is_file() for name in _PG_TOOLS)


def _system_identifier(pgbin: Path, datadir: Path) -> str:
    """Read the owned cluster's ``system_identifier`` from pg_controldata.

    ``control/internal/testpgconfig.Verify`` compares the live server against
    ``BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER`` / ``BIOAGENT_TEST_PG_DATA_DIRECTORY``
    and refuses any other server, so the launcher has to publish the identity of
    the cluster it just created.
    """
    pg_controldata = _pg_tool(pgbin, "pg_controldata")
    proc = _run([str(pg_controldata), "-D", str(datadir)], check=False)
    if proc.returncode != 0:
        raise SystemExit(
            f"ci-owned-postgres: pg_controldata failed (rc={proc.returncode}); "
            "cannot publish the isolated cluster identity"
        )
    for line in proc.stdout.splitlines():
        if "system identifier" in line.lower():
            value = line.split(":", 1)[-1].strip()
            if value.isdigit():
                return value
    raise SystemExit(
        "ci-owned-postgres: pg_controldata did not report a system identifier"
    )


def _pg_bin_dir(args: argparse.Namespace) -> Path:
    candidates = []
    if args.pg_bin:
        candidates.append(Path(args.pg_bin))
    for name in ("BIOGENIUS_CI_PG_BIN", "BIOGENIUS_PG_BIN"):
        env = os.environ.get(name)
        if env:
            candidates.append(Path(env))
    for d in candidates:
        if _has_pg_tools(d):
            return d
    # Last resort: pg_config on PATH.
    try:
        out = subprocess.run(
            ["pg_config", "--bindir"], check=True, capture_output=True, text=True
        ).stdout.strip()
        if out and _has_pg_tools(Path(out)):
            return Path(out)
    except Exception:
        pass
    raise SystemExit(
        "ci-owned-postgres: cannot locate initdb/pg_ctl; "
        "pass --pg-bin <dir> or set BIOGENIUS_CI_PG_BIN (directory must contain "
        "initdb, pg_ctl and createdb, with or without the .exe suffix)"
    )


def _stop_and_remove_owned_cluster(
    pg_ctl: Path,
    datadir: Path,
    workdir: Path,
    *,
    stop_may_have_started: bool,
    remove_data: bool = True,
    run=None,
    remove_tree=shutil.rmtree,
) -> None:
    """Remove an owned cluster only after pg_ctl confirms it is stopped."""
    if run is None:
        run = _run
    if stop_may_have_started:
        stop = run(
            [str(pg_ctl), "-D", str(datadir), "-m", "fast", "stop"],
            check=False,
            no_capture=True,
        )
        if stop.returncode != 0:
            raise RuntimeError(
                f"ci-owned-postgres: pg_ctl stop failed (rc={stop.returncode}); "
                f"preserving owned cluster directory: {workdir}"
            )
        deadline = time.monotonic() + 15
        status = None
        while time.monotonic() < deadline:
            status = run([str(pg_ctl), "-D", str(datadir), "status"], check=False)
            if status.returncode == 3:
                break
            time.sleep(0.2)
        if status is None or status.returncode != 3:
            raise RuntimeError(
                "ci-owned-postgres: pg_ctl status did not confirm the server stopped "
                f"(rc={status.returncode}); preserving owned cluster directory: {workdir}"
            )
    if remove_data and workdir.exists():
        remove_tree(workdir)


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
        tail = _sanitize_diagnostic("\n".join(err[-15:]) if err else "(no stderr)")
        raise SystemExit(f"ci-owned-postgres: command failed ({cmd[0]}):\n{tail}")
    return proc


def _sanitize_diagnostic(message: str) -> str:
    """Remove PostgreSQL URLs and password values before diagnostic output."""
    message = _POSTGRES_URL_RE.sub("<redacted-postgres-url>", message)
    message = _PASSWORD_VALUE_RE.sub(r"\1<redacted>", message)
    return message.replace(_PG_PASSWORD, "<redacted>").replace("sslmode=", "<redacted>")


def _redacted_log(msg: str) -> None:
    """Log a line that is guaranteed to contain no password or full URL."""
    print(f"[ci-owned-postgres] {_sanitize_diagnostic(msg)}", flush=True)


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
    initdb = _pg_tool(pgbin, "initdb")
    pg_ctl = _pg_tool(pgbin, "pg_ctl")

    # Owned throwaway directory. Resolved to a real path so cleanup is stable.
    workdir = Path(tempfile.mkdtemp(prefix="ci-owned-pg-", dir=Path.cwd()))
    datadir = workdir / "data"
    port = _find_free_port()

    start_attempted = False
    inner_rc = 1
    try:
        # 1) initdb a fresh cluster (trust auth on loopback only; throwaway).
        _redacted_log(f"initdb fresh cluster under owned dir (port {port})")
        start_attempted = True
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
        #
        #    Debian/Ubuntu builds default `unix_socket_directories` to
        #    /var/run/postgresql, which the CI user cannot write, so the
        #    postmaster dies with "could not create lock file ... Permission
        #    denied". Keep the socket inside the owned throwaway directory.
        #    Windows creates no unix sockets at all, so it is left untouched.
        if os.name != "nt":
            with (datadir / "postgresql.conf").open("a", encoding="utf-8") as conf:
                conf.write(f"\nunix_socket_directories = '{workdir}'\n")
        server_options = f"-p {port} -h 127.0.0.1"
        if sys.platform.startswith("linux"):
            # Host IPC cleanup can unlink a live cluster's POSIX DSM object.
            # File-backed DSM stays under this disposable cluster's PGDATA.
            server_options += " -c dynamic_shared_memory_type=mmap"
        logfile = workdir / "postgres.log"
        _run(
            [
                str(pg_ctl),
                "-D",
                str(datadir),
                "-l",
                str(logfile),
                "-o",
                server_options,
                "start",
            ],
            check=True,
            no_capture=True,
        )
        _redacted_log(f"start issued (127.0.0.1:{port}); waiting for readiness")
        _wait_ready(port, datadir, logfile)
        _redacted_log(f"cluster ready (127.0.0.1:{port})")

        # 3) create the throwaway databases. The WB4R freeze-replay tests
        #    require their own database whose name starts with `bioagent_wb4r_`
        #    (see control/internal/billing/freeze_replay_test.go), so we create
        #    two databases on the SAME owned cluster — one for the general
        #    tests and one for the WB4R transaction-evidence tests.
        createdb = _pg_tool(pgbin, "createdb")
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
        for name in URL_ENV_NAMES:
            child_env[name] = wb4r_url if name == "WB4R_TEST_DATABASE_URL" else db_url
        child_env["LISTEN_ADDR"] = f"127.0.0.1:{port}"
        # control/internal/testfunding refuses to touch a database unless the
        # caller proves the cluster is disposable. This launcher owns exactly
        # such a cluster, so it declares the guard on the child's behalf —
        # without it every Go binding test aborts with
        # "explicit disposable PostgreSQL cluster required".
        child_env["BIOAGENT_ISOLATED_PG_CLUSTER"] = "1"
        # The Go fixtures also pin the exact server they may touch.
        child_env["BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER"] = _system_identifier(pgbin, datadir)
        child_env["BIOAGENT_TEST_PG_DATA_DIRECTORY"] = str(datadir.resolve())

        _redacted_log("database variables bound; running inner command")
        inner = subprocess.run(cmd, env=child_env, cwd=args.cwd, check=False)
        inner_rc = inner.returncode
        _redacted_log(f"inner command exited {inner_rc}")
    finally:
        # 5) Always stop the cluster and remove the data dir — even on failure.
        _stop_and_remove_owned_cluster(
            pg_ctl,
            datadir,
            workdir,
            stop_may_have_started=start_attempted,
            remove_data=not (inner_rc != 0 and args.keep_on_fail),
        )
        if inner_rc != 0 and args.keep_on_fail:
            _redacted_log(f"cluster stopped; kept data dir for forensics: {workdir}")
        else:
            _redacted_log("cluster stopped and owned dir removed")

    return inner_rc


if __name__ == "__main__":
    raise SystemExit(main())
