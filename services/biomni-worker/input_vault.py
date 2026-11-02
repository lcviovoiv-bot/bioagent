"""Bounded, content-address-verified storage for approved scientific inputs.

The control plane must supply the frozen identity after authenticating the
caller. This module never accepts a caller-provided filesystem path and does
not perform authorization itself.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import uuid
from contextlib import contextmanager
from typing import BinaryIO, Mapping, Sequence


IDENTITY_FIELDS = frozenset({
    "runId", "revision", "inputHash", "ownerId", "projectId", "fileId",
    "name", "sha256", "sizeBytes",
})
SNAPSHOT_FIELDS = frozenset({"runId", "revision", "inputHash", "ownerId", "projectId", "inputs"})
_HEX_256 = re.compile(r"[0-9a-f]{64}\Z")
_OPAQUE_ID = re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
_CHUNK_SIZE = 64 * 1024


class InputVaultError(Exception):
    """Stable refusal code that does not include input contents or credentials."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class InputVault:
    """Private persistent input storage with transactional quota reservations.

    Reservations are deliberately fail-closed: an interrupted or uncertain
    upload continues consuming quota. This class never deletes objects or
    automatically resumes uploads after restart.
    """

    def __init__(self, root: str | os.PathLike[str], max_run_bytes: int = 256 * 1024 * 1024,
                 max_total_bytes: int = 512 * 1024 * 1024, max_files_per_run: int = 12):
        self.root = Path(root).absolute()
        if any(type(value) is not int or value <= 0 for value in
               (max_run_bytes, max_total_bytes, max_files_per_run)):
            raise InputVaultError("vault_limits_invalid")
        self.max_run_bytes = max_run_bytes
        self.max_total_bytes = max_total_bytes
        self.max_files_per_run = max_files_per_run
        self._prepare_root()
        self.objects = self.root / "objects"
        self.db_path = self.root / "vault.sqlite3"
        self._ensure_private_directory(self.objects)
        self._ensure_database()

    def ingest(self, identity: Mapping[str, object], stream: BinaryIO,
               content_length: int) -> dict[str, str]:
        """Reserve quota then stream one exact-sized object into private storage."""
        frozen = self._validate_identity(identity)
        if type(content_length) is not int or content_length != frozen["sizeBytes"]:
            raise InputVaultError("upload_length_mismatch")
        if content_length > self.max_run_bytes or content_length > self.max_total_bytes:
            raise InputVaultError("upload_quota_exceeded")
        digest = self._identity_digest(frozen)
        receipt_id = str(uuid.uuid4())
        object_name = str(uuid.uuid4())
        try:
            self._reserve(frozen, digest, receipt_id, object_name)
        except _ExistingReceipt as existing:
            total = 0
            hasher = hashlib.sha256()
            while total < content_length:
                block = stream.read(min(_CHUNK_SIZE, content_length - total))
                if not isinstance(block, (bytes, bytearray)) or not block:
                    raise InputVaultError("upload_truncated")
                if len(block) > content_length - total:
                    raise InputVaultError("upload_length_mismatch")
                total += len(block)
                hasher.update(block)
            if stream.read(1) != b"":
                raise InputVaultError("upload_length_mismatch")
            if total != frozen["sizeBytes"] or hasher.hexdigest() != frozen["sha256"]:
                raise InputVaultError("upload_hash_mismatch")
            return existing.receipt

        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
        fd = -1
        total = 0
        hasher = hashlib.sha256()
        try:
            directory_fd = os.open(self.objects, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) |
                                   getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0))
            try:
                fd = os.open(object_name, flags, 0o600, dir_fd=directory_fd)
                info = os.fstat(fd)
                self._require_private_regular(info, nlink=1)
                while total < content_length:
                    block = stream.read(min(_CHUNK_SIZE, content_length - total))
                    if not isinstance(block, (bytes, bytearray)) or not block:
                        raise InputVaultError("upload_truncated")
                    if len(block) > content_length - total:
                        raise InputVaultError("upload_length_mismatch")
                    total += len(block)
                    hasher.update(block)
                    view = memoryview(block)
                    while view:
                        written = os.write(fd, view)
                        if written <= 0:
                            raise OSError("short write")
                        view = view[written:]
                # Read one byte beyond the declared body to reject extra bytes.
                extra = stream.read(1)
                if extra != b"":
                    raise InputVaultError("upload_length_mismatch")
                if total != frozen["sizeBytes"] or hasher.hexdigest() != frozen["sha256"]:
                    raise InputVaultError("upload_hash_mismatch")
                os.fsync(fd)
                os.fchmod(fd, 0o400)
                published = os.fstat(fd)
                self._require_private_regular(published, nlink=1)
                if published.st_size != content_length or stat.S_IMODE(published.st_mode) != 0o400:
                    raise InputVaultError("upload_publish_invalid")
                os.fsync(directory_fd)
            finally:
                if fd >= 0:
                    os.close(fd)
                    fd = -1
                os.close(directory_fd)
            self._mark_complete(receipt_id)
            return {"receiptId": receipt_id, "identityDigest": digest}
        except BaseException:
            if fd >= 0:
                try:
                    os.close(fd)
                except OSError:
                    pass
            # Keep the reservation and any partial file: disk use is uncertain.
            raise

    def resolve(self, snapshot: Mapping[str, object], receipts: Sequence[Mapping[str, object]]) -> dict[str, tuple[Path, str]]:
        """Verify a whole frozen snapshot and return SessionConfig-approved inputs."""
        if not isinstance(snapshot, Mapping) or set(snapshot) != SNAPSHOT_FIELDS:
            raise InputVaultError("snapshot_invalid")
        context = {key: snapshot[key] for key in ("runId", "revision", "inputHash", "ownerId", "projectId")}
        self._validate_context(context)
        inputs = snapshot["inputs"]
        if not isinstance(inputs, (list, tuple)) or len(inputs) > self.max_files_per_run:
            raise InputVaultError("snapshot_inputs_invalid")
        if not isinstance(receipts, (list, tuple)):
            raise InputVaultError("receipts_invalid")
        if len(receipts) != len(inputs):
            raise InputVaultError("receipt_set_mismatch")
        identities: list[dict[str, object]] = []
        for raw in inputs:
            identity = self._validate_identity(raw)
            if any(identity[key] != context[key] for key in context):
                raise InputVaultError("snapshot_context_mismatch")
            identities.append(identity)
        if sum(item["sizeBytes"] for item in identities) > self.max_run_bytes:
            raise InputVaultError("snapshot_quota_exceeded")
        file_ids = [item["fileId"] for item in identities]
        if len(set(file_ids)) != len(file_ids):
            raise InputVaultError("snapshot_duplicate_file")

        receipt_map: dict[str, str] = {}
        for receipt in receipts:
            if not isinstance(receipt, Mapping) or set(receipt) != {"receiptId", "identityDigest"}:
                raise InputVaultError("receipt_invalid")
            rid, digest = receipt.get("receiptId"), receipt.get("identityDigest")
            try:
                canonical_rid = str(uuid.UUID(str(rid)))
            except (ValueError, TypeError, AttributeError):
                raise InputVaultError("receipt_invalid") from None
            if canonical_rid != rid or not isinstance(digest, str) or not _HEX_256.fullmatch(digest):
                raise InputVaultError("receipt_invalid")
            if digest in receipt_map:
                raise InputVaultError("receipt_duplicate")
            receipt_map[digest] = canonical_rid

        result: dict[str, tuple[Path, str]] = {}
        for identity in identities:
            digest = self._identity_digest(identity)
            receipt_id = receipt_map.get(digest)
            if receipt_id is None:
                raise InputVaultError("receipt_set_mismatch")
            row = self._get_complete(receipt_id, digest, identity)
            object_name = row["object_name"]
            if not isinstance(object_name, str) or not re.fullmatch(r"[0-9a-f-]{36}", object_name):
                raise InputVaultError("vault_object_invalid")
            path = self.objects / object_name
            self._verify_object(object_name, identity["sizeBytes"], identity["sha256"])
            result["f_" + str(identity["fileId"])] = (path, str(identity["sha256"]))
        if set(receipt_map) != {self._identity_digest(item) for item in identities}:
            raise InputVaultError("receipt_set_mismatch")
        return result

    def _prepare_root(self) -> None:
        try:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
            info = self.root.lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
                raise InputVaultError("vault_root_invalid")
            self._require_owner(info)
            if os.name == "posix":
                os.chmod(self.root, 0o700)
        except InputVaultError:
            raise
        except OSError:
            raise InputVaultError("vault_root_unavailable") from None

    def _ensure_private_directory(self, path: Path) -> None:
        try:
            path.mkdir(mode=0o700, exist_ok=True)
            info = path.lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
                raise InputVaultError("vault_directory_invalid")
            self._require_owner(info)
            if os.name == "posix":
                os.chmod(path, 0o700)
        except InputVaultError:
            raise
        except OSError:
            raise InputVaultError("vault_directory_unavailable") from None

    def _ensure_database(self) -> None:
        try:
            if self.db_path.exists() or self.db_path.is_symlink():
                info = self.db_path.lstat()
                if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
                    raise InputVaultError("vault_database_invalid")
                self._require_owner(info)
            else:
                fd = os.open(self.db_path, os.O_CREAT | os.O_EXCL | os.O_RDWR |
                             getattr(os, "O_NOFOLLOW", 0), 0o600)
                os.close(fd)
            if os.name == "posix":
                os.chmod(self.db_path, 0o600)
            with self._database() as db:
                db.execute("""CREATE TABLE IF NOT EXISTS uploads (
                    receipt_id TEXT PRIMARY KEY,
                    identity_digest TEXT NOT NULL UNIQUE,
                    run_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    input_hash TEXT NOT NULL,
                    owner_id TEXT NOT NULL,
                    project_id TEXT NOT NULL,
                    file_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    object_name TEXT NOT NULL UNIQUE,
                    state TEXT NOT NULL CHECK(state IN ('reserved','complete'))
                )""")
                db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS vault_context_file
                    ON uploads(run_id,revision,input_hash,owner_id,project_id,file_id)""")
        except InputVaultError:
            raise
        except (OSError, sqlite3.Error):
            raise InputVaultError("vault_database_unavailable") from None

    def _connect(self) -> sqlite3.Connection:
        try:
            info = self.db_path.lstat()
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
                raise InputVaultError("vault_database_invalid")
            self._require_owner(info)
            if os.name == "posix" and stat.S_IMODE(info.st_mode) != 0o600:
                raise InputVaultError("vault_database_permissions_invalid")
        except InputVaultError:
            raise
        except OSError:
            raise InputVaultError("vault_database_unavailable") from None
        db = sqlite3.connect(self.db_path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        return db

    @contextmanager
    def _database(self):
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def _reserve(self, identity: dict[str, object], digest: str, receipt_id: str, object_name: str) -> None:
        try:
            with self._database() as db:
                old = db.execute("SELECT * FROM uploads WHERE identity_digest=?", (digest,)).fetchone()
                if old is not None:
                    if not self._row_matches(old, identity):
                        raise InputVaultError("upload_identity_conflict")
                    if old["state"] == "reserved":
                        raise InputVaultError("upload_incomplete_reservation")
                    # Exact identity is idempotent; bytes are independently rechecked.
                    self._verify_object(old["object_name"], identity["sizeBytes"], identity["sha256"])
                    raise _ExistingReceipt({"receiptId": old["receipt_id"], "identityDigest": digest})
                conflicting = db.execute("""SELECT 1 FROM uploads WHERE run_id=? AND revision=? AND input_hash=?
                    AND owner_id=? AND project_id=? AND file_id=?""",
                    (identity["runId"], identity["revision"], identity["inputHash"], identity["ownerId"], identity["projectId"], identity["fileId"])).fetchone()
                if conflicting:
                    raise InputVaultError("upload_identity_conflict")
                run_stats = db.execute("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes),0) AS b FROM uploads WHERE run_id=? AND owner_id=? AND project_id=? AND revision=? AND input_hash=?",
                                       (identity["runId"], identity["ownerId"], identity["projectId"], identity["revision"], identity["inputHash"])).fetchone()
                all_bytes = db.execute("SELECT COALESCE(SUM(size_bytes),0) FROM uploads").fetchone()[0]
                if run_stats["n"] >= self.max_files_per_run or run_stats["b"] + identity["sizeBytes"] > self.max_run_bytes or all_bytes + identity["sizeBytes"] > self.max_total_bytes:
                    raise InputVaultError("upload_quota_exceeded")
                db.execute("INSERT INTO uploads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                    receipt_id, digest, identity["runId"], identity["revision"], identity["inputHash"],
                    identity["ownerId"], identity["projectId"], identity["fileId"], identity["name"],
                    identity["sha256"], identity["sizeBytes"], object_name, "reserved"))
        except _ExistingReceipt as existing:
            raise existing
        except InputVaultError:
            raise
        except sqlite3.Error:
            raise InputVaultError("vault_reservation_failed") from None

    def _mark_complete(self, receipt_id: str) -> None:
        try:
            with self._database() as db:
                cursor = db.execute("UPDATE uploads SET state='complete' WHERE receipt_id=? AND state='reserved'", (receipt_id,))
                if cursor.rowcount != 1:
                    raise InputVaultError("vault_publish_state_invalid")
        except InputVaultError:
            raise
        except sqlite3.Error:
            raise InputVaultError("vault_publish_state_invalid") from None

    def _get_complete(self, receipt_id: str, digest: str, identity: dict[str, object]) -> sqlite3.Row:
        try:
            with self._database() as db:
                row = db.execute("SELECT * FROM uploads WHERE receipt_id=? AND identity_digest=? AND state='complete'", (receipt_id, digest)).fetchone()
        except sqlite3.Error:
            raise InputVaultError("vault_database_unavailable") from None
        if row is None or not self._row_matches(row, identity):
            raise InputVaultError("receipt_not_found")
        return row

    def _verify_object(self, object_name: str, size: int, expected_hash: str) -> None:
        if not re.fullmatch(r"[0-9a-f-]{36}", object_name):
            raise InputVaultError("vault_object_invalid")
        try:
            root_info = self.root.lstat()
            object_dir_info = self.objects.lstat()
            if (stat.S_ISLNK(root_info.st_mode) or not stat.S_ISDIR(root_info.st_mode) or
                    stat.S_ISLNK(object_dir_info.st_mode) or not stat.S_ISDIR(object_dir_info.st_mode) or
                    stat.S_IMODE(root_info.st_mode) != 0o700 or stat.S_IMODE(object_dir_info.st_mode) != 0o700):
                raise InputVaultError("vault_directory_invalid")
            self._require_owner(root_info)
            self._require_owner(object_dir_info)
            dfd = os.open(self.objects, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) |
                          getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0))
            try:
                fd = os.open(object_name, os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) |
                             getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), dir_fd=dfd)
                try:
                    before = os.fstat(fd)
                    self._require_private_regular(before, nlink=1)
                    if before.st_size != size or stat.S_IMODE(before.st_mode) != 0o400:
                        raise InputVaultError("vault_object_tampered")
                    hasher = hashlib.sha256()
                    total = 0
                    while True:
                        block = os.read(fd, _CHUNK_SIZE)
                        if not block:
                            break
                        total += len(block)
                        if total > size:
                            raise InputVaultError("vault_object_tampered")
                        hasher.update(block)
                    after = os.fstat(fd)
                    if ((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) !=
                            (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns) or
                            total != size or hasher.hexdigest() != expected_hash):
                        raise InputVaultError("vault_object_tampered")
                finally:
                    os.close(fd)
            finally:
                os.close(dfd)
        except InputVaultError:
            raise
        except OSError:
            raise InputVaultError("vault_object_unavailable") from None

    def _require_private_regular(self, info: os.stat_result, nlink: int) -> None:
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != nlink:
            raise InputVaultError("vault_object_invalid")
        self._require_owner(info)

    @staticmethod
    def _require_owner(info: os.stat_result) -> None:
        if os.name == "posix" and hasattr(os, "getuid") and info.st_uid != os.getuid():
            raise InputVaultError("vault_ownership_invalid")

    @classmethod
    def _validate_identity(cls, identity: Mapping[str, object]) -> dict[str, object]:
        if not isinstance(identity, Mapping) or set(identity) != IDENTITY_FIELDS:
            raise InputVaultError("input_identity_invalid")
        result = dict(identity)
        cls._validate_context({key: result[key] for key in ("runId", "revision", "inputHash", "ownerId", "projectId")})
        if (not isinstance(result["fileId"], str) or len(result["fileId"]) > 62 or
                not _OPAQUE_ID.fullmatch(result["fileId"])):
            raise InputVaultError("input_identity_invalid")
        name = result["name"]
        if (not isinstance(name, str) or not name or len(name) > 255 or name in {".", ".."} or
                any(ch in name for ch in ("/", "\\", "\x00"))):
            raise InputVaultError("input_identity_invalid")
        if not isinstance(result["sha256"], str) or not _HEX_256.fullmatch(result["sha256"]):
            raise InputVaultError("input_identity_invalid")
        if type(result["sizeBytes"]) is not int or result["sizeBytes"] < 0:
            raise InputVaultError("input_identity_invalid")
        return result

    @staticmethod
    def _validate_context(context: Mapping[str, object]) -> None:
        try:
            run_id = context["runId"]
            canonical = str(uuid.UUID(str(run_id)))
        except (KeyError, ValueError, TypeError, AttributeError):
            raise InputVaultError("input_context_invalid") from None
        if canonical != run_id or type(context.get("revision")) is not int or context["revision"] < 1:
            raise InputVaultError("input_context_invalid")
        if not isinstance(context.get("inputHash"), str) or not _HEX_256.fullmatch(context["inputHash"]):
            raise InputVaultError("input_context_invalid")
        for key in ("ownerId", "projectId"):
            if not isinstance(context.get(key), str) or not _OPAQUE_ID.fullmatch(context[key]):
                raise InputVaultError("input_context_invalid")

    @staticmethod
    def _identity_digest(identity: Mapping[str, object]) -> str:
        encoded = json.dumps(identity, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()

    @staticmethod
    def _row_matches(row: sqlite3.Row, identity: Mapping[str, object]) -> bool:
        return all(row[column] == identity[key] for column, key in (
            ("run_id", "runId"), ("revision", "revision"), ("input_hash", "inputHash"),
            ("owner_id", "ownerId"), ("project_id", "projectId"), ("file_id", "fileId"),
            ("name", "name"), ("sha256", "sha256"), ("size_bytes", "sizeBytes")))


class _ExistingReceipt(Exception):
    """Internal signal for an already-stored exact upload."""

    def __init__(self, receipt: dict[str, str]):
        self.receipt = receipt

