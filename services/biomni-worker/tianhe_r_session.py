"""Persistent, per-session R process on a Tianhe compute node.

The per-job bridge (tianhe_r_bridge.py) runs every R block in a fresh
Rscript --vanilla process, so variables and packages never carry over. This
module keeps one R process alive for a chat session inside one long-lived
yhbatch allocation and serves blocks through a small request/response
protocol.

Transport shape
---------------
The worker host and the compute node only share a filesystem (Lustre on
Tianhe); a cross-node FIFO or a TCP socket to the compute node is not usable
in this environment (see docs/tianhe-r-persistent-r.md for the probe: a FIFO
opened on the login node never connected to the reader on cn6161 and the
writer wedged until it was killed). The protocol is therefore a filesystem
mailbox:

  requests/<id>.R      R code written by the bridge
  requests/<id>.meta   first line = per-request timeout in seconds
  requests/<id>.ok     presence marker written last (the request is complete)

  responses/<id>.body  A1R1 length-prefixed response, written atomically
  ready                written once when the supervisor is serving
  heartbeat            "<epoch> <idle|busy>", rewritten every poll
  state                reason + epoch, written on exit
  session.json         bridge-owned registry (job id, node, limits)

The supervisor (tianhe_r_session_supervisor.R) polls requests/ and evaluates
each block in one persistent environment, so R state survives across blocks.
It exits on a shutdown marker, an idle timeout, or a maximum lifetime kept
below the scheduler walltime, and always writes state so the bridge can tell
expiry from a crash.

Lifecycle
---------
  start()    stage run.sh + supervisor.R, yhbatch, wait for ready, write registry
  execute()  write request, poll for response, return status/text/exitCode/jobId
  close()    write shutdown, wait for the job to end, remove the session dir
  cancel()   yhcancel + remove the session dir
  attach()   re-open a session after the worker process restarted

Every request has two timeouts: the in-R elapsed limit (cooperative; R raises
and the session continues) and a hard bridge deadline. If the hard deadline
expires the R process is considered stuck, the job is cancelled and the
session is closed: a process that ignored one request is never trusted with
the next one.

State is persistent *within* one session and lost when the session ends
(idle/lifetime/cancel/crash). Chat code that needs to survive a session end
must be replayed or persist its own data.

The SSH transport is injectable, so the lifecycle and protocol are tested with
an in-memory fake job; the real R supervisor is exercised by the documented
Tianhe smoke.
"""
from __future__ import annotations

import base64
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
from pathlib import Path
from typing import Any, Callable, Mapping, Protocol

try:  # The worker runs these modules from one directory; support both layouts.
    from .tianhe_r_bridge import TianheRError, parse_job_id
except ImportError:
    from tianhe_r_bridge import TianheRError, parse_job_id

_SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")
_REQUEST_ID = re.compile(r"[0-9a-f]{32}\Z")
_ABS_PATH = re.compile(r"/[A-Za-z0-9._+/-]{0,511}\Z")
_SSH_TARGET = re.compile(r"(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9.-]{1,253}\Z")
_QUEUE = re.compile(r"[A-Za-z0-9._-]{1,64}\Z")
_WALLTIME = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})\Z")
_JOB_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z")
_JOB_ID = re.compile(r"\d{1,12}\Z")

_WRITE_NAME = re.compile(
    r"(?:ready|heartbeat|state|shutdown|session\.json|"
    r"requests/[A-Za-z0-9_-]{1,64}\.(?:R|meta|ok))\Z")
_READ_NAME = re.compile(
    r"(?:ready|heartbeat|state|session\.json|job\.out|job\.err|setup\.log|exit-code|"
    r"responses/[0-9a-f]{32}\.body)\Z")

_MAX_CODE_BYTES = 512_000
_MAX_REQUEST_TIMEOUT = 3_600


@dataclass(frozen=True)
class PersistentSessionConfig:
    """Operator configuration; every field is environment-overridable."""

    ssh_target: str = "hnyy_lc@25.8.100.23"
    ssh_binary: str = "ssh"
    ssh_identity: str | None = None
    ssh_connect_timeout_seconds: int = 20
    command_timeout_seconds: int = 60
    remote_root: str = "/vol8/home/hnyy_lc/zhisheng-chat-r/sessions"
    rscript: str = "/vol8/appsoftware/R/R-4.2.2/bin/Rscript"
    env_sh: str = "/vol8/home/hnyy_lc/biogenius-agent/pipelines/tianhe/env.sh"
    queue: str = "ft_test"
    walltime: str = "01:00:00"
    idle_timeout_seconds: int = 600
    max_lifetime_seconds: int = 3_300
    startup_timeout_seconds: int = 300
    request_timeout_seconds: int = 120
    response_grace_seconds: int = 30
    shutdown_timeout_seconds: int = 30
    poll_interval_seconds: float = 1.0
    max_output_chars: int = 100_000
    keep_scratch: bool = False

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> "PersistentSessionConfig":
        env = os.environ if environ is None else environ

        def text(name: str, default: str) -> str:
            value = env.get(name, "").strip()
            return value or default

        def positive(name: str, default: int, maximum: int) -> int:
            raw = env.get(name, "").strip()
            if not raw:
                return default
            try:
                value = int(raw)
            except ValueError:
                raise TianheRError("tianhe_r_session_config_invalid") from None
            if not 1 <= value <= maximum:
                raise TianheRError("tianhe_r_session_config_invalid")
            return value

        config = cls(
            ssh_target=text("A1_TIANHE_R_SSH_TARGET", cls.ssh_target),
            ssh_binary=text("A1_TIANHE_R_SSH_BINARY", cls.ssh_binary),
            ssh_identity=text("A1_TIANHE_R_SSH_IDENTITY", "") or None,
            ssh_connect_timeout_seconds=positive("A1_TIANHE_R_SSH_CONNECT_TIMEOUT", 20, 300),
            command_timeout_seconds=positive("A1_TIANHE_R_COMMAND_TIMEOUT", 60, 900),
            remote_root=text("A1_TIANHE_R_SESSION_ROOT", cls.remote_root),
            rscript=text("A1_TIANHE_R_RSCRIPT", cls.rscript),
            env_sh=text("A1_TIANHE_R_ENV_SH", cls.env_sh),
            queue=text("A1_TIANHE_R_QUEUE", cls.queue),
            walltime=text("A1_TIANHE_R_SESSION_WALLTIME", cls.walltime),
            idle_timeout_seconds=positive("A1_TIANHE_R_SESSION_IDLE_TIMEOUT", 600, 86_400),
            max_lifetime_seconds=positive("A1_TIANHE_R_SESSION_MAX_LIFETIME", 3_300, 86_400),
            startup_timeout_seconds=positive("A1_TIANHE_R_SESSION_STARTUP_TIMEOUT", 300, 3_600),
            request_timeout_seconds=positive("A1_TIANHE_R_SESSION_REQUEST_TIMEOUT", 120, _MAX_REQUEST_TIMEOUT),
            response_grace_seconds=positive("A1_TIANHE_R_SESSION_RESPONSE_GRACE", 30, 600),
            shutdown_timeout_seconds=positive("A1_TIANHE_R_SESSION_SHUTDOWN_TIMEOUT", 30, 600),
            poll_interval_seconds=_poll_seconds(env),
            max_output_chars=positive("A1_TIANHE_R_SESSION_MAX_OUTPUT", 100_000, 1_000_000),
            keep_scratch=env.get("A1_TIANHE_R_SESSION_KEEP_SCRATCH", "0").strip() == "1",
        )
        _validate_config(config)
        return config


def _poll_seconds(env: Mapping[str, str]) -> float:
    raw = env.get("A1_TIANHE_R_SESSION_POLL_SECONDS", "").strip()
    if not raw:
        return 1.0
    try:
        value = float(raw)
    except ValueError:
        raise TianheRError("tianhe_r_session_config_invalid") from None
    if not 0.2 <= value <= 30:
        raise TianheRError("tianhe_r_session_config_invalid")
    return value


def _walltime_seconds(value: str) -> int | None:
    match = _WALLTIME.fullmatch(value or "")
    if match is None:
        return None
    hours, minutes, seconds = (int(part) for part in match.groups())
    if minutes > 59 or seconds > 59:
        return None
    return hours * 3_600 + minutes * 60 + seconds


def _valid_abs_path(value: str) -> bool:
    return (isinstance(value, str) and _ABS_PATH.fullmatch(value) is not None
            and ".." not in value.split("/"))


def _validate_config(config: PersistentSessionConfig) -> None:
    walltime = _walltime_seconds(config.walltime)
    if (_SSH_TARGET.fullmatch(config.ssh_target) is None
            or not config.ssh_binary.strip()
            or (config.ssh_identity is not None and not config.ssh_identity.strip())
            or not _valid_abs_path(config.remote_root)
            or not _valid_abs_path(config.rscript)
            or not _valid_abs_path(config.env_sh)
            or _QUEUE.fullmatch(config.queue) is None
            or walltime is None
            or walltime < 300
            or config.max_lifetime_seconds > walltime - 60
            or config.idle_timeout_seconds > config.max_lifetime_seconds
            or not 1 <= config.request_timeout_seconds <= _MAX_REQUEST_TIMEOUT
            or not 0.2 <= config.poll_interval_seconds <= 30
            or not 1 <= config.max_output_chars <= 1_000_000):
        raise TianheRError("tianhe_r_session_config_invalid")


class SessionTransport(Protocol):
    """Seam between the session and the cluster (fake in tests, SSH in service)."""

    def stage_and_submit(self, session_dir: str, files: Mapping[str, bytes], *, job_name: str) -> str: ...

    def write_text(self, session_dir: str, name: str, text: str) -> None: ...

    def read_text(self, session_dir: str, name: str, limit: int) -> str | None: ...

    def poll_request(self, session_dir: str, request_id: str, limit: int) -> tuple[str, str | None]: ...

    def job_state(self, job_id: str) -> str: ...

    def cancel(self, job_id: str) -> None: ...

    def cleanup(self, session_dir: str) -> None: ...


def _tar_bytes(files: Mapping[str, bytes]) -> bytes:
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


def _quote(value: str) -> str:
    return shlex.quote(value)


def _is_under(root: str, path: str) -> bool:
    root = root.rstrip("/")
    return path == root or path.startswith(root + "/")


class SshSessionTransport:
    """Filesystem-mailbox transport over the OpenSSH client.

    runner is injectable for tests: (command, stdin) -> (returncode, stdout,
    stderr). SSH is always batch mode: a missing key is a refusal, not a prompt.
    """

    def __init__(self, config: PersistentSessionConfig,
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

    def stage_and_submit(self, session_dir: str, files: Mapping[str, bytes], *, job_name: str) -> str:
        if not _valid_abs_path(session_dir) or _JOB_NAME.fullmatch(job_name) is None:
            raise TianheRError("tianhe_r_request_invalid")
        command = ("set -eu; umask 077; rm -rf {dir}; mkdir -p {dir}; "
                   "tar -xf - -C {dir}; cd {dir}; yhbatch run.sh").format(dir=_quote(session_dir))
        code, out, err = self._call(command, _tar_bytes(files))
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        text_out = out.decode("utf-8", "replace")
        text_err = err.decode("utf-8", "replace")
        if code != 0:
            raise TianheRError("tianhe_r_session_submit_failed", _first_line(text_err or text_out))
        job_id = parse_job_id(text_out, text_err)
        if job_id is None:
            raise TianheRError("tianhe_r_session_submit_failed", _first_line(text_err or text_out))
        return job_id

    def write_text(self, session_dir: str, name: str, text: str) -> None:
        if _WRITE_NAME.fullmatch(name) is None:
            raise TianheRError("tianhe_r_request_invalid")
        path = posixpath.join(session_dir, name)
        if not _valid_abs_path(path) or not _is_under(session_dir, path):
            raise TianheRError("tianhe_r_request_invalid")
        parent = posixpath.dirname(path)
        command = ("set -eu; umask 077; mkdir -p {parent}; "
                   "base64 -d > {tmp} && mv {tmp} {path}").format(
            parent=_quote(parent), tmp=_quote(path + ".tmp"), path=_quote(path))
        code, _, err = self._call(command, base64.b64encode(text.encode("utf-8")))
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        if code != 0:
            raise TianheRError("tianhe_r_session_write_failed", _first_line(err.decode("utf-8", "replace")))

    def read_text(self, session_dir: str, name: str, limit: int) -> str | None:
        if _READ_NAME.fullmatch(name) is None or not 1 <= limit <= 2_000_000:
            raise TianheRError("tianhe_r_request_invalid")
        path = posixpath.join(session_dir, name)
        command = ("if [ -f {path} ]; then head -c {count} {path}; else exit 3; fi"
                   .format(path=_quote(path), count=limit))
        code, out, _ = self._call(command)
        if code == 3:
            return None
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        if code != 0:
            raise TianheRError("tianhe_r_session_read_failed")
        return out.decode("utf-8", "replace")

    def poll_request(self, session_dir: str, request_id: str, limit: int) -> tuple[str, str | None]:
        if _REQUEST_ID.fullmatch(request_id) is None:
            raise TianheRError("tianhe_r_request_invalid")
        body = _quote(posixpath.join(session_dir, "responses", request_id + ".body"))
        state = _quote(posixpath.join(session_dir, "state"))
        command = ("if [ -f {body} ]; then printf 'RES\\n'; head -c {count} {body}; "
                   "elif [ -f {state} ]; then printf 'STATE\\n'; head -c 300 {state}; "
                   "else printf 'WAIT\\n'; fi").format(body=body, count=limit, state=state)
        code, out, _ = self._call(command)
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        if code != 0:
            raise TianheRError("tianhe_r_session_read_failed")
        text = out.decode("utf-8", "replace")
        if text.startswith("RES\n"):
            return "ready", text[4:]
        if text.startswith("STATE\n"):
            return "exited", text[6:]
        return "waiting", None

    def job_state(self, job_id: str) -> str:
        if _JOB_ID.fullmatch(job_id) is None:
            raise TianheRError("tianhe_r_request_invalid")
        code, out, _ = self._call("yhqueue -h -j " + job_id + " -o %T")
        if code == 255:
            raise TianheRError("tianhe_r_unreachable")
        if code != 0:
            return "unknown"
        return "running" if out.decode("utf-8", "replace").strip() else "gone"

    def cancel(self, job_id: str) -> None:
        if _JOB_ID.fullmatch(job_id) is None:
            return
        try:
            self._call("yhcancel " + job_id)
        except TianheRError:
            pass

    def cleanup(self, session_dir: str) -> None:
        if not _valid_abs_path(session_dir) or not _is_under(self.config.remote_root, session_dir):
            return
        try:
            self._call("rm -rf " + _quote(session_dir))
        except TianheRError:
            pass


def _first_line(value: str) -> str:
    for line in value.splitlines():
        line = line.strip()
        if line:
            return line[:200]
    return ""


def _parse_ready(text: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for token in text.split():
        if "=" in token:
            key, value = token.split("=", 1)
            fields[key] = value
    return fields


def _parse_response(text: str) -> dict[str, Any]:
    """Parse the A1R1 length-prefixed response written by the R supervisor."""
    index = text.find("\n\n")
    if not text.startswith("A1R1\n") or index < 0:
        raise TianheRError("tianhe_r_session_protocol_invalid")
    header: dict[str, str] = {}
    for line in text[5:index].splitlines():
        if "=" not in line:
            raise TianheRError("tianhe_r_session_protocol_invalid")
        key, value = line.split("=", 1)
        header[key] = value
    try:
        text_bytes = int(header["text"])
        stderr_bytes = int(header["stderr"])
        exit_code = int(header["exit"])
        ok = header["ok"] == "1"
        timed_out = header.get("timedout", "0") == "1"
    except (KeyError, ValueError):
        raise TianheRError("tianhe_r_session_protocol_invalid") from None
    body = text[index + 2:]
    if text_bytes < 0 or stderr_bytes < 0 or len(body) < text_bytes + stderr_bytes:
        raise TianheRError("tianhe_r_session_protocol_invalid")
    output = body[:text_bytes]
    error = body[text_bytes:text_bytes + stderr_bytes]
    return {"ok": ok, "exitCode": exit_code, "timedOut": timed_out,
            "text": output, "stderr": error}


class PersistentRSession:
    """One long-lived Tianhe R process, addressed by a chat session id."""

    def __init__(self, config: PersistentSessionConfig, session_id: str, *,
                 transport: SessionTransport | None = None,
                 clock: Callable[[], float] | None = None,
                 wall_clock: Callable[[], float] | None = None,
                 sleep: Callable[[float], None] | None = None):
        if not isinstance(session_id, str) or _SESSION_ID.fullmatch(session_id) is None:
            raise TianheRError("tianhe_r_request_invalid")
        _validate_config(config)
        self.config = config
        self.session_id = session_id
        self.transport: SessionTransport = transport if transport is not None else SshSessionTransport(config)
        self._clock = clock or time.monotonic
        self._wall_clock = wall_clock or time.time
        self._sleep = sleep or time.sleep
        self._job_id: str | None = None
        self._active = False
        self._closed = False

    @property
    def session_dir(self) -> str:
        return posixpath.join(self.config.remote_root, self.session_id)

    @property
    def job_id(self) -> str | None:
        return self._job_id

    @property
    def active(self) -> bool:
        return self._active and not self._closed

    # -- lifecycle --------------------------------------------------------

    def start(self) -> dict[str, Any]:
        if self._active:
            return self._registry()
        job_name = "a1rs-" + uuid.uuid4().hex[:10]
        files = {
            "run.sh": self._job_script(self.session_dir, job_name).encode("utf-8"),
            "supervisor.R": _supervisor_source().encode("utf-8"),
        }
        job_id = self.transport.stage_and_submit(self.session_dir, files, job_name=job_name)
        self._job_id = job_id
        deadline = self._clock() + self.config.startup_timeout_seconds
        while True:
            ready = self.transport.read_text(self.session_dir, "ready", 1024)
            if ready is not None:
                break
            state = self.transport.read_text(self.session_dir, "state", 300)
            if state is not None:
                self._cancel_and_cleanup()
                raise TianheRError("tianhe_r_session_start_failed")
            if self.transport.job_state(job_id) == "gone":
                self._cancel_and_cleanup()
                raise TianheRError("tianhe_r_session_start_failed")
            if self._clock() >= deadline:
                self._cancel_and_cleanup()
                raise TianheRError("tianhe_r_session_start_timeout")
            self._sleep(self.config.poll_interval_seconds)
        registry = {
            "sessionId": self.session_id,
            "jobId": job_id,
            "node": _parse_ready(ready).get("host"),
            "pid": _parse_ready(ready).get("pid"),
            "rVersion": _parse_ready(ready).get("r"),
            "createdAt": int(self._wall_clock()),
            "idleTimeoutSeconds": self.config.idle_timeout_seconds,
            "maxLifetimeSeconds": self.config.max_lifetime_seconds,
            "status": "running",
        }
        self.transport.write_text(self.session_dir, "session.json",
                                  json.dumps(registry, separators=(",", ":")))
        self._active = True
        return registry

    def execute(self, code: str, timeout_seconds: int | None = None) -> dict[str, Any]:
        if self._closed:
            raise TianheRError("tianhe_r_session_closed")
        if not self._active:
            raise TianheRError("tianhe_r_session_not_started")
        if not isinstance(code, str) or not code.strip():
            raise TianheRError("tianhe_r_request_invalid")
        try:
            size = len(code.encode("utf-8"))
        except UnicodeEncodeError:
            raise TianheRError("tianhe_r_request_invalid") from None
        if size > _MAX_CODE_BYTES:
            raise TianheRError("tianhe_r_request_invalid")
        if timeout_seconds is None:
            timeout = self.config.request_timeout_seconds
        elif (isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int)
              or not 1 <= timeout_seconds <= _MAX_REQUEST_TIMEOUT):
            raise TianheRError("tianhe_r_request_invalid")
        else:
            timeout = timeout_seconds

        request_id = uuid.uuid4().hex
        self.transport.write_text(self.session_dir, "requests/" + request_id + ".meta", str(timeout))
        self.transport.write_text(self.session_dir, "requests/" + request_id + ".R", code)
        self.transport.write_text(self.session_dir, "requests/" + request_id + ".ok", "1")
        deadline = self._clock() + timeout + self.config.response_grace_seconds
        while True:
            kind, payload = self.transport.poll_request(
                self.session_dir, request_id, self.config.max_output_chars * 2 + 4096)
            if kind == "ready":
                response = _parse_response(payload or "")
                return self._observation(response, request_id)
            if kind == "exited":
                self._active = False
                raise TianheRError("tianhe_r_session_not_running")
            if self._clock() >= deadline:
                # The in-R time limit did not produce a response: the process is
                # stuck. Never send it another request; close and report.
                self._closed = True
                self._cancel_and_cleanup()
                return {"status": "timeout", "text": "", "exitCode": None,
                        "jobId": self._job_id, "stderr": "", "sessionId": self.session_id,
                        "timedOut": True}
            self._sleep(self.config.poll_interval_seconds)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._active = False
        if self._job_id is None:
            return
        try:
            self.transport.write_text(self.session_dir, "shutdown", "1")
            deadline = self._clock() + self.config.shutdown_timeout_seconds
            while True:
                if self.transport.read_text(self.session_dir, "state", 300) is not None:
                    break
                if self.transport.job_state(self._job_id) == "gone":
                    break
                if self._clock() >= deadline:
                    self.transport.cancel(self._job_id)
                    break
                self._sleep(self.config.poll_interval_seconds)
        except TianheRError:
            pass
        if not self.config.keep_scratch:
            try:
                self.transport.cleanup(self.session_dir)
            except TianheRError:
                pass

    def cancel(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._active = False
        self._cancel_and_cleanup()

    @classmethod
    def attach(cls, session_id: str, config: PersistentSessionConfig, *,
               transport: SessionTransport | None = None,
               clock: Callable[[], float] | None = None,
               wall_clock: Callable[[], float] | None = None,
               sleep: Callable[[float], None] | None = None) -> "PersistentRSession":
        session = cls(config, session_id, transport=transport, clock=clock,
                      wall_clock=wall_clock, sleep=sleep)
        registry_text = session.transport.read_text(session.session_dir, "session.json", 4096)
        if registry_text is None:
            raise TianheRError("tianhe_r_session_not_found")
        try:
            registry = json.loads(registry_text)
            job_id = registry["jobId"]
        except (ValueError, KeyError, TypeError):
            raise TianheRError("tianhe_r_session_registry_invalid") from None
        if not isinstance(job_id, str) or _JOB_ID.fullmatch(job_id) is None:
            raise TianheRError("tianhe_r_session_registry_invalid")
        state = session.transport.read_text(session.session_dir, "state", 300)
        if state is not None:
            reason = state.split()[0] if state.split() else "exited"
            raise TianheRError("tianhe_r_session_expired" if reason in {"idle_exit", "lifetime_exit"}
                               else "tianhe_r_session_closed")
        state_now = session.transport.job_state(job_id)
        if state_now != "running":
            heartbeat = session.transport.read_text(session.session_dir, "heartbeat", 100) or ""
            fields = heartbeat.split()
            try:
                beat = float(fields[0])
            except (IndexError, ValueError):
                beat = 0.0
            if not beat or session._wall_clock() - beat > config.idle_timeout_seconds + 60:
                raise TianheRError("tianhe_r_session_not_running")
        session._job_id = job_id
        session._active = True
        return session

    # -- internals --------------------------------------------------------

    def _registry(self) -> dict[str, Any]:
        text = self.transport.read_text(self.session_dir, "session.json", 4096) or "{}"
        try:
            return json.loads(text)
        except ValueError:
            return {}

    def _observation(self, response: dict[str, Any], request_id: str) -> dict[str, Any]:
        if response["timedOut"]:
            return {"status": "timeout", "text": response["text"], "exitCode": None,
                    "jobId": self._job_id, "stderr": response["stderr"],
                    "sessionId": self.session_id, "timedOut": True}
        return {"status": "completed", "text": response["text"],
                "exitCode": response["exitCode"], "jobId": self._job_id,
                "stderr": response["stderr"], "sessionId": self.session_id,
                "timedOut": False}

    def _cancel_and_cleanup(self) -> None:
        job_id = self._job_id
        self._active = False
        if job_id is not None:
            try:
                self.transport.cancel(job_id)
            except TianheRError:
                pass
        if not self.config.keep_scratch:
            try:
                self.transport.cleanup(self.session_dir)
            except TianheRError:
                pass

    def _job_script(self, session_dir: str, job_name: str) -> str:
        q = shlex.quote
        return "\n".join([
            "#!/bin/bash",
            "#SBATCH -J " + job_name,
            "#SBATCH -p " + self.config.queue,
            "#SBATCH -N 1",
            "#SBATCH -n 1",
            "#SBATCH -t " + self.config.walltime,
            "#SBATCH -o " + session_dir + "/job.out",
            "#SBATCH -e " + session_dir + "/job.err",
            "#SBATCH -D " + session_dir,
            "set +u",
            "trap 'rc=$?; printf \"%s\\n\" \"$rc\" > exit-code' EXIT",
            "cd " + q(session_dir) + " || exit 97",
            "if [ -r " + q(self.config.env_sh) + " ]; then",
            "  . " + q(self.config.env_sh),
            "  tianhe_activate_envs > setup.log 2>&1 || true",
            "fi",
            "export A1_IDLE_TIMEOUT=" + str(self.config.idle_timeout_seconds),
            "export A1_MAX_LIFETIME=" + str(self.config.max_lifetime_seconds),
            "export A1_REQUEST_TIMEOUT=" + str(self.config.request_timeout_seconds),
            "export A1_POLL_SECONDS=" + str(self.config.poll_interval_seconds),
            "export A1_MAX_OUTPUT_CHARS=" + str(self.config.max_output_chars),
            q(self.config.rscript) + " --vanilla supervisor.R",
            "",
        ])


class PersistentRChatExecutor:
    """ChatSessions adapter: one persistent R session per chat session id.

    Fallback contract, explicit and fail-closed:

    * no local handle -> attach to the remote session if it is alive;
    * remote session gone/expired/closed -> start a new one (state is lost, and
      the observation carries sessionRestarted=true);
    * the job dies during a request -> drop it, start a new session, retry the
      block once;
    * cluster unreachable or invalid config -> raise tianhe_r_session_*; the
      HTTP bridge answers 503.

    There is no silent fallback to the per-job bridge: the two backends have
    different state contracts, and both need the same cluster anyway.

    close() is graceful (shutdown marker + directory removal); close_all()
    cancels, because it runs while the chat server itself is shutting down.
    """

    _RECOVERABLE = frozenset({
        "tianhe_r_session_not_found", "tianhe_r_session_expired",
        "tianhe_r_session_closed", "tianhe_r_session_not_running"})

    def __init__(self, config: PersistentSessionConfig,
                 transport: SessionTransport | None = None, *,
                 clock: Callable[[], float] | None = None,
                 wall_clock: Callable[[], float] | None = None,
                 sleep: Callable[[float], None] | None = None):
        self.config = config
        self._transport = transport
        self._clock = clock
        self._wall_clock = wall_clock
        self._sleep = sleep
        self._sessions: dict[str, PersistentRSession] = {}

    def execute(self, session_id: str, code: str, timeout_seconds: int = 600) -> dict[str, Any]:
        session, restarted = self._ensure(session_id)
        try:
            result = session.execute(code, timeout_seconds)
        except TianheRError as error:
            if error.code != "tianhe_r_session_not_running":
                raise
            # The job died between requests. Its state is gone; restart once
            # and make that visible instead of silently continuing.
            self._forget(session_id)
            session, restarted = self._start(session_id), True
            result = session.execute(code, timeout_seconds)
        if restarted:
            result["sessionRestarted"] = True
        return result

    def _ensure(self, session_id: str) -> tuple[PersistentRSession, bool]:
        current = self._sessions.get(session_id)
        if current is not None and current.active:
            return current, False
        self._sessions.pop(session_id, None)
        try:
            session = PersistentRSession.attach(
                session_id, self.config, transport=self._transport,
                clock=self._clock, wall_clock=self._wall_clock, sleep=self._sleep)
        except TianheRError as error:
            if error.code not in self._RECOVERABLE:
                raise
            # A missing registry means this is the first block of a brand-new
            # chat session, not a recovery from a lost one.
            return self._start(session_id), error.code != "tianhe_r_session_not_found"
        self._sessions[session_id] = session
        return session, False

    def _start(self, session_id: str) -> PersistentRSession:
        session = PersistentRSession(
            self.config, session_id, transport=self._transport,
            clock=self._clock, wall_clock=self._wall_clock, sleep=self._sleep)
        session.start()
        self._sessions[session_id] = session
        return session

    def _forget(self, session_id: str) -> None:
        session = self._sessions.pop(session_id, None)
        if session is None:
            return
        try:
            session.cancel()
        except TianheRError:
            pass

    def close(self, session_id: str) -> bool:
        session = self._sessions.pop(session_id, None)
        if session is None:
            return False
        try:
            session.close()
        except TianheRError:
            pass
        return True

    def close_all(self) -> None:
        for session_id in list(self._sessions):
            session = self._sessions.pop(session_id)
            try:
                session.cancel()
            except TianheRError:
                pass


_SUPERVISOR: str | None = None


def _supervisor_source() -> str:
    global _SUPERVISOR
    if _SUPERVISOR is None:
        _SUPERVISOR = Path(__file__).resolve().with_name(
            "tianhe_r_session_supervisor.R").read_text(encoding="utf-8")
    return _SUPERVISOR
