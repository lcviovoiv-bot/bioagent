"""Dispatch A1 chat R blocks to a Tianhe compute job via yhbatch.

R is a Tianhe compute runtime, not a GCP chat-sandbox runtime. The A1 chat
sandbox on GCP is bwrap-based and mounts only trusted OS trees, so it cannot
host the module R install (/vol8/appsoftware/R/R-4.2.2); see
docs/tianhe-r-runtime.md. This bridge stages one small, self-contained job
per language="r" execute block in a per-session scratch directory on the
Tianhe login node, submits it with yhbatch, polls with a bounded deadline
and returns captured stdout/stderr plus the scheduler job id.

State is PER JOB, never persistent: every R block runs in a fresh
Rscript --vanilla process on a compute node, so variables, loaded packages
and the working directory do not carry over between blocks. The per-session
scratch directory is only the parent of each job directory; a job directory is
removed after its result is collected unless A1_TIANHE_R_KEEP_SCRATCH=1.

Wiring is opt-in and fail-closed. A1_TIANHE_R=1 makes
a1_chat_server.build_sessions route language="r" here; the default chat
path (bwrap) is untouched. If Tianhe is unreachable or R is missing, the bridge
returns an unavailable observation and never falls back to a local R.

Trust boundary: the staged R code runs as the Tianhe service account on a
compute node (queue partition), not inside the bwrap/cgroup sandbox. It can
therefore read that account's home and scratch trees. Only the operator-chosen
account, queue and walltime bound it. Do not expose this path to untrusted
tenants until the Tianhe-side isolation story is decided.

Only the Python standard library is used; the SSH transport is injectable so
the whole module is testable without a cluster.
"""
from __future__ import annotations

import io
import json
import os
import posixpath
import re
import shlex
import subprocess
import tarfile
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Protocol

_MAX_CODE_BYTES = 512_000
_MAX_TIMEOUT_SECONDS = 3_600
_MAX_OUTPUT_CHARS = 100_000

_SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")
_ABS_PATH = re.compile(r"/[A-Za-z0-9._+/-]{0,511}\Z")
_SSH_TARGET = re.compile(r"(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9.-]{1,253}\Z")
_QUEUE = re.compile(r"[A-Za-z0-9._-]{1,64}\Z")
_WALLTIME = re.compile(r"\d{1,2}:\d{2}:\d{2}\Z")
_JOB_ID = re.compile(r"\d{1,12}\Z")
_JOB_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z")

# Only these files are ever read back from the remote job directory. The batch
# script writes all of them; generated R code cannot select another path.
_OUTPUT_FILES = frozenset({"stdout.log", "stderr.log", "exit-code", "setup.log"})

_SUBMIT_JOB_ID = re.compile(r"(?:Submitted\s+batch\s+job\s+|job\s*id\s*[:=]?\s*)(\d+)", re.IGNORECASE)


class TianheRError(Exception):
    """Stable refusal code; the message never contains generated code."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail


@dataclass(frozen=True)
class RJobResult:
    """One R execution outcome in the worker observation shape."""

    status: str  # completed | timeout | unavailable | failed
    text: str = ""
    exit_code: int | None = None
    job_id: str | None = None
    stderr: str = ""

    def observation(self) -> dict[str, Any]:
        return {"status": self.status, "text": self.text, "exitCode": self.exit_code,
                "jobId": self.job_id, "stderr": self.stderr}


@dataclass(frozen=True)
class TianheRConfig:
    """Operator configuration; every field is overridable from the environment."""

    ssh_target: str = "hnyy_lc@25.8.100.23"
    ssh_binary: str = "ssh"
    ssh_identity: str | None = None
    ssh_connect_timeout_seconds: int = 20
    command_timeout_seconds: int = 60
    remote_scratch_root: str = "/vol8/home/hnyy_lc/zhisheng-chat-r"
    rscript: str = "/vol8/appsoftware/R/R-4.2.2/bin/Rscript"
    env_sh: str = "/vol8/home/hnyy_lc/biogenius-agent/pipelines/tianhe/env.sh"
    queue: str = "ft_test"
    walltime: str = "00:10:00"
    timeout_seconds: int = 300
    poll_interval_seconds: float = 2.0
    max_output_chars: int = _MAX_OUTPUT_CHARS
    keep_scratch: bool = False

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "TianheRConfig":
        env = os.environ if environ is None else environ

        def text(name: str, default: str) -> str:
            value = env.get(name, "").strip()
            return value or default

        def positive_int(name: str, default: int, maximum: int) -> int:
            raw = env.get(name, "").strip()
            if not raw:
                return default
            try:
                value = int(raw)
            except ValueError:
                raise TianheRError("tianhe_r_config_invalid") from None
            if value < 1 or value > maximum:
                raise TianheRError("tianhe_r_config_invalid")
            return value

        config = cls(
            ssh_target=text("A1_TIANHE_R_SSH_TARGET", cls.ssh_target),
            ssh_binary=text("A1_TIANHE_R_SSH_BINARY", cls.ssh_binary),
            ssh_identity=text("A1_TIANHE_R_SSH_IDENTITY", "") or None,
            ssh_connect_timeout_seconds=positive_int("A1_TIANHE_R_SSH_CONNECT_TIMEOUT", 20, 300),
            command_timeout_seconds=positive_int("A1_TIANHE_R_COMMAND_TIMEOUT", 60, 900),
            remote_scratch_root=text("A1_TIANHE_R_SCRATCH_ROOT", cls.remote_scratch_root),
            rscript=text("A1_TIANHE_R_RSCRIPT", cls.rscript),
            env_sh=text("A1_TIANHE_R_ENV_SH", cls.env_sh),
            queue=text("A1_TIANHE_R_QUEUE", cls.queue),
            walltime=text("A1_TIANHE_R_WALLTIME", cls.walltime),
            timeout_seconds=positive_int("A1_TIANHE_R_TIMEOUT_SECONDS", 300, _MAX_TIMEOUT_SECONDS),
            poll_interval_seconds=_poll_seconds(env),
            max_output_chars=positive_int("A1_TIANHE_R_MAX_OUTPUT_CHARS", _MAX_OUTPUT_CHARS, 1_000_000),
            keep_scratch=env.get("A1_TIANHE_R_KEEP_SCRATCH", "0").strip() == "1",
        )
        _validate_config(config)
        return config


def _poll_seconds(env: Mapping[str, str]) -> float:
    raw = env.get("A1_TIANHE_R_POLL_SECONDS", "").strip()
    if not raw:
        return 2.0
    try:
        value = float(raw)
    except ValueError:
        raise TianheRError("tianhe_r_config_invalid") from None
    if not 0.05 <= value <= 60:
        raise TianheRError("tianhe_r_config_invalid")
    return value


def _valid_abs_path(value: str) -> bool:
    return (isinstance(value, str) and _ABS_PATH.fullmatch(value) is not None
            and ".." not in value.split("/"))


def _validate_config(config: TianheRConfig) -> None:
    if (_SSH_TARGET.fullmatch(config.ssh_target) is None
            or not config.ssh_binary.strip()
            or (config.ssh_identity is not None and not config.ssh_identity.strip())
            or not _valid_abs_path(config.remote_scratch_root)
            or not _valid_abs_path(config.rscript)
            or not _valid_abs_path(config.env_sh)
            or _QUEUE.fullmatch(config.queue) is None
            or _WALLTIME.fullmatch(config.walltime) is None
            or not 1 <= config.timeout_seconds <= _MAX_TIMEOUT_SECONDS
            or not 0.05 <= config.poll_interval_seconds <= 60
            or not 1 <= config.max_output_chars <= 1_000_000):
        raise TianheRError("tianhe_r_config_invalid")


class Submitter(Protocol):
    """Seam between the bridge and the cluster (fake in tests, SSH in service)."""

    def probe_r(self, rscript: str) -> bool: ...

    def submit(self, remote_dir: str, files: Mapping[str, bytes], *, job_name: str) -> str: ...

    def poll(self, job_id: str, remote_dir: str) -> str: ...

    def read(self, remote_dir: str, name: str, limit: int) -> str | None: ...

    def cancel(self, job_id: str) -> None: ...

    def cleanup(self, remote_dir: str) -> None: ...


def _quote(path: str) -> str:
    return shlex.quote(path)


def _tar(files: Mapping[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w", format=tarfile.GNU_FORMAT) as archive:
        for name in sorted(files):
            data = files[name]
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            info.mode = 0o600
            info.mtime = 0
            info.uid = 0
            info.gid = 0
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def parse_job_id(stdout: str, stderr: str = "") -> str | None:
    """Extract a scheduler job id from yhbatch/sbatch output."""
    for text in (stdout, stderr):
        match = _SUBMIT_JOB_ID.search(text)
        if match:
            return match.group(1)
    for line in reversed([line.strip() for line in (stdout + "\n" + stderr).splitlines() if line.strip()]):
        if line.isdigit():
            return line
    return None


class SshSubmitter:
    """Stage and submit jobs on the Tianhe login node through the ssh client.

    runner is injectable for tests: (command, stdin) -> (returncode,
    stdout_bytes, stderr_bytes). The default runner shells out to OpenSSH with
    batch-mode options so a missing key is a refusal, not a password prompt.
    """

    def __init__(self, config: TianheRConfig,
                 runner: Callable[[str, bytes | None], tuple[int, bytes, bytes]] | None = None):
        self.config = config
        self._run = runner or self._run_ssh

    def _ssh_arguments(self) -> list[str]:
        args = [self.config.ssh_binary, "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=" + str(self.config.ssh_connect_timeout_seconds),
                "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3"]
        if self.config.ssh_identity:
            args += ["-i", self.config.ssh_identity, "-o", "IdentitiesOnly=yes"]
        return args + [self.config.ssh_target]

    def _run_ssh(self, command: str, stdin: bytes | None) -> tuple[int, bytes, bytes]:
        try:
            process = subprocess.run(
                self._ssh_arguments() + [command], input=stdin,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
                timeout=self.config.command_timeout_seconds,
            )
        except (OSError, subprocess.TimeoutExpired):
            raise TianheRError("tianhe_r_unreachable") from None
        return process.returncode, process.stdout, process.stderr

    def _call(self, command: str, stdin: bytes | None = None) -> tuple[int, bytes, bytes]:
        try:
            return self._run(command, stdin)
        except TianheRError:
            raise
        except OSError:
            raise TianheRError("tianhe_r_unreachable") from None

    def probe_r(self, rscript: str) -> bool:
        code, out, _ = self._call("test -x " + _quote(rscript) + " && printf R_OK")
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        return code == 0 and b"R_OK" in out

    def submit(self, remote_dir: str, files: Mapping[str, bytes], *, job_name: str) -> str:
        _require_scratch_path(self.config, remote_dir)
        if _JOB_NAME.fullmatch(job_name) is None:
            raise TianheRError("tianhe_r_request_invalid")
        command = ("set -eu; rm -rf {dir}; mkdir -p {dir}; tar -xf - -C {dir}; "
                   "cd {dir}; yhbatch run.sh").format(dir=_quote(remote_dir))
        code, out, err = self._call(command, _tar(files))
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        text_out = out.decode("utf-8", "replace")
        text_err = err.decode("utf-8", "replace")
        if code != 0:
            raise TianheRError("tianhe_r_submit_failed", _first_line(text_err or text_out))
        job_id = parse_job_id(text_out, text_err)
        if job_id is None:
            raise TianheRError("tianhe_r_submit_failed", _first_line(text_err or text_out))
        return job_id

    def poll(self, job_id: str, remote_dir: str) -> str:
        if _JOB_ID.fullmatch(job_id) is None:
            raise TianheRError("tianhe_r_request_invalid")
        command = (
            "if [ -f {dir}/exit-code ]; then printf DONE; else "
            "state=$(yhqueue -h -j {job} -o %T 2>/dev/null); "
            "if [ -z \"$state\" ]; then printf GONE; else printf RUNNING; fi; fi"
        ).format(dir=_quote(remote_dir), job=job_id)
        code, out, _ = self._call(command)
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        value = out.decode("utf-8", "replace").strip()
        if value.startswith("DONE"):
            return "done"
        if value.startswith("GONE"):
            return "gone"
        return "running"

    def read(self, remote_dir: str, name: str, limit: int) -> str | None:
        if name not in _OUTPUT_FILES or not 1 <= limit <= 1_000_000:
            raise TianheRError("tianhe_r_request_invalid")
        path = posixpath.join(remote_dir, name)
        command = ("if [ -f {path} ]; then head -c {count} {path}; else exit 3; fi"
                   .format(path=_quote(path), count=limit + 1))
        code, out, _ = self._call(command)
        if code == 3:
            return None
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        if code != 0:
            raise TianheRError("tianhe_r_read_failed")
        return out.decode("utf-8", "replace")

    def cancel(self, job_id: str) -> None:
        if _JOB_ID.fullmatch(job_id) is None:
            return
        try:
            self._call("yhcancel " + job_id)
        except TianheRError:
            pass

    def cleanup(self, remote_dir: str) -> None:
        if not _is_scratch_path(self.config, remote_dir):
            return
        try:
            self._call("rm -rf " + _quote(remote_dir))
        except TianheRError:
            pass


def _first_line(value: str) -> str:
    for line in value.splitlines():
        line = line.strip()
        if line:
            return line[:200]
    return ""


def _is_scratch_path(config: TianheRConfig, path: str) -> bool:
    root = config.remote_scratch_root.rstrip("/")
    return path == root or path.startswith(root + "/")


def _require_scratch_path(config: TianheRConfig, path: str) -> None:
    if not _valid_abs_path(path) or not _is_scratch_path(config, path):
        raise TianheRError("tianhe_r_request_invalid")


def _clip(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + "\n[... truncated ...]"


class TianheRBridge:
    """Submit one R block as one small yhbatch job and collect its result."""

    def __init__(self, config: TianheRConfig, submitter: Submitter | None = None, *,
                 clock: Callable[[], float] | None = None,
                 sleep: Callable[[float], None] | None = None):
        self.config = config
        _validate_config(config)
        self.submitter: Submitter = submitter if submitter is not None else SshSubmitter(config)
        self._clock = clock or time.monotonic
        self._sleep = sleep or time.sleep

    def execute(self, session_id: str, code: str, timeout_seconds: int | None = None) -> dict[str, Any]:
        session_id, code, timeout = self._validate(session_id, code, timeout_seconds)
        job_name = "a1r-" + uuid.uuid4().hex[:12]
        remote_dir = posixpath.join(self.config.remote_scratch_root, session_id, uuid.uuid4().hex)

        try:
            available = self.submitter.probe_r(self.config.rscript)
        except TianheRError as error:
            return RJobResult("unavailable", text=error.code).observation()
        if not available:
            return RJobResult(
                "unavailable",
                text="Rscript not found at " + self.config.rscript,
            ).observation()

        files = {"job.R": code.encode("utf-8"),
                 "run.sh": self._batch_script(remote_dir, job_name).encode("utf-8")}
        try:
            job_id = self.submitter.submit(remote_dir, files, job_name=job_name)
        except TianheRError as error:
            self._cleanup(remote_dir)
            return RJobResult("unavailable", text=error.code).observation()

        deadline = self._clock() + min(timeout, self.config.timeout_seconds)
        gone_streak = 0
        first_gone: float | None = None
        while True:
            try:
                state = self.submitter.poll(job_id, remote_dir)
            except TianheRError:
                # A transient ssh outage is bounded by the same deadline: the
                # outcome becomes timeout, never a fabricated success.
                state = "running"
            if state == "done":
                break
            if state == "gone":
                # A just-submitted job can be missing from yhqueue for a few
                # seconds before the scheduler registers it. Only a repeated
                # absence with a grace period is treated as a terminal failure.
                if first_gone is None:
                    first_gone = self._clock()
                gone_streak += 1
                if gone_streak >= 3 and self._clock() - first_gone >= 5.0:
                    result = self._collect(remote_dir, job_id)
                    self._cleanup(remote_dir)
                    if result.exit_code is not None:
                        return result.observation()
                    return RJobResult("failed", text=result.text, exit_code=None,
                                      job_id=job_id, stderr=result.stderr).observation()
            else:
                gone_streak = 0
                first_gone = None
            if self._clock() >= deadline:
                self.submitter.cancel(job_id)
                result = self._collect(remote_dir, job_id)
                self._cleanup(remote_dir)
                return RJobResult("timeout", text=result.text, exit_code=None,
                                  job_id=job_id, stderr=result.stderr).observation()
            self._sleep(self.config.poll_interval_seconds)
        result = self._collect(remote_dir, job_id)
        self._cleanup(remote_dir)
        return result.observation()

    # -- internals --------------------------------------------------------

    def _validate(self, session_id: Any, code: Any, timeout_seconds: Any) -> tuple[str, str, int]:
        if not isinstance(session_id, str) or _SESSION_ID.fullmatch(session_id) is None:
            raise TianheRError("tianhe_r_request_invalid")
        if not isinstance(code, str) or not code.strip():
            raise TianheRError("tianhe_r_request_invalid")
        try:
            encoded = code.encode("utf-8")
        except UnicodeEncodeError:
            raise TianheRError("tianhe_r_request_invalid") from None
        if len(encoded) > _MAX_CODE_BYTES:
            raise TianheRError("tianhe_r_request_invalid")
        if timeout_seconds is None:
            return session_id, code, self.config.timeout_seconds
        if (isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int)
                or not 1 <= timeout_seconds <= _MAX_TIMEOUT_SECONDS):
            raise TianheRError("tianhe_r_request_invalid")
        return session_id, code, timeout_seconds

    def _batch_script(self, remote_dir: str, job_name: str) -> str:
        q = shlex.quote
        return "\n".join([
            "#!/bin/bash",
            "#SBATCH -J " + job_name,
            "#SBATCH -p " + self.config.queue,
            "#SBATCH -N 1",
            "#SBATCH -n 1",
            "#SBATCH -t " + self.config.walltime,
            "#SBATCH -o " + remote_dir + "/stdout.log",
            "#SBATCH -e " + remote_dir + "/stderr.log",
            "#SBATCH -D " + remote_dir,
            # tianhe_activate_envs loads conda activation hooks that reference
            # optional variables; set -u would abort the job before Rscript.
            "set +u",
            "trap 'rc=$?; printf \"%s\\n\" \"$rc\" > exit-code' EXIT",
            "cd " + q(remote_dir) + " || exit 97",
            "if [ -r " + q(self.config.env_sh) + " ]; then",
            "  . " + q(self.config.env_sh),
            "  tianhe_activate_envs > setup.log 2>&1 || true",
            "fi",
            q(self.config.rscript) + " --vanilla job.R",
            "rc=$?",
            "printf '%s\\n' \"$rc\" > exit-code",
            "exit \"$rc\"",
            "",
        ])

    def _collect(self, remote_dir: str, job_id: str) -> RJobResult:
        try:
            exit_text = self.submitter.read(remote_dir, "exit-code", 32)
            stdout = self.submitter.read(remote_dir, "stdout.log", self.config.max_output_chars) or ""
            stderr = self.submitter.read(remote_dir, "stderr.log", self.config.max_output_chars) or ""
        except TianheRError as error:
            return RJobResult("unavailable", text=error.code, job_id=job_id)
        exit_code: int | None = None
        if exit_text is not None:
            value = exit_text.strip()
            if value.isdigit() and 0 <= int(value) <= 255:
                exit_code = int(value)
        return RJobResult(
            "completed",
            text=_clip(stdout, self.config.max_output_chars),
            exit_code=exit_code,
            job_id=job_id,
            stderr=_clip(stderr, self.config.max_output_chars),
        )

    def _cleanup(self, remote_dir: str) -> None:
        if self.config.keep_scratch:
            return
        try:
            self.submitter.cleanup(remote_dir)
        except TianheRError:
            pass


class TianheRChatExecutor:
    """Adapter from bridge observations to the ChatSessions execute contract.

    ChatSessions requires status == "completed"; every other bridge outcome
    becomes a stable refusal code that the HTTP bridge reports as 503. A
    non-zero R exit is completed with exitCode != 0, matching
    A1SandboxSession so the model can see stderr instead of losing the turn.
    """

    _CODES = {"timeout": "tianhe_r_timeout",
              "unavailable": "tianhe_r_unavailable",
              "failed": "tianhe_r_job_failed"}

    def __init__(self, bridge: TianheRBridge):
        self.bridge = bridge

    def execute(self, session_id: str, code: str, timeout_seconds: int = 600) -> dict[str, Any]:
        result = self.bridge.execute(session_id, code, timeout_seconds)
        status = result["status"]
        if status == "completed":
            return {"status": "completed", "text": result["text"],
                    "exitCode": result["exitCode"], "jobId": result["jobId"],
                    "stderr": result["stderr"]}
        raise TianheRError(self._CODES.get(status, "tianhe_r_failed"))


def executor_from_env(environ: Mapping[str, str] | None = None) -> TianheRChatExecutor | None:
    """Return the opt-in chat R executor, or None when A1_TIANHE_R is not 1."""
    env = os.environ if environ is None else environ
    if env.get("A1_TIANHE_R", "").strip() != "1":
        return None
    return TianheRChatExecutor(TianheRBridge(TianheRConfig.from_env(env)))


def _main(argv: list[str] | None = None) -> int:
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Run one R block on Tianhe through yhbatch.")
    parser.add_argument("--session", default="smoke")
    parser.add_argument("--timeout", type=int, default=None)
    parser.add_argument("--code", default=None, help="R code; stdin is used when omitted")
    parser.add_argument("--keep-scratch", action="store_true")
    arguments = parser.parse_args(argv)
    env = dict(os.environ)
    env["A1_TIANHE_R"] = "1"
    if arguments.keep_scratch:
        env["A1_TIANHE_R_KEEP_SCRATCH"] = "1"
    executor = executor_from_env(env)
    assert executor is not None
    code = arguments.code if arguments.code is not None else sys.stdin.read()
    result = executor.bridge.execute(arguments.session, code, arguments.timeout)
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    return 0 if result["status"] == "completed" else 1


if __name__ == "__main__":
    raise SystemExit(_main())
