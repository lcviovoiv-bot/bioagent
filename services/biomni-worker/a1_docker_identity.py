"""Experimental persistent Docker identity journal in the existing RPC DB.

This is not an authorization gate, executor, deployment selector or cleanup
proof. Callers must run the actual A1 approval/receipt/preflight checks, and
must never redispatch a previously registered identity. Not wired to RPC.
"""
from __future__ import annotations

from contextlib import closing
from dataclasses import dataclass
import hashlib
from pathlib import Path
import re
import secrets
import sqlite3

_KEY = re.compile(r"([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):([1-9][0-9]{0,6})\Z")
_SHA = re.compile(r"[a-f0-9]{64}\Z")

class DockerIdentityError(Exception):
    pass

@dataclass(frozen=True)
class Identity:
    run_key: str
    request_digest: str
    image_id: str
    name: str
    owner: str
    state: str
    container_id: str | None

class DockerIdentityStore:
    """Journal in the existing RPC DB; durable identity is not approval."""
    def __init__(self, db_path: Path):
        self.path = Path(db_path)
        if not self.path.is_file() or self.path.is_symlink():
            raise DockerIdentityError("rpc_database_unavailable")

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA busy_timeout=10000")
        return db

    def provision(self) -> None:
        """Operator-controlled migration, not called by the default backend."""
        try:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rpc_run'").fetchone() is None:
                    raise DockerIdentityError("rpc_database_unavailable")
                db.execute("""CREATE TABLE IF NOT EXISTS docker_identity (
                    run_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, image_id TEXT NOT NULL,
                    name TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, state TEXT NOT NULL,
                    container_id TEXT, dispatch_hash TEXT NOT NULL, create_started INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY(run_key) REFERENCES rpc_run(idempotency_key))""")
                db.execute("COMMIT")
        except DockerIdentityError:
            raise
        except sqlite3.Error:
            raise DockerIdentityError("docker_journal_unavailable") from None

    @staticmethod
    def _validate(key: str, digest: str, image: str) -> None:
        match = _KEY.fullmatch(key) if isinstance(key, str) else None
        if (not match or int(match.group(2)) > 1_000_000 or not isinstance(digest, str)
                or not _SHA.fullmatch(digest) or not isinstance(image, str)
                or not re.fullmatch(r"sha256:[a-f0-9]{64}", image)):
            raise DockerIdentityError("docker_identity_invalid")

    def prepare_for_existing_run(self, key: str, digest: str, image: str) -> tuple[Identity, str | None]:
        """Create intent only for exact running RPC record.

        Only the first caller receives an in-memory dispatch nonce. None is a
        replay/recovery observation: caller MUST NOT redispatch or reconstruct it.
        RPC status and digest are necessary but not sufficient approval proof.
        """
        self._validate(key, digest, image)
        try:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                run = db.execute("SELECT request_digest,status FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
                if run is None or run["request_digest"] != digest:
                    raise DockerIdentityError("docker_rpc_binding_invalid")
                existing = db.execute("SELECT * FROM docker_identity WHERE run_key=?", (key,)).fetchone()
                if existing:
                    if existing["request_digest"] != digest or existing["image_id"] != image:
                        raise DockerIdentityError("docker_identity_conflict")
                    db.execute("COMMIT")
                    return self._identity(existing), None
                if run["status"] != "running":
                    raise DockerIdentityError("docker_run_not_dispatchable")
                name = "bioagent-a1-" + hashlib.sha256(key.encode("ascii")).hexdigest()[:32]
                owner = secrets.token_hex(32)
                dispatch_nonce = secrets.token_hex(32)
                dispatch_hash = hashlib.sha256(dispatch_nonce.encode("ascii")).hexdigest()
                db.execute("INSERT INTO docker_identity(run_key,request_digest,image_id,name,owner,state,dispatch_hash) VALUES (?,?,?,?,?,'prepared',?)",
                           (key, digest, image, name, owner, dispatch_hash))
                row = db.execute("SELECT * FROM docker_identity WHERE run_key=?", (key,)).fetchone()
                db.execute("COMMIT")
                return self._identity(row), dispatch_nonce
        except DockerIdentityError:
            raise
        except sqlite3.Error:
            raise DockerIdentityError("docker_journal_unavailable") from None

    @staticmethod
    def _identity(row: sqlite3.Row) -> Identity:
        return Identity(**{field: row[field] for field in Identity.__dataclass_fields__})

    def begin(self, key: str, expected_state: str, dispatch_nonce: str) -> bool:
        """Claim intent only for the original in-memory nonce; CAS, never retry."""
        if expected_state not in {"prepared", "created"}:
            raise DockerIdentityError("docker_transition_invalid")
        if not isinstance(dispatch_nonce, str) or not _SHA.fullmatch(dispatch_nonce):
            return False
        dispatch_hash = hashlib.sha256(dispatch_nonce.encode("ascii")).hexdigest()
        target = "create_pending" if expected_state == "prepared" else "start_pending"
        try:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                count = db.execute("""UPDATE docker_identity SET state=?, create_started=CASE WHEN ?='prepared' THEN 1 ELSE create_started END WHERE run_key=? AND state=? AND dispatch_hash=?
                    AND EXISTS (SELECT 1 FROM rpc_run WHERE idempotency_key=docker_identity.run_key
                        AND request_digest=docker_identity.request_digest AND status='running')""",
                    (target, expected_state, key, expected_state, dispatch_hash)).rowcount
                db.execute("COMMIT")
                return count == 1
        except sqlite3.Error:
            raise DockerIdentityError("docker_journal_unavailable") from None

    def bind_created(self, key: str, container_id: str) -> bool:
        """Record exact ID after create, even when cancellation raced create.

        This is identity data only; it never makes the run dispatchable again.
        """
        if not isinstance(container_id, str) or not _SHA.fullmatch(container_id):
            raise DockerIdentityError("docker_identity_invalid")
        try:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                count = db.execute("""UPDATE docker_identity SET container_id=?,
                    state=CASE WHEN state='create_pending' AND EXISTS (SELECT 1 FROM rpc_run WHERE idempotency_key=docker_identity.run_key
                        AND request_digest=docker_identity.request_digest AND status='running')
                        THEN 'created' ELSE 'unknown' END
                    WHERE run_key=? AND state IN ('create_pending','unknown') AND create_started=1 AND container_id IS NULL""", (container_id, key)).rowcount
                db.execute("COMMIT")
                return count == 1
        except sqlite3.Error:
            raise DockerIdentityError("docker_journal_unavailable") from None

    def mark_unknown(self, key: str) -> None:
        """Quarantine without inferring whether a process ran or was removed."""
        try:
            with closing(self._connect()) as db:
                db.execute("UPDATE docker_identity SET state='unknown' WHERE run_key=?", (key,))
        except sqlite3.Error:
            raise DockerIdentityError("docker_journal_unavailable") from None
