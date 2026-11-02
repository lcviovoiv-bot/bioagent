"""Experimental lifecycle driver, not an A1 executor or RPC selector.

Only operator-owned gate and engine objects may be passed here. Their contract
is deliberately narrower than A1 execution: the engine handles one fixed,
operator-selected fixture and supplies no trusted results. No production A1
preflight, input, artifact publication, aggregate budget or cleanup proof is
implemented. Every dispatched or ambiguous outcome is unknown.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import re
import threading
from typing import Protocol

from a1_docker_identity import DockerIdentityStore, Identity


class Gate(Protocol):
    def validate(self, *, run_key: str, request_digest: str, image_id: str) -> None:
        """Raise unless the operator has approved this exact fixture run."""


class Engine(Protocol):
    """Trusted audited driver; methods must use bounded timeouts.

    create must use the journal's exact name, owner and image; verify must
    independently check the created container's exact identity and restrictions.
    stop must verify ownership and never imply complete A1 cleanup. wait must
    return on cancellation or within a bounded deadline.
    """
    def create(self, identity: Identity) -> str: ...
    def verify(self, identity: Identity, container_id: str) -> None: ...
    def start(self, identity: Identity, container_id: str) -> None: ...
    def wait(self, identity: Identity, container_id: str, cancelled: threading.Event) -> None: ...
    def stop(self, identity: Identity, container_id: str) -> None: ...


class ExecutorError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code
        self.cleanup_verified = False


@dataclass
class _Active:
    digest: str
    cancelled: threading.Event = field(default_factory=threading.Event)
    lock: threading.Lock = field(default_factory=threading.Lock)
    identity: Identity | None = None
    container_id: str | None = None


class A1DockerExecutor:
    """Run only an operator-approved fixture; never returns a workload result.

    Cancellation must first be durably recorded in rpc_run by the caller.
    This class cannot establish cross-process cancellation by itself. A failure
    to write that record means the caller must not claim cancellation succeeded.
    No automatic recovery or redispatch is performed. Cancellation racing the
    final start transition may arrive after its check and the container may
    start; stop is then attempted and the outcome remains unknown.
    """
    def __init__(self, *, store: DockerIdentityStore, gate: Gate, engine: Engine, image_id: str):
        if (not isinstance(store, DockerIdentityStore) or gate is None or engine is None
                or not re.fullmatch(r"sha256:[a-f0-9]{64}", image_id or "")
                or not callable(getattr(gate, "validate", None))
                or any(not callable(getattr(engine, name, None)) for name in ("create", "verify", "start", "wait", "stop"))):
            raise ExecutorError("docker_capability_unavailable")
        self._store, self._gate, self._engine, self._image = store, gate, engine, image_id
        self._lock = threading.Lock()
        self._active: dict[str, _Active] = {}

    @staticmethod
    def _key(run_id: str, revision: int, idempotency_key: str, request_digest: str) -> str:
        if (not isinstance(run_id, str) or type(revision) is not int or revision < 1 or revision > 1_000_000
                or idempotency_key != f"{run_id}:{revision}"
                or not isinstance(request_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", request_digest)):
            raise ExecutorError("docker_binding_invalid")
        return idempotency_key

    def execute(self, *, run_id: str, revision: int, idempotency_key: str, request_digest: str) -> None:
        key = self._key(run_id, revision, idempotency_key, request_digest)
        active = _Active(request_digest)
        with self._lock:
            if key in self._active:
                raise ExecutorError("docker_execution_unknown")
            self._active[key] = active
        try:
            self._gate.validate(run_key=key, request_digest=request_digest, image_id=self._image)
            identity, nonce = self._store.prepare_for_existing_run(key, request_digest, self._image)
            active.identity = identity
            if nonce is None:
                raise ExecutorError("docker_execution_unknown")
            with active.lock:
                if active.cancelled.is_set() or not self._store.begin(key, "prepared", nonce):
                    raise ExecutorError("docker_execution_unknown")
                cid = self._engine.create(identity)
                # Keep a valid ID locally before journal I/O: binding can fail
                # after Docker created the container. Cleanup must still target
                # this exact ID and the journal's owner, never a guessed name.
                if not isinstance(cid, str) or not re.fullmatch(r"[a-f0-9]{64}", cid):
                    raise ExecutorError("docker_execution_unknown")
                active.container_id = cid
                if not self._store.bind_created(key, cid):
                    raise ExecutorError("docker_execution_unknown")
                if active.cancelled.is_set():
                    raise ExecutorError("docker_execution_unknown")
                self._engine.verify(identity, cid)
                if active.cancelled.is_set() or not self._store.begin(key, "created", nonce):
                    raise ExecutorError("docker_execution_unknown")
                self._engine.start(identity, cid)
            self._engine.wait(identity, cid, active.cancelled)
        except Exception:
            pass
        finally:
            if active.identity is not None:
                try:
                    self._store.mark_unknown(key)
                except Exception:
                    pass
                with active.lock:
                    if active.container_id is not None:
                        try:
                            self._engine.stop(active.identity, active.container_id)
                        except Exception:
                            pass
            with self._lock:
                if self._active.get(key) is active:
                    del self._active[key]
        raise ExecutorError("docker_execution_unknown")

    def cancel(self, *, run_id: str, revision: int, idempotency_key: str, request_digest: str) -> None:
        key = self._key(run_id, revision, idempotency_key, request_digest)
        with self._lock:
            active = self._active.get(key)
            if active is not None and active.digest == request_digest:
                active.cancelled.set()
            else:
                active = None
        if active is not None:
            with active.lock:
                if active.identity is not None and active.container_id is not None:
                    try:
                        self._engine.stop(active.identity, active.container_id)
                    except Exception:
                        pass
        raise ExecutorError("docker_cleanup_unverified")
