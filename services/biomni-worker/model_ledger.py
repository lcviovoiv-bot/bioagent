"""Durable, conservative reservation ledger for a future model broker.

This module is a storage primitive only. It does not validate provider prices,
tokenizers, or the provenance of a prompt-token ceiling. Its trusted caller
must register an approved rate snapshot and provide a prompt ceiling produced
by a verified tokenizer or verified upper-bound method. Until that integration
exists, production callers must refuse model requests.
"""
from __future__ import annotations

from dataclasses import dataclass
from contextlib import closing, contextmanager
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import threading
from typing import Optional


_GUARDIAN_MODE = object()
_LEGACY_MODE = object()

_MAX_INT = 9_000_000_000_000_000
_MAX_RESPONSE_BYTES = 1_048_576
_TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{40,512}\Z")
_HEX_SHA256 = re.compile(r"[0-9a-f]{64}\Z")


class LedgerError(Exception):
    """Stable public error; never includes capability or provider data."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class _BrokerLease:
    """OS-held ownership; never unlink the lock inode while another process waits."""

    def __init__(self, path: Path):
        self._reader_lock = threading.RLock()
        self._reader_owner = None
        self._reader_depth = 0
        self.fd = None
        fd = None
        try:
            fd = os.open(path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
                         | getattr(os, "O_CLOEXEC", 0), 0o600)
            info = os.fstat(fd)
            current = path.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or stat.S_ISLNK(current.st_mode)
                    or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)
                    or info.st_size > 1):
                raise LedgerError("ledger_private_storage_unavailable")
            if os.name == "posix":
                if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600:
                    raise LedgerError("ledger_private_storage_unavailable")
                import fcntl
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            elif os.name == "nt":
                import msvcrt
                if info.st_size == 0:
                    os.write(fd, b"0")
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                raise LedgerError("ledger_broker_ownership_unavailable")
            self.fd = fd
        except Exception as error:
            if fd is not None:
                os.close(fd)
            if isinstance(error, LedgerError):
                raise
            raise LedgerError("ledger_broker_ownership_unavailable") from None

    def close(self) -> None:
        # Drain read witnesses before releasing the OS ownership lock. A second
        # process cannot acquire this lease while a witness snapshot is active.
        with self._reader_lock:
            if self._reader_depth and self._reader_owner == threading.get_ident():
                raise LedgerError('ledger_broker_reader_active')
            fd, self.fd = self.fd, None
            if fd is not None:
                os.close(fd)

    @contextmanager
    def hold_reader(self):
        with self._reader_lock:
            if self.fd is None:
                raise LedgerError('ledger_broker_ownership_unavailable')
            self._reader_owner = threading.get_ident()
            self._reader_depth += 1
            try:
                yield
            finally:
                self._reader_depth -= 1
                if self._reader_depth == 0:
                    self._reader_owner = None


@dataclass(frozen=True)
class Approval:
    run_id: str
    revision: str
    approved_input_hash: str
    model: str
    rate_version: str
    max_cost_microfen: int
    max_requests: int
    max_prompt_tokens: int
    max_completion_tokens: int
    prompt_validator_id: str
    approved_content_digest: Optional[str] = None


@dataclass(frozen=True)
class RateCard:
    """Trusted immutable snapshot; prices are micro-fen per 1M tokens."""

    model: str
    version: str
    input_microfen_per_million: int
    output_microfen_per_million: int


@dataclass(frozen=True)
class PromptTokenCeiling:
    """Caller-supplied result from a trusted tokenizer/upper-bound service.

    ``source_id`` identifies that validator and ``payload_digest`` binds its
    result to the exact request content. The ledger checks the binding and
    limits; it cannot independently establish that source_id is trustworthy.
    """

    tokens: int
    source_id: str
    payload_digest: str


@dataclass(frozen=True)
class Usage:
    prompt_tokens: int
    completion_tokens: int


@dataclass(frozen=True)
class Reservation:
    request_id: str
    status: str
    reserved_cost_microfen: int
    cached_response: Optional[bytes] = None
    response_sha256: Optional[str] = None
    # A one-shot right to perform provider I/O. True only for the transaction
    # that inserted this reservation; every replay/cache lookup is False.
    is_new: bool = False


def _integer(value: object, name: str, *, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum or value > _MAX_INT:
        raise LedgerError("ledger_input_invalid")
    return value


def _text(value: object, *, maximum: int = 256) -> str:
    if not isinstance(value, str) or not value or len(value) > maximum or any(ord(c) < 33 or ord(c) > 126 for c in value):
        raise LedgerError("ledger_input_invalid")
    return value


def _digest(value: object) -> str:
    if not isinstance(value, str) or not _HEX_SHA256.fullmatch(value):
        raise LedgerError("ledger_input_invalid")
    return value


def _ceil_per_million(tokens: int, rate: int) -> int:
    # Python integers do not overflow; each input is separately range-limited.
    return (tokens * rate + 999_999) // 1_000_000


def _validate_approval(approval: Approval, rate: RateCard) -> None:
    _text(approval.run_id); _text(approval.revision); _digest(approval.approved_input_hash)
    if approval.approved_content_digest is not None:
        _digest(approval.approved_content_digest)
    _text(approval.model, maximum=128); _text(approval.rate_version, maximum=128)
    _text(approval.prompt_validator_id, maximum=128)
    _text(rate.model, maximum=128); _text(rate.version, maximum=128)
    for name in ("max_cost_microfen", "max_requests", "max_prompt_tokens", "max_completion_tokens"):
        _integer(getattr(approval, name), name, minimum=1)
    _integer(rate.input_microfen_per_million, "input_rate")
    _integer(rate.output_microfen_per_million, "output_rate")
    if approval.model != rate.model or approval.rate_version != rate.version:
        raise LedgerError("ledger_rate_scope_mismatch")


_BASE_SCHEMA = """
                    CREATE TABLE IF NOT EXISTS approvals (
                        run_id TEXT NOT NULL,
                        revision TEXT NOT NULL,
                        approved_input_hash TEXT NOT NULL,
                        model TEXT NOT NULL,
                        rate_version TEXT NOT NULL,
                        input_rate INTEGER NOT NULL,
                        output_rate INTEGER NOT NULL,
                        max_cost INTEGER NOT NULL,
                        max_requests INTEGER NOT NULL,
                        max_prompt INTEGER NOT NULL,
                        max_completion INTEGER NOT NULL,
                        capability_hash TEXT NOT NULL,
                        request_count INTEGER NOT NULL DEFAULT 0,
                        committed_cost INTEGER NOT NULL DEFAULT 0,
                        reserved_cost INTEGER NOT NULL DEFAULT 0,
                        blocked INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        prompt_validator_id TEXT NOT NULL,
                        PRIMARY KEY (run_id),
                        UNIQUE (run_id, revision)
                    );
                    CREATE TABLE IF NOT EXISTS approval_content_digests (
                        run_id TEXT PRIMARY KEY,
                        revision TEXT NOT NULL,
                        content_digest TEXT NOT NULL,
                        FOREIGN KEY (run_id, revision) REFERENCES approvals(run_id, revision)
                    );
                    CREATE TABLE IF NOT EXISTS calls (
                        run_id TEXT NOT NULL,
                        revision TEXT NOT NULL,
                        request_id TEXT NOT NULL,
                        payload_digest TEXT NOT NULL,
                        prompt_ceiling INTEGER NOT NULL,
                        completion_limit INTEGER NOT NULL,
                        reserved_cost INTEGER NOT NULL,
                        status TEXT NOT NULL,
                        prompt_usage INTEGER,
                        completion_usage INTEGER,
                        actual_cost INTEGER,
                        response BLOB,
                        response_sha256 TEXT,
                        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        PRIMARY KEY (run_id, revision, request_id),
                        FOREIGN KEY (run_id, revision) REFERENCES approvals(run_id, revision)
                    );
                    CREATE TABLE IF NOT EXISTS closed_runs (
                        run_id TEXT PRIMARY KEY,
                        revision TEXT NOT NULL,
                        closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                    CREATE TABLE IF NOT EXISTS revoked_capabilities (
                        run_id TEXT PRIMARY KEY, revision TEXT NOT NULL,
                        revoked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        FOREIGN KEY (run_id, revision) REFERENCES approvals(run_id, revision)
                    );
                    CREATE TABLE IF NOT EXISTS control_issuance (
                        run_id TEXT PRIMARY KEY,
                        capability TEXT NOT NULL,
                        FOREIGN KEY (run_id) REFERENCES approvals(run_id)
                    );
"""


class ModelLedger:
    """SQLite-backed per-run quota and one-shot request ledger.

    The database's parent directory must already exist and be private (0700)
    and owned by this account on POSIX. Database files are created 0600 and
    symlinks, hard links, wrong owners, and permissive modes are rejected.
    Non-POSIX mode checks are best-effort; production must run on POSIX with
    the private-directory guarantees enforced.
    """

    def __init__(self, path: os.PathLike[str] | str):
        self._storage_mode = _LEGACY_MODE
        self.path = Path(path).absolute()
        self._lock = threading.RLock()
        self._expected_ledger_instance = None
        self._file_identity = None
        self._guardian_broker_lease = None
        self._check_parent()
        self._ensure_db_file()
        self._initialize()

    @staticmethod
    def _schema_digest(db):
        rows=db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type,name").fetchall()
        return hashlib.sha256(json.dumps(rows,separators=(',',':'),ensure_ascii=True).encode('ascii')).hexdigest()

    @classmethod
    def create_guardian(cls, path):
        """Explicit fresh provisioning only; no old file, migration or reset."""
        obj=cls.__new__(cls)
        obj._storage_mode = _GUARDIAN_MODE
        obj.path=Path(path).absolute();obj._lock=threading.RLock()
        obj._expected_ledger_instance=None;obj._file_identity=None;obj._guardian_broker_lease=None
        obj._check_parent()
        try:
            fd=os.open(obj.path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|getattr(os,'O_NOFOLLOW',0),0o600)
            try:
                info=os.fstat(fd);obj._file_identity=(info.st_dev,info.st_ino)
            finally:os.close(fd)
        except OSError:
            raise LedgerError('ledger_fresh_storage_required') from None
        # Failure deliberately leaves the incomplete file for audited recovery.
        # No legacy initializer is called and all schema+identity commit together.
        from a1_model_registration import LEDGER_SCHEMA_ID
        instance=secrets.token_hex(32)
        with closing(obj._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                for statement in _BASE_SCHEMA.split(';'):
                    if statement.strip():db.execute(statement)
                db.execute('''CREATE TABLE guardian_identity (
                    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                    instance_id TEXT NOT NULL CHECK(length(instance_id)=64),
                    schema_id TEXT NOT NULL, schema_digest TEXT NOT NULL CHECK(length(schema_digest)=64))''')
                db.execute('''CREATE TABLE guardian_registrations (
                    run_id TEXT PRIMARY KEY, revision TEXT NOT NULL,
                    binding_json TEXT NOT NULL, metadata_json TEXT NOT NULL,
                    registration_digest TEXT NOT NULL CHECK(length(registration_digest)=64),
                    FOREIGN KEY(run_id,revision) REFERENCES approvals(run_id,revision))''')
                for table,key in (('guardian_identity','singleton'),('guardian_registrations','run_id')):
                    for action in ('UPDATE','DELETE'):
                        db.execute(f"CREATE TRIGGER {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'guardian_immutable'); END")
                    db.execute(f"CREATE TRIGGER {table}_no_replace BEFORE INSERT ON {table} WHEN EXISTS(SELECT 1 FROM {table} WHERE {key}=NEW.{key}) BEGIN SELECT RAISE(ABORT,'guardian_immutable'); END")
                schema_digest=cls._schema_digest(db)
                db.execute('INSERT INTO guardian_identity VALUES(1,?,?,?)',(instance,LEDGER_SCHEMA_ID,schema_digest))
                db.commit()
            except (sqlite3.Error,OSError):
                db.rollback();raise LedgerError('ledger_storage_unavailable') from None
        obj._expected_ledger_instance=instance
        return obj

    @classmethod
    def open_guardian(cls,path,expected_instance_id):
        """Expected identity comes from trusted registration backing, never this DB."""
        _digest(expected_instance_id)
        obj=cls.__new__(cls)
        obj._storage_mode = _GUARDIAN_MODE
        obj.path=Path(path).absolute();obj._lock=threading.RLock()
        obj._expected_ledger_instance=expected_instance_id;obj._guardian_broker_lease=None
        obj._check_parent()
        try:
            info=obj.path.lstat();obj._file_identity=(info.st_dev,info.st_ino)
        except OSError:raise LedgerError('ledger_identity_unavailable') from None
        with closing(obj._connect()):pass
        return obj

    def _verify_guardian_identity(self,db):
        from a1_model_registration import LEDGER_SCHEMA_ID
        try:
            rows=db.execute('SELECT singleton,instance_id,schema_id,schema_digest FROM guardian_identity').fetchall()
            if (len(rows)!=1 or rows[0][:3]!=(1,self._expected_ledger_instance,LEDGER_SCHEMA_ID)
                    or rows[0][3]!=self._schema_digest(db)):
                raise LedgerError('ledger_identity_mismatch')
        except sqlite3.Error:raise LedgerError('ledger_identity_unavailable') from None

    def guardian_identity(self):
        if self._expected_ledger_instance is None:raise LedgerError('ledger_identity_unavailable')
        with closing(self._connect()) as db:
            row=db.execute('SELECT instance_id,schema_id,schema_digest FROM guardian_identity WHERE singleton=1').fetchone()
        return dict(zip(('ledgerInstanceId','ledgerSchemaId','ledgerSchemaDigest'),row))

    def _require_guardian_lease(self):
        if self._storage_mode is _GUARDIAN_MODE and (
                self._guardian_broker_lease is None or self._guardian_broker_lease.fd is None):
            raise LedgerError('ledger_broker_ownership_unavailable')

    @contextmanager
    def guardian_witness_connection(self):
        """Read-only verified snapshot holding the same OS lease through close.

        Only guardian-opened objects are accepted; this never creates storage,
        mutates a row, opens another billing ledger, or returns credentials.
        """
        if self._expected_ledger_instance is None:
            raise LedgerError('ledger_identity_unavailable')
        with self._lock:
            lease = self._guardian_broker_lease
            if lease is None:
                raise LedgerError('ledger_broker_ownership_unavailable')
            with lease.hold_reader(), closing(self._connect()) as db:
                db.execute('PRAGMA query_only=ON')
                db.execute('BEGIN')
                self._verify_guardian_identity(db)
                try:
                    yield db
                finally:
                    db.rollback()

    def register_guardian(self,approval,rate,binding,context_registry_digest,provider_profile_digest):
        """Persist an exact public authority binding; never another quota ledger."""
        self._require_guardian_lease()
        if self._expected_ledger_instance is None:raise LedgerError('ledger_identity_unavailable')
        _validate_approval(approval,rate)
        from a1_model_registration import binding_digest,registration_digest,canonical,LEDGER_SCHEMA_ID
        try:
            bound=binding_digest(binding)
            if (binding['runId']!=approval.run_id or str(binding['revision'])!=approval.revision
                    or binding['approvedContentDigest']!=approval.approved_content_digest):
                raise ValueError()
            metadata={'schema':1,'ledgerSchemaId':LEDGER_SCHEMA_ID,'ledgerInstanceId':self._expected_ledger_instance,
                      'bindingDigest':bound,'modelPolicyHash':binding['modelPolicyHash'],
                      'approvedContentDigest':approval.approved_content_digest,
                      'contextRegistryDigest':context_registry_digest,'providerProfileDigest':provider_profile_digest}
            digest=registration_digest(metadata)
            binding_json=canonical(binding).decode('utf-8');metadata_json=canonical(metadata).decode('utf-8')
        except (ValueError,TypeError,UnicodeError):raise LedgerError('ledger_registration_invalid') from None
        expected=(approval.revision,approval.approved_input_hash,approval.model,approval.rate_version,
                  rate.input_microfen_per_million,rate.output_microfen_per_million,approval.max_cost_microfen,
                  approval.max_requests,approval.max_prompt_tokens,approval.max_completion_tokens,approval.prompt_validator_id)
        with self._lock,closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                row=db.execute('''SELECT revision,approved_input_hash,model,rate_version,input_rate,output_rate,
                    max_cost,max_requests,max_prompt,max_completion,prompt_validator_id FROM approvals WHERE run_id=?''',(approval.run_id,)).fetchone()
                if row!=expected or self._content_digest(db,approval.run_id,approval.revision)!=approval.approved_content_digest:
                    raise LedgerError('ledger_approval_mismatch')
                if db.execute('SELECT 1 FROM revoked_capabilities WHERE run_id=?',(approval.run_id,)).fetchone():
                    raise LedgerError('ledger_capability_invalid')
                prior=db.execute('SELECT revision,binding_json,metadata_json,registration_digest FROM guardian_registrations WHERE run_id=?',(approval.run_id,)).fetchone()
                values=(approval.revision,binding_json,metadata_json,digest)
                if prior is not None and prior!=values:raise LedgerError('ledger_registration_immutable')
                if prior is None:
                    if db.execute('SELECT 1 FROM closed_runs WHERE run_id=?',(approval.run_id,)).fetchone():raise LedgerError('ledger_run_closed')
                    db.execute('INSERT INTO guardian_registrations VALUES(?,?,?,?,?)',(approval.run_id,)+values)
                db.commit()
                return {**metadata,'registrationDigest':digest}
            except LedgerError:db.rollback();raise
            except sqlite3.Error:db.rollback();raise LedgerError('ledger_storage_unavailable') from None

    def seal_new_reservations_controller(self,run_id,revision):
        """Durable pre-drain barrier; retain issuance and every outstanding quote."""
        _text(run_id);_text(revision)
        with self._lock,closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                if db.execute('SELECT 1 FROM approvals WHERE run_id=? AND revision=?',(run_id,revision)).fetchone() is None:
                    raise LedgerError('ledger_approval_missing')
                db.execute('INSERT OR IGNORE INTO closed_runs(run_id,revision) VALUES(?,?)',(run_id,revision))
                db.commit()
            except LedgerError:db.rollback();raise
            except sqlite3.Error:db.rollback();raise LedgerError('ledger_storage_unavailable') from None

    def guardian_registration_controller(self,run_id,revision):
        """Authenticated backing seam for trusted reconciliation; no issuance/send."""
        _text(run_id);_text(revision)
        if self._expected_ledger_instance is None:raise LedgerError('ledger_identity_unavailable')
        from a1_model_registration import binding_digest,registration_digest
        with self._lock,closing(self._connect()) as db:
            row=db.execute('SELECT binding_json,metadata_json,registration_digest FROM guardian_registrations WHERE run_id=? AND revision=?',(run_id,revision)).fetchone()
        if row is None:raise LedgerError('ledger_registration_missing')
        try:
            binding=json.loads(row[0]);metadata=json.loads(row[1])
            if (binding['runId']!=run_id or str(binding['revision'])!=revision
                    or metadata['bindingDigest']!=binding_digest(binding)
                    or metadata['ledgerInstanceId']!=self._expected_ledger_instance
                    or registration_digest(metadata)!=row[2]):raise ValueError()
        except (ValueError,TypeError,KeyError):raise LedgerError('ledger_registration_invalid') from None
        return {**metadata,'registrationDigest':row[2]}

    def _check_parent(self) -> None:
        parent = self.path.parent
        try:
            info = parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode):
                raise LedgerError("ledger_private_storage_unavailable")
            if os.name == "posix":
                if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                    raise LedgerError("ledger_private_storage_unavailable")
        except LedgerError:
            raise
        except OSError:
            raise LedgerError("ledger_private_storage_unavailable") from None

    def _ensure_db_file(self) -> None:
        try:
            info = self.path.lstat()
        except FileNotFoundError:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0), 0o600)
                os.close(fd)
                info = self.path.lstat()
            except OSError:
                raise LedgerError("ledger_private_storage_unavailable") from None
        except OSError:
            raise LedgerError("ledger_private_storage_unavailable") from None
        if not stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode):
            raise LedgerError("ledger_private_storage_unavailable")
        if os.name == "posix" and (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
            raise LedgerError("ledger_private_storage_unavailable")

    @staticmethod
    def _reject_guardian_schema_for_legacy(db):
        # Even incomplete/empty guardian metadata is never a legacy database.
        # Check every connection, before initializer DDL or other mutations.
        rows = db.execute("SELECT name,tbl_name,sql FROM sqlite_master").fetchall()
        if any(any("guardian_" in str(value).lower() for value in row if value is not None)
               for row in rows):
            raise LedgerError("ledger_guardian_open_required")

    def _connect(self) -> sqlite3.Connection:
        self._check_parent()
        if self._file_identity is not None:
            try:
                info=self.path.lstat()
                if (info.st_dev,info.st_ino)!=self._file_identity:raise LedgerError('ledger_identity_mismatch')
            except OSError:raise LedgerError('ledger_identity_unavailable') from None
        self._ensure_db_file()
        try:
            db = sqlite3.connect(str(self.path), timeout=30, isolation_level=None)
            try:
                if self._storage_mode is _LEGACY_MODE:
                    self._reject_guardian_schema_for_legacy(db)
                elif self._storage_mode is not _GUARDIAN_MODE:
                    raise LedgerError("ledger_identity_unavailable")
            except BaseException:
                db.close()
                raise
            db.execute("PRAGMA busy_timeout=30000")
            db.execute("PRAGMA synchronous=FULL")
            if self._expected_ledger_instance is not None:
                try:self._verify_guardian_identity(db)
                except BaseException:db.close();raise
            return db
        except (sqlite3.Error, OSError):
            raise LedgerError("ledger_storage_unavailable") from None

    def _initialize(self) -> None:
        with closing(self._connect()) as db:
            try:
                db.execute("PRAGMA journal_mode=DELETE")
                db.executescript(_BASE_SCHEMA)
            except sqlite3.Error:
                raise LedgerError("ledger_storage_unavailable") from None
        self._ensure_db_file()

    def register_approval(self, approval: Approval, rate: RateCard) -> str:
        """Register immutable trusted control-plane approval; return bearer capability once."""
        _validate_approval(approval, rate)
        token = secrets.token_urlsafe(48)
        token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                # One immutable approval per run prevents a new revision from
                # resetting request or cost caps under the same run identity.
                existing = db.execute("SELECT 1 FROM approvals WHERE run_id=?", (approval.run_id,)).fetchone()
                if existing:
                    db.rollback()
                    raise LedgerError("ledger_approval_immutable")
                db.execute("""INSERT INTO approvals
                    (run_id,revision,approved_input_hash,model,rate_version,input_rate,output_rate,
                     max_cost,max_requests,max_prompt,max_completion,capability_hash,prompt_validator_id)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""", (
                    approval.run_id, approval.revision, approval.approved_input_hash, approval.model,
                    approval.rate_version, rate.input_microfen_per_million, rate.output_microfen_per_million,
                    approval.max_cost_microfen, approval.max_requests, approval.max_prompt_tokens,
                    approval.max_completion_tokens, token_hash, approval.prompt_validator_id))
                if approval.approved_content_digest is not None:
                    db.execute("INSERT INTO approval_content_digests VALUES (?,?,?)",
                               (approval.run_id, approval.revision, approval.approved_content_digest))
                db.commit()
                return token
            except LedgerError:
                raise
            except sqlite3.Error:
                db.rollback()
                raise LedgerError("ledger_storage_unavailable") from None

    def issue_control_approval(self, approval: Approval, rate: RateCard) -> str:
        """Trusted control plane only: atomically issue or recover a run capability.

        The database contains bearer secrets and must be inaccessible to run
        processes. Never expose this method through the run-facing broker API.
        """
        self._require_guardian_lease()
        _validate_approval(approval, rate)
        expected = (approval.run_id, approval.revision, approval.approved_input_hash,
                    approval.model, approval.rate_version, rate.input_microfen_per_million,
                    rate.output_microfen_per_million, approval.max_cost_microfen,
                    approval.max_requests, approval.max_prompt_tokens,
                    approval.max_completion_tokens, approval.prompt_validator_id)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("""SELECT run_id,revision,approved_input_hash,model,rate_version,
                    input_rate,output_rate,max_cost,max_requests,max_prompt,max_completion,
                    prompt_validator_id,capability_hash FROM approvals WHERE run_id=?""",
                    (approval.run_id,)).fetchone()
                if row:
                    if db.execute("SELECT 1 FROM revoked_capabilities WHERE run_id=?", (approval.run_id,)).fetchone():
                        raise LedgerError("ledger_capability_invalid")
                    secret = db.execute("SELECT capability FROM control_issuance WHERE run_id=?",
                                        (approval.run_id,)).fetchone()
                    content_digest = self._content_digest(db, approval.run_id, row[1])
                    if (row[:12] != expected or content_digest != approval.approved_content_digest or not secret or
                            not hmac.compare_digest(row[12], hashlib.sha256(secret[0].encode('ascii')).hexdigest())):
                        raise LedgerError("ledger_approval_immutable")
                    db.commit()
                    return secret[0]
                token = secrets.token_urlsafe(48)
                digest = hashlib.sha256(token.encode('ascii')).hexdigest()
                db.execute("""INSERT INTO approvals (run_id,revision,approved_input_hash,model,rate_version,
                    input_rate,output_rate,max_cost,max_requests,max_prompt,max_completion,
                    prompt_validator_id,capability_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""", expected + (digest,))
                if approval.approved_content_digest is not None:
                    db.execute("INSERT INTO approval_content_digests VALUES (?,?,?)",
                               (approval.run_id, approval.revision, approval.approved_content_digest))
                db.execute("INSERT INTO control_issuance(run_id,capability) VALUES (?,?)", (approval.run_id, token))
                db.commit()
                return token
            except LedgerError:
                db.rollback()
                raise
            except (sqlite3.Error, OSError, UnicodeError):
                db.rollback()
                raise LedgerError("ledger_storage_unavailable") from None

    def revoke_capability_controller(self, run_id: str, revision: str) -> None:
        """Permanently revoke; already reserved provider I/O may still complete.

        Revocation cannot cancel a sent request or release its held quote.
        The trusted caller must authenticate the controller.
        """
        _text(run_id); _text(revision)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM approvals WHERE run_id=? AND revision=?",
                              (run_id, revision)).fetchone() is None:
                    raise LedgerError("ledger_approval_missing")
                db.execute("INSERT OR IGNORE INTO revoked_capabilities(run_id,revision) VALUES (?,?)",
                           (run_id, revision))
                db.execute("DELETE FROM control_issuance WHERE run_id=?", (run_id,))
                db.commit()
            except LedgerError:
                db.rollback(); raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError("ledger_storage_unavailable") from None

    def acquire_broker_lease(self) -> _BrokerLease:
        """Recover only after exclusive ownership, held until all HTTP work ends."""
        self._check_parent()
        self._ensure_db_file()
        lease = _BrokerLease(self.path.with_name(self.path.name + ".broker.lock"))
        if self._expected_ledger_instance is not None:self._guardian_broker_lease=lease
        try:
            lease.recovered_calls = self.recover_interrupted_calls()
        except Exception:
            lease.close()
            raise
        return lease

    def authorize(self, run_id: str, revision: str, capability: str) -> None:
        """Check the bound scope before parsing/tokenizing an HTTP request."""
        _text(run_id); _text(revision)
        try:
            with closing(self._connect()) as db:
                self._authorized_approval(db, run_id, revision, capability)
        except sqlite3.Error:
            raise LedgerError("ledger_storage_unavailable") from None

    @staticmethod
    def _content_digest(db: sqlite3.Connection, run_id: str, revision: str) -> Optional[str]:
        row = db.execute("SELECT content_digest FROM approval_content_digests WHERE run_id=? AND revision=?",
                         (run_id, revision)).fetchone()
        return _digest(row[0]) if row else None

    def validate_registered_approval(self, approval: Approval) -> None:
        """Do not let a wrapper substitute another model/rate/budget for a row."""
        if not isinstance(approval, Approval):
            raise LedgerError("ledger_approval_mismatch")
        try:
            with closing(self._connect()) as db:
                db.execute("BEGIN")
                row = db.execute("""SELECT run_id,revision,approved_input_hash,model,rate_version,
                    max_cost,max_requests,max_prompt,max_completion,prompt_validator_id
                    FROM approvals WHERE run_id=? AND revision=?""",
                                 (approval.run_id, approval.revision)).fetchone()
                content_digest = self._content_digest(db, approval.run_id, approval.revision)
                db.commit()
            expected = (approval.run_id, approval.revision, approval.approved_input_hash,
                        approval.model, approval.rate_version, approval.max_cost_microfen,
                        approval.max_requests, approval.max_prompt_tokens,
                        approval.max_completion_tokens, approval.prompt_validator_id)
            if row is None or tuple(row) != expected or content_digest != approval.approved_content_digest:
                raise LedgerError("ledger_approval_mismatch")
        except sqlite3.Error:
            raise LedgerError("ledger_storage_unavailable") from None

    def recover_interrupted_calls(self) -> int:
        """Fail closed at single-broker startup: convert prior reservations to unknown.

        The broker must call this once before accepting work after a restart.
        It must not be called by a second live broker sharing the same database.
        """
        self._require_guardian_lease()
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                rows = db.execute("SELECT DISTINCT run_id,revision FROM calls WHERE status='reserved'").fetchall()
                changed = db.execute("UPDATE calls SET status='unknown',updated_at=CURRENT_TIMESTAMP WHERE status='reserved'").rowcount
                for run_id, revision in rows:
                    db.execute("UPDATE approvals SET blocked=1 WHERE run_id=? AND revision=?", (run_id, revision))
                db.commit()
                return changed
            except sqlite3.Error:
                db.rollback(); raise LedgerError("ledger_storage_unavailable") from None

    def authorized_approval(self, run_id: str, revision: str, capability: str) -> Approval:
        """Rehydrate the immutable approval without disclosing its capability hash."""
        _text(run_id); _text(revision)
        with closing(self._connect()) as db:
            try:
                db.execute("BEGIN")
                row = self._authorized_approval(db, run_id, revision, capability)
                content_digest = self._content_digest(db, run_id, revision)
                db.commit()
            except sqlite3.Error:
                raise LedgerError('ledger_storage_unavailable') from None
        return Approval(row[0], row[1], row[2], row[3], row[4], row[7], row[8], row[9], row[10], row[17], content_digest)

    def close_run(self, run_id: str, revision: str, capability: str) -> None:
        """Trusted controller seals future spending after terminating its run.

        Unknown calls stay held. Closing does not settle/refund the app wallet.
        Settled response replays remain available after closure.
        """
        _text(run_id); _text(revision)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                self._authorized_approval(db, run_id, revision, capability)
                if db.execute("SELECT 1 FROM calls WHERE run_id=? AND status='reserved'", (run_id,)).fetchone():
                    raise LedgerError('ledger_run_unresolved')
                db.execute('INSERT OR IGNORE INTO closed_runs(run_id,revision) VALUES (?,?)', (run_id, revision))
                db.commit()
            except LedgerError:
                db.rollback(); raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError('ledger_storage_unavailable') from None

    def close_run_controller(self, run_id: str, revision: str) -> None:
        """Trusted controller seals future spending without a run capability.

        The controller already proved its own authority over the transport; the
        approval row must still exist, and outstanding reservations still keep
        the run unresolved. Closing twice is a no-op.
        """
        _text(run_id); _text(revision)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                if db.execute('SELECT 1 FROM approvals WHERE run_id=? AND revision=?',
                              (run_id, revision)).fetchone() is None:
                    raise LedgerError('ledger_approval_missing')
                if db.execute("SELECT 1 FROM calls WHERE run_id=? AND status='reserved'", (run_id,)).fetchone():
                    raise LedgerError('ledger_run_unresolved')
                db.execute('INSERT OR IGNORE INTO closed_runs(run_id,revision) VALUES (?,?)', (run_id, revision))
                db.commit()
            except LedgerError:
                db.rollback(); raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError('ledger_storage_unavailable') from None

    def usage_summary_controller(self, run_id: str, revision: str) -> dict:
        """Controller-side cost snapshot without a run capability.

        Same conservative basis as `usage_receipt`, but only the totals a
        reconciliation pass needs; prompts and response text never appear.
        """
        _text(run_id); _text(revision)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute('BEGIN')
                row = db.execute('''SELECT model,rate_version,max_cost FROM approvals
                    WHERE run_id=? AND revision=?''', (run_id, revision)).fetchone()
                if row is None:
                    raise LedgerError('ledger_approval_missing')
                calls = db.execute('''SELECT status,actual_cost,reserved_cost FROM calls
                    WHERE run_id=? AND revision=?''', (run_id, revision)).fetchall()
                closed = db.execute('SELECT 1 FROM closed_runs WHERE run_id=? AND revision=?',
                                    (run_id, revision)).fetchone() is not None
                db.commit()
            except LedgerError:
                raise
            except sqlite3.Error:
                raise LedgerError('ledger_storage_unavailable') from None
        settled = [call for call in calls if call[0] == 'settled']
        committed = sum(int(call[1] or 0) for call in settled)
        reserved = sum(int(call[2] or 0) for call in calls if call[0] != 'settled')
        return {
            'schema': 1, 'runId': run_id, 'revision': revision, 'model': row[0],
            'rateVersion': row[1], 'costBasis': 'approved-conservative-rate',
            'maxCostMicrofen': int(row[2]), 'committedCostMicrofen': committed,
            'reservedCostMicrofen': reserved, 'calls': len(calls),
            'runClosed': closed,
            'reconciliationReady': closed and len(settled) == len(calls),
        }

    def usage_receipt(self, run_id: str, revision: str, capability: str, *, schema: int = 1) -> dict:
        """Return an authenticated consistent snapshot, never prompts or cached text.

        Costs use the approved conservative rate, not a provider invoice. Unknown
        reservations remain held and prevent a terminal reconciliation claim.
        """
        _text(run_id); _text(revision)
        if type(schema) is not int or schema not in (1, 2):
            raise LedgerError('ledger_input_invalid')
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute('BEGIN')
                row = self._authorized_approval(db, run_id, revision, capability)
                content_digest = self._content_digest(db, run_id, revision) if schema == 2 else None
                if schema == 2 and content_digest is None:
                    raise LedgerError('ledger_approval_mismatch')
                calls = db.execute('''SELECT request_id,payload_digest,status,prompt_usage,
                    completion_usage,actual_cost,reserved_cost,response_sha256
                    FROM calls WHERE run_id=? AND revision=? ORDER BY request_id''', (run_id, revision)).fetchall()
                closed = db.execute('SELECT 1 FROM closed_runs WHERE run_id=? AND revision=?', (run_id, revision)).fetchone() is not None
                db.commit()
            except LedgerError:
                raise
            except sqlite3.Error:
                raise LedgerError('ledger_storage_unavailable') from None
        pending = any(call[2] != 'settled' for call in calls)
        receipt = {
            'schema': schema, 'runId': row[0], 'revision': row[1], 'approvedInputHash': row[2],
            'model': row[3], 'rateVersion': row[4], 'costBasis': 'approved-conservative-rate',
            'maxCostMicrofen': row[7], 'committedCostMicrofen': row[13],
            'reservedCostMicrofen': row[14], 'blocked': bool(row[15]),
            'runClosed': closed,
            'reconciliationReady': closed and not pending and not row[15] and row[14] == 0,
            'calls': [dict(zip(('requestId', 'payloadSha256', 'status', 'promptTokens',
                               'completionTokens', 'costMicrofen', 'reservedQuoteMicrofen',
                               'responseSha256'), call)) for call in calls],
        }
        if schema == 2:
            receipt['approvedContentDigest'] = content_digest
        return receipt

    def reserve(self, run_id: str, revision: str, request_id: str, capability: str,
                payload_digest: str, prompt_token_ceiling: PromptTokenCeiling,
                completion_limit: int) -> Reservation:
        """Persist reservation before provider I/O; duplicate IDs never reauthorize a send."""
        self._require_guardian_lease()
        _text(run_id); _text(revision); _text(request_id)
        _digest(payload_digest)
        _integer(completion_limit, "completion_limit", minimum=1)
        if not isinstance(capability, str) or not _TOKEN_RE.fullmatch(capability):
            raise LedgerError("ledger_capability_invalid")
        if (not isinstance(prompt_token_ceiling, PromptTokenCeiling)
                or not isinstance(prompt_token_ceiling.source_id, str)
                or not prompt_token_ceiling.source_id.strip()
                or _digest(prompt_token_ceiling.payload_digest) != payload_digest):
            raise LedgerError("ledger_prompt_ceiling_unverified")
        prompt = _integer(prompt_token_ceiling.tokens, "prompt_ceiling", minimum=1)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                row = self._authorized_approval(db, run_id, revision, capability)
                prior = db.execute("SELECT payload_digest,status,reserved_cost,response,response_sha256 FROM calls WHERE run_id=? AND revision=? AND request_id=?",
                                   (run_id, revision, request_id)).fetchone()
                if prior:
                    if prior[0] != payload_digest:
                        db.rollback(); raise LedgerError("ledger_request_conflict")
                    db.rollback()
                    if prior[1] == "settled" and prior[3] is not None:
                        response = bytes(prior[3])
                        if len(response) > _MAX_RESPONSE_BYTES or hashlib.sha256(response).hexdigest() != prior[4]:
                            raise LedgerError("ledger_cached_response_invalid")
                        return Reservation(request_id, "settled", prior[2], response, prior[4])
                    return Reservation(request_id, prior[1], prior[2])
                if db.execute('SELECT 1 FROM closed_runs WHERE run_id=?', (run_id,)).fetchone():
                    db.rollback(); raise LedgerError('ledger_run_closed')
                (arun, arev, _input_hash, _model, _rate_version, input_rate, output_rate,
                 max_cost, max_requests, max_prompt, max_completion, _cap_hash,
                 request_count, committed, reserved, blocked, _created, _validator) = row
                # Verify the validator identity against the immutable approval.
                validator = db.execute("SELECT prompt_validator_id FROM approvals WHERE run_id=? AND revision=?", (run_id, revision)).fetchone()
                if not validator or prompt_token_ceiling.source_id != validator[0]:
                    db.rollback(); raise LedgerError("ledger_prompt_ceiling_unverified")
                if blocked:
                    db.rollback(); raise LedgerError("ledger_run_blocked")
                if prompt > max_prompt or completion_limit > max_completion:
                    db.rollback(); raise LedgerError("ledger_budget_exceeded")
                if request_count >= max_requests:
                    db.rollback(); raise LedgerError("ledger_budget_exceeded")
                quote = _ceil_per_million(prompt, input_rate) + _ceil_per_million(completion_limit, output_rate)
                if quote <= 0:
                    raise LedgerError("ledger_rate_unverified")
                if committed + reserved + quote > max_cost:
                    db.rollback(); raise LedgerError("ledger_budget_exceeded")
                db.execute("INSERT INTO calls(run_id,revision,request_id,payload_digest,prompt_ceiling,completion_limit,reserved_cost,status) VALUES (?,?,?,?,?,?,?,'reserved')",
                           (arun, arev, request_id, payload_digest, prompt, completion_limit, quote))
                db.execute("UPDATE approvals SET request_count=request_count+1,reserved_cost=reserved_cost+? WHERE run_id=? AND revision=?",
                           (quote, run_id, revision))
                db.commit()
                return Reservation(request_id, "reserved", quote, is_new=True)
            except LedgerError:
                raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError("ledger_storage_unavailable") from None

    def finalize(self, run_id: str, revision: str, request_id: str, capability: str,
                 payload_digest: str, usage: Usage, response: bytes) -> Reservation:
        """Settle a response only with explicit bounded provider usage."""
        _text(run_id); _text(revision); _text(request_id); _digest(payload_digest)
        self._check_capability_format(capability)
        if not isinstance(usage, Usage):
            return self.mark_unknown(run_id, revision, request_id, capability, payload_digest)
        try:
            prompt_used = _integer(usage.prompt_tokens, "prompt_usage")
            completion_used = _integer(usage.completion_tokens, "completion_usage")
        except LedgerError:
            return self.mark_unknown(run_id, revision, request_id, capability, payload_digest)
        if not isinstance(response, bytes) or len(response) > _MAX_RESPONSE_BYTES:
            self.mark_unknown(run_id, revision, request_id, capability, payload_digest)
            raise LedgerError("ledger_response_invalid")
        response_hash = hashlib.sha256(response).hexdigest()
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                approval = self._authorized_approval(db, run_id, revision, capability, allow_revoked=True)
                call = db.execute("SELECT payload_digest,prompt_ceiling,completion_limit,reserved_cost,status,response_sha256 FROM calls WHERE run_id=? AND revision=? AND request_id=?",
                                  (run_id, revision, request_id)).fetchone()
                if not call or call[0] != payload_digest:
                    db.rollback(); raise LedgerError("ledger_request_conflict")
                if call[4] == "settled":
                    db.rollback()
                    return self._idempotent_cached(run_id, revision, request_id, payload_digest, capability)
                if call[4] not in {"reserved", "unknown"}:
                    db.rollback(); raise LedgerError("ledger_request_conflict")
                if prompt_used > call[1] or completion_used > call[2]:
                    db.execute("UPDATE calls SET status='overrun',updated_at=CURRENT_TIMESTAMP WHERE run_id=? AND revision=? AND request_id=?", (run_id, revision, request_id))
                    db.execute("UPDATE approvals SET blocked=1 WHERE run_id=? AND revision=?", (run_id, revision))
                    db.commit(); raise LedgerError("ledger_usage_overrun")
                actual = _ceil_per_million(prompt_used, approval[5]) + _ceil_per_million(completion_used, approval[6])
                if actual > call[3] or approval[13] + approval[14] - call[3] + actual > approval[7]:
                    db.execute("UPDATE calls SET status='overrun',prompt_usage=?,completion_usage=?,actual_cost=?,updated_at=CURRENT_TIMESTAMP WHERE run_id=? AND revision=? AND request_id=?",
                               (prompt_used, completion_used, actual, run_id, revision, request_id))
                    db.execute("UPDATE approvals SET reserved_cost=MAX(0,reserved_cost-?),committed_cost=committed_cost+?,blocked=1 WHERE run_id=? AND revision=?",
                               (call[3], actual, run_id, revision))
                    db.commit(); raise LedgerError("ledger_cost_overrun")
                db.execute("UPDATE calls SET status='settled',prompt_usage=?,completion_usage=?,actual_cost=?,response=?,response_sha256=?,updated_at=CURRENT_TIMESTAMP WHERE run_id=? AND revision=? AND request_id=?",
                           (prompt_used, completion_used, actual, sqlite3.Binary(response), response_hash, run_id, revision, request_id))
                db.execute("UPDATE approvals SET reserved_cost=reserved_cost-?,committed_cost=committed_cost+? WHERE run_id=? AND revision=?",
                           (call[3], actual, run_id, revision))
                db.commit()
                return Reservation(request_id, "settled", call[3], response, response_hash)
            except LedgerError:
                raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError("ledger_storage_unavailable") from None

    def mark_unknown(self, run_id: str, revision: str, request_id: str, capability: str,
                     payload_digest: str) -> Reservation:
        """Record timeout/crash ambiguity without refunding or enabling resend."""
        _text(run_id); _text(revision); _text(request_id); _digest(payload_digest)
        self._check_capability_format(capability)
        with self._lock, closing(self._connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                self._authorized_approval(db, run_id, revision, capability, allow_revoked=True)
                call = db.execute("SELECT payload_digest,reserved_cost,status FROM calls WHERE run_id=? AND revision=? AND request_id=?",
                                  (run_id, revision, request_id)).fetchone()
                if not call or call[0] != payload_digest:
                    db.rollback(); raise LedgerError("ledger_request_conflict")
                if call[2] == "settled":
                    db.rollback(); return self._idempotent_cached(run_id, revision, request_id, payload_digest, capability)
                if call[2] in {"overrun", "unknown"}:
                    db.rollback(); return Reservation(request_id, call[2], call[1])
                db.execute("UPDATE calls SET status='unknown',updated_at=CURRENT_TIMESTAMP WHERE run_id=? AND revision=? AND request_id=?", (run_id, revision, request_id))
                db.execute("UPDATE approvals SET blocked=1 WHERE run_id=? AND revision=?", (run_id, revision))
                db.commit()
                return Reservation(request_id, "unknown", call[1])
            except LedgerError:
                raise
            except sqlite3.Error:
                db.rollback(); raise LedgerError("ledger_storage_unavailable") from None

    def get_cached_response(self, run_id: str, revision: str, request_id: str,
                            capability: str, payload_digest: str) -> Reservation:
        _text(run_id); _text(revision); _text(request_id); _digest(payload_digest)
        self._check_capability_format(capability)
        with closing(self._connect()) as db:
            try:
                self._authorized_approval(db, run_id, revision, capability)
                return self._idempotent_cached(run_id, revision, request_id, payload_digest, capability)
            except LedgerError:
                raise
            except sqlite3.Error:
                raise LedgerError("ledger_storage_unavailable") from None

    def _idempotent_cached(self, run_id: str, revision: str, request_id: str,
                           payload_digest: str, capability: str) -> Reservation:
        with closing(self._connect()) as db:
            db.execute("BEGIN")
            self._authorized_approval(db, run_id, revision, capability)
            row = db.execute("SELECT payload_digest,status,reserved_cost,response,response_sha256 FROM calls WHERE run_id=? AND revision=? AND request_id=?",
                             (run_id, revision, request_id)).fetchone()
        if not row or row[0] != payload_digest:
            raise LedgerError("ledger_request_conflict")
        if row[1] == "settled" and row[3] is not None:
            data = bytes(row[3])
            if len(data) > _MAX_RESPONSE_BYTES or hashlib.sha256(data).hexdigest() != row[4]:
                raise LedgerError("ledger_cached_response_invalid")
            return Reservation(request_id, "settled", row[2], data, row[4])
        return Reservation(request_id, row[1], row[2])

    @staticmethod
    def _check_capability_format(capability: str) -> None:
        if not isinstance(capability, str) or not _TOKEN_RE.fullmatch(capability):
            raise LedgerError("ledger_capability_invalid")

    def _authorized_approval(self, db: sqlite3.Connection, run_id: str, revision: str, capability: str, *, allow_revoked: bool = False):
        self._check_capability_format(capability)
        row = db.execute("SELECT * FROM approvals WHERE run_id=? AND revision=?", (run_id, revision)).fetchone()
        supplied = hashlib.sha256(capability.encode("ascii")).hexdigest()
        if not row or not hmac.compare_digest(row[11], supplied):
            raise LedgerError("ledger_capability_invalid")
        if not allow_revoked and db.execute("SELECT 1 FROM revoked_capabilities WHERE run_id=? AND revision=?", (run_id, revision)).fetchone():
            raise LedgerError("ledger_capability_invalid")
        return row
