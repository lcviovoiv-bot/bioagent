"""P4' tenant-container runtime boundary for the A1 worker.

One organisation owns one payload container. Inside that container the boundary
is the container itself (private namespaces, no network, read-only root, one
read-only data-lake bind), so the generated payload does not stack another
bubblewrap sandbox. The frozen host path keeps using ``sandbox_backend`` /
``a1_sandbox_session`` unchanged.

This module is deliberately only the runtime layer: it builds and validates the
``docker run`` vector and can execute one request inside it. It does not create
Docker networks, images, hosts or deployment policy.
"""
from __future__ import annotations

import json
import os
import queue
import re
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

from a1_languages import LANGUAGES

CONTAINER_RUNTIME_ENV = "BIOGENIUS_A1_CONTAINER_RUNTIME"
DATA_LAKE_ROOT = "/data"
DATA_LAKE_MOUNT = "/data"
CONTAINER_USER = "65534:65534"

_ORGANIZATION_ID = re.compile(r"[A-Za-z0-9_-]{1,64}\Z")
_IMAGE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}\Z")
_DEFAULT_MEMORY_MB = 2048
_DEFAULT_CPUS = 1.0
_DEFAULT_WALL_SECONDS = 900
_MIN_MEMORY_MB = 64
_MAX_MEMORY_MB = 131_072
_MAX_CPUS = 64
_MAX_WALL_SECONDS = 86_400
_MAX_RESULT_BYTES = 8 * 1024 * 1024


class ContainerRuntimeError(RuntimeError):
    """Stable container-boundary error; never carries prompt or host paths."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class TenantRuntimeSpec:
    organization_id: str
    image: str
    data_lake_path: str
    memory_mb: int
    cpus: float
    wall_seconds: int


def _env(env: Mapping[str, str] | None) -> Mapping[str, str]:
    return os.environ if env is None else env


def container_runtime_enabled(env: Mapping[str, str] | None = None) -> bool:
    """Only an exact ``1`` switches the payload to its tenant container."""
    return _env(env).get(CONTAINER_RUNTIME_ENV) == "1"


def _organization_id(value: Any) -> str:
    if not isinstance(value, str) or not _ORGANIZATION_ID.fullmatch(value):
        raise ContainerRuntimeError("tenant_organization_id_invalid")
    return value


def _image(value: Any) -> str:
    if (not isinstance(value, str) or not _IMAGE.fullmatch(value) or value.startswith("-")
            or ".." in value or any(character.isspace() for character in value) or "," in value):
        raise ContainerRuntimeError("tenant_image_invalid")
    return value


def _integer(value: Any, low: int, high: int, code: str, default: int | None = None) -> int:
    if value is None and default is not None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ContainerRuntimeError(code)
    return value


def _cpus(value: Any) -> float:
    if value is None:
        return _DEFAULT_CPUS
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ContainerRuntimeError("tenant_cpus_invalid")
    number = round(float(value), 3)
    if number < 0.1 or number > _MAX_CPUS:
        raise ContainerRuntimeError("tenant_cpus_invalid")
    return number


def tenant_data_lake_path(organization_id: str) -> str:
    """The single server-owned derivation of the tenant data-lake path."""
    return f"{DATA_LAKE_ROOT}/org-{_organization_id(organization_id)}"


def build_tenant_runtime_spec(
    organization_id: Any,
    image: Any,
    memory_mb: Any = None,
    cpus: Any = None,
    wall_seconds: Any = None,
) -> TenantRuntimeSpec:
    """Build a canonical spec; the data-lake path is never caller-supplied."""
    organization = _organization_id(organization_id)
    return TenantRuntimeSpec(
        organization_id=organization,
        image=_image(image),
        data_lake_path=tenant_data_lake_path(organization),
        memory_mb=_integer(memory_mb, _MIN_MEMORY_MB, _MAX_MEMORY_MB,
                           "tenant_memory_limit_invalid", _DEFAULT_MEMORY_MB),
        cpus=_cpus(cpus),
        wall_seconds=_integer(wall_seconds, 1, _MAX_WALL_SECONDS,
                              "tenant_wall_limit_invalid", _DEFAULT_WALL_SECONDS),
    )


def build_spec_from_request(
    request: Mapping[str, Any],
    budget: Mapping[str, Any],
    timeout_seconds: Any = None,
    *,
    env: Mapping[str, str] | None = None,
) -> TenantRuntimeSpec:
    """Read trusted operator configuration, never plan params, for one request.

    ``organizationId`` and the tenant image are supplied by the trusted runner
    (or by the operator environment); a request that cannot prove both fails
    closed instead of falling back to a shared boundary.
    """
    environment = _env(env)
    organization_id = environment.get("BIOGENIUS_ORGANIZATION_ID") or request.get("organizationId")
    image = (environment.get("BIOGENIUS_A1_TENANT_IMAGE")
             or request.get("organizationImage") or request.get("tenantImage"))
    wall = timeout_seconds or request.get("timeoutSeconds") or budget.get("cpuSeconds")
    raw_cpus = environment.get("BIOGENIUS_A1_TENANT_CPUS")
    try:
        cpus = float(raw_cpus) if raw_cpus not in (None, "") else None
    except ValueError:
        raise ContainerRuntimeError("tenant_cpus_invalid") from None
    return build_tenant_runtime_spec(organization_id, image, budget.get("memoryMb"), cpus, wall)


def render_container_args(spec: TenantRuntimeSpec) -> list[str]:
    """Render the fixed ``docker run`` vector for one tenant."""
    assert_tenant_runtime_spec(spec)
    # The only host path exposed to the payload. Source is server-derived.
    mount = f"type=bind,source={spec.data_lake_path},target={DATA_LAKE_MOUNT},readonly"
    return [
        "docker", "run", "--rm", "--interactive",
        "--network", "none",
        "--memory", f"{spec.memory_mb}m",
        "--memory-swap", f"{spec.memory_mb}m",
        "--cpus", _format_cpus(spec.cpus),
        "--read-only",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--pids-limit", "256",
        "--user", CONTAINER_USER,
        "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=64m",
        "--tmpfs", "/work:rw,nosuid,nodev,noexec,size=256m",
        "--workdir", "/work",
        "--mount", mount,
        spec.image,
    ]


def _format_cpus(value: float) -> str:
    text = f"{value:.3f}".rstrip("0").rstrip(".")
    return text or "1"


def _assert_spec(spec: TenantRuntimeSpec) -> None:
    organization = _organization_id(spec.organization_id)
    _image(spec.image)
    if spec.data_lake_path != tenant_data_lake_path(organization):
        raise ContainerRuntimeError("tenant_datalake_path_not_canonical")
    _integer(spec.memory_mb, _MIN_MEMORY_MB, _MAX_MEMORY_MB, "tenant_memory_limit_missing")
    _integer(spec.wall_seconds, 1, _MAX_WALL_SECONDS, "tenant_wall_limit_invalid")
    _cpus(spec.cpus)


def assert_tenant_runtime_spec(spec: TenantRuntimeSpec) -> None:
    _assert_spec(spec)


def _parse_mount(value: str) -> tuple[str, str, bool]:
    fields: dict[str, str] = {}
    readonly = False
    for token in value.split(","):
        if token in {"readonly", "ro"}:
            readonly = True
            continue
        key, separator, item = token.partition("=")
        if not separator or key not in {"type", "source", "src", "target", "dst", "readonly"}:
            raise ContainerRuntimeError("tenant_mount_option_forbidden")
        if key == "readonly":
            readonly = True
            continue
        if key == "src":
            key = "source"
        elif key == "dst":
            key = "target"
        fields[key] = item
    source, target, kind = fields.get("source"), fields.get("target"), fields.get("type")
    if not source or not target or kind != "bind":
        raise ContainerRuntimeError("tenant_mount_invalid")
    return source, target, readonly


def _parse_volume(value: str) -> tuple[str, str, bool]:
    parts = value.split(":")
    if len(parts) not in {2, 3} or not parts[0] or not parts[1]:
        raise ContainerRuntimeError("tenant_mount_invalid")
    flags = parts[2].split(",") if len(parts) == 3 else []
    return parts[0], parts[1], "ro" in flags or "readonly" in flags


def assert_tenant_isolation(spec: TenantRuntimeSpec, args: Sequence[str] | None = None) -> None:
    """Validate the spec and the exact ``docker run`` vector that will execute it."""
    _assert_spec(spec)
    vector = list(render_container_args(spec) if args is None else args)
    if len(vector) < 2 or vector[0] != "docker" or vector[1] != "run":
        raise ContainerRuntimeError("tenant_docker_run_argv_invalid")
    if any(not isinstance(item, str) or not item for item in vector):
        raise ContainerRuntimeError("tenant_docker_run_argv_invalid")

    if "--rm" not in vector:
        raise ContainerRuntimeError("tenant_ephemeral_flag_missing")

    network = None
    for index, token in enumerate(vector):
        if token in {"--network", "--net"}:
            if index + 1 >= len(vector):
                raise ContainerRuntimeError("tenant_docker_run_argv_invalid")
            network = vector[index + 1]
        elif token.startswith("--network=") or token.startswith("--net="):
            network = token.split("=", 1)[1]
    if network is None:
        raise ContainerRuntimeError("tenant_network_isolation_missing")
    if network != "none":
        raise ContainerRuntimeError("tenant_network_not_none")

    def value_of(flag: str) -> str | None:
        if flag not in vector:
            return None
        index = vector.index(flag)
        if index + 1 >= len(vector):
            raise ContainerRuntimeError("tenant_docker_run_argv_invalid")
        return vector[index + 1]

    memory = value_of("--memory")
    if memory is None:
        for token in vector:
            if token.startswith("--memory="):
                memory = token.split("=", 1)[1]
    if memory is None:
        raise ContainerRuntimeError("tenant_memory_limit_missing")
    if memory != f"{spec.memory_mb}m":
        raise ContainerRuntimeError("tenant_memory_limit_mismatch")
    if value_of("--cpus") != _format_cpus(spec.cpus):
        raise ContainerRuntimeError("tenant_cpu_limit_missing")
    if "--read-only" not in vector:
        raise ContainerRuntimeError("tenant_readonly_root_missing")

    for token in vector:
        if (token in {"--privileged", "--cap-add", "--device", "--env-file", "--volumes-from",
                      "--pid=host", "--ipc=host", "--userns=host", "--uts=host"}
                or token.startswith(("--privileged=", "--cap-add=", "--device=",
                                     "--env-file=", "--volumes-from="))):
            raise ContainerRuntimeError("tenant_privilege_option_forbidden")

    mounts: list[tuple[str, str, bool]] = []
    index = 0
    while index < len(vector):
        token = vector[index]
        if token == "--mount":
            if index + 1 >= len(vector):
                raise ContainerRuntimeError("tenant_docker_run_argv_invalid")
            mounts.append(_parse_mount(vector[index + 1]))
            index += 2
            continue
        if token.startswith("--mount="):
            mounts.append(_parse_mount(token.split("=", 1)[1]))
        elif token in {"--volume", "-v"}:
            if index + 1 >= len(vector):
                raise ContainerRuntimeError("tenant_docker_run_argv_invalid")
            mounts.append(_parse_volume(vector[index + 1]))
            index += 2
            continue
        elif token.startswith("--volume="):
            mounts.append(_parse_volume(token.split("=", 1)[1]))
        index += 1
    if len(mounts) != 1:
        raise ContainerRuntimeError("tenant_datalake_mount_missing" if not mounts
                                    else "tenant_extra_mount_forbidden")
    source, target, readonly = mounts[0]
    if source != spec.data_lake_path:
        raise ContainerRuntimeError("tenant_mount_out_of_bounds")
    if target != DATA_LAKE_MOUNT:
        raise ContainerRuntimeError("tenant_mount_target_invalid")
    if not readonly:
        raise ContainerRuntimeError("tenant_mount_not_readonly")
    for path in (source, target):
        if (path == "/" or path.startswith("/opt") or "/.env" in path
                or path.endswith("/.env") or "docker.sock" in path):
            raise ContainerRuntimeError("tenant_mount_out_of_bounds")
    if any(".env" in token for token in vector):
        raise ContainerRuntimeError("tenant_dotenv_forbidden")


class ContainerExecutor:
    """Injectable single-shot runner for one already-rendered tenant container.

    ``runner`` defaults to ``subprocess.run`` and may be replaced by tests or by
    the trusted controller. The argv is validated before it is handed over.
    """

    def __init__(
        self,
        spec: TenantRuntimeSpec,
        *,
        runner: Callable[..., Any] | None = None,
    ):
        self.spec = spec
        self.args = render_container_args(spec)
        assert_tenant_isolation(spec, self.args)
        self._runner = runner or subprocess.run

    def run(self, payload: bytes, timeout_seconds: int | None = None,
            env: Mapping[str, str] | None = None) -> subprocess.CompletedProcess:
        if not isinstance(payload, (bytes, bytearray)) or len(payload) > 1_048_576:
            raise ContainerRuntimeError("container_payload_invalid")
        timeout = timeout_seconds if timeout_seconds is not None else self.spec.wall_seconds + 30
        try:
            completed = self._runner(
                self.args, input=bytes(payload), stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, timeout=timeout,
                env=dict(env) if env is not None else None,
            )
        except FileNotFoundError:
            raise ContainerRuntimeError("container_runtime_unavailable") from None
        except subprocess.TimeoutExpired:
            raise ContainerRuntimeError("container_runtime_timeout") from None
        except OSError:
            raise ContainerRuntimeError("container_runtime_failed") from None
        if getattr(completed, "returncode", None) != 0:
            raise ContainerRuntimeError("container_runtime_failed")
        return completed


def parse_biomni_result(stdout: bytes | str) -> dict:
    """Extract the final trusted ``BIOMNI_RESULT:`` marker from container stdout."""
    if isinstance(stdout, bytes):
        if len(stdout) > _MAX_RESULT_BYTES:
            raise ContainerRuntimeError("container_result_too_large")
        try:
            text = stdout.decode("utf-8")
        except UnicodeDecodeError:
            raise ContainerRuntimeError("container_result_invalid") from None
    elif isinstance(stdout, str):
        text = stdout
    else:
        raise ContainerRuntimeError("container_result_invalid")
    for line in reversed(text.splitlines()):
        if line.startswith("BIOMNI_RESULT:"):
            try:
                result = json.loads(line[len("BIOMNI_RESULT:"):])
            except (json.JSONDecodeError, TypeError):
                raise ContainerRuntimeError("container_result_invalid") from None
            if not isinstance(result, dict) or not isinstance(result.get("text"), str):
                raise ContainerRuntimeError("container_result_invalid")
            return result
    raise ContainerRuntimeError("container_result_missing")


class ContainerExecutionSession:
    """One persistent tenant container speaking the A1 payload line protocol.

    The image entrypoint must be ``a1_sandbox_payload.py`` (the same framing the
    host bwrap session uses). Only the container boundary in ``render_container_args``
    is relied on here; no bubblewrap is started inside the container.

    The session executes generated code only. Artifact export is intentionally
    fail-closed until the artifact staging design for a read-only-root container
    is approved.
    """

    def __init__(self, spec: TenantRuntimeSpec, budget: Mapping[str, Any], run_id: Any,
                 *, env: Mapping[str, str] | None = None):
        self.spec = spec
        self.run_id = run_id
        max_calls = budget.get("maxToolCalls")
        if isinstance(max_calls, bool) or not isinstance(max_calls, int) or not 1 <= max_calls <= 128:
            raise ContainerRuntimeError("container_budget_invalid")
        if not isinstance(run_id, str) or not run_id or len(run_id) > 120:
            raise ContainerRuntimeError("container_run_id_invalid")
        self.max_calls = max_calls
        self._lock = threading.Lock()
        self._calls = 0
        self._closed = False
        self._cancelled = threading.Event()
        self._deadline = time.monotonic() + spec.wall_seconds
        self._lines: queue.Queue[bytes | None] = queue.Queue(maxsize=64)
        self._stderr = bytearray()
        self._args = render_container_args(spec)
        assert_tenant_isolation(spec, self._args)
        try:
            self._process = subprocess.Popen(
                self._args,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=dict(env) if env is not None else None,
                close_fds=True,
                start_new_session=True,
            )
        except FileNotFoundError:
            raise ContainerRuntimeError("container_runtime_unavailable") from None
        except OSError:
            raise ContainerRuntimeError("container_session_start_failed") from None
        self._readers = [
            threading.Thread(target=self._read_stdout, daemon=True),
            threading.Thread(target=self._read_stderr, daemon=True),
        ]
        for thread in self._readers:
            thread.start()
        try:
            self._await_ready()
        except BaseException:
            self.close()
            raise

    def _read_stdout(self) -> None:
        stream = self._process.stdout
        try:
            while True:
                line = stream.readline(1_048_577)
                if not line or len(line) > 1_048_576:
                    break
                try:
                    self._lines.put(line, timeout=1)
                except queue.Full:
                    break
        except (OSError, ValueError):
            pass
        finally:
            try:
                self._lines.put(None, timeout=1)
            except queue.Full:
                pass

    def _read_stderr(self) -> None:
        stream = self._process.stderr
        try:
            while True:
                block = stream.read(4096)
                if not block:
                    break
                self._stderr += block
                if len(self._stderr) > 8192:
                    del self._stderr[:-8192]
        except (OSError, ValueError):
            pass

    def _next_line(self, timeout: float) -> bytes:
        try:
            line = self._lines.get(timeout=max(0.01, timeout))
        except queue.Empty:
            raise ContainerRuntimeError("container_session_timeout") from None
        if line is None:
            raise ContainerRuntimeError("container_session_failed")
        return line

    def _await_ready(self) -> None:
        line = self._next_line(min(30.0, max(1.0, self._deadline - time.monotonic())))
        try:
            ready = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ContainerRuntimeError("container_session_start_failed") from None
        if not isinstance(ready, dict) or ready.get("type") != "ready":
            raise ContainerRuntimeError("container_session_start_failed")

    @property
    def calls_used(self) -> int:
        with self._lock:
            return self._calls

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        if (language not in LANGUAGES or not isinstance(code, str)
                or len(code.encode("utf-8")) > 512_000 or isinstance(timeout_seconds, bool)
                or not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 3600):
            raise ContainerRuntimeError("container_execution_request_invalid")
        with self._lock:
            if self._closed or self._cancelled.is_set():
                raise ContainerRuntimeError("container_session_closed")
            if self._calls >= self.max_calls:
                raise ContainerRuntimeError("container_execution_budget_exhausted")
            self._calls += 1
        remaining = self._deadline - time.monotonic()
        if remaining <= 0:
            raise ContainerRuntimeError("container_session_timeout")
        request_id = uuid.uuid4().hex
        frame = json.dumps({"id": request_id, "language": language, "code": code},
                           ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        try:
            self._process.stdin.write(frame)
            self._process.stdin.flush()
        except (BrokenPipeError, OSError):
            raise ContainerRuntimeError("container_session_failed") from None
        line = self._next_line(min(float(timeout_seconds) + 10.0, remaining))
        try:
            response = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ContainerRuntimeError("container_session_response_invalid") from None
        if (not isinstance(response, dict) or response.get("id") != request_id
                or response.get("ok") is not True or not isinstance(response.get("text"), str)):
            raise ContainerRuntimeError("container_session_response_invalid")
        status = response.get("status")
        if status not in {"completed", "failed"}:
            status = "failed"
        return {"status": status, "text": response["text"],
                "exitCode": response.get("exitCode")}

    def export_artifacts(self, names: Sequence[str], output_dir: Any) -> dict:
        del output_dir
        if names:
            # A read-only-root container has no approved host output bind yet.
            raise ContainerRuntimeError("container_artifact_export_unavailable")
        return {"artifacts": []}

    def cancel(self) -> None:
        self._cancelled.set()
        self.close()

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        process = self._process
        try:
            if process.stdin is not None:
                process.stdin.close()
        except OSError:
            pass
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, 9)
            except OSError:
                process.kill()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
        for thread in getattr(self, "_readers", []):
            thread.join(timeout=2)


def execute_request_in_container(
    request: Mapping[str, Any],
    spec: TenantRuntimeSpec,
    *,
    executor: ContainerExecutor | None = None,
    env: Mapping[str, str] | None = None,
) -> dict:
    """Run one whole request through the tenant image and parse its result."""
    executor = executor or ContainerExecutor(spec)
    payload = json.dumps(request, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    completed = executor.run(payload, env=env)
    return parse_biomni_result(completed.stdout)
