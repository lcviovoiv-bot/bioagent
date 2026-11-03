"""Test-only SQLite model. No path/URL/CLI input and no application imports."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass

NS, KEY = 'flags', 'agent-runs.admission.global'
MAX_VERSION = 2147483647
OLD_COLUMNS = 'id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId,createdAt'
HISTORY_SQL = '''CREATE TABLE PlatformConfigChange (
 id TEXT NOT NULL PRIMARY KEY, namespace TEXT NOT NULL, key TEXT NOT NULL,
 requestId TEXT NOT NULL UNIQUE, version INTEGER NOT NULL, beforeJson TEXT NOT NULL,
 afterJson TEXT NOT NULL, reason TEXT NOT NULL, adminUserId TEXT NOT NULL,
 createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)'''
BASE_SQL = [
 '''CREATE TABLE PlatformConfig(id TEXT NOT NULL PRIMARY KEY,namespace TEXT NOT NULL,key TEXT NOT NULL,valueJson TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,updatedByAdminId TEXT NOT NULL,updatedAt DATETIME NOT NULL,UNIQUE(namespace,key))''',
 HISTORY_SQL,
 'CREATE INDEX PlatformConfigChange_namespace_key_createdAt_idx ON PlatformConfigChange(namespace,key,createdAt)',
 'CREATE TABLE AdminUser(id TEXT PRIMARY KEY,role TEXT NOT NULL,active INTEGER NOT NULL)',
 'CREATE TABLE AdminSession(tokenHash TEXT PRIMARY KEY,adminUserId TEXT NOT NULL,expiresAt INTEGER NOT NULL,revokedAt INTEGER)',
 'CREATE TABLE OpsSession(tokenHash TEXT PRIMARY KEY,adminUserId TEXT NOT NULL,expiresAt INTEGER NOT NULL,revokedAt INTEGER)',
 'CREATE TABLE OpsAudit(id TEXT PRIMARY KEY,adminUserId TEXT NOT NULL,action TEXT NOT NULL)']
DDL = Path(__file__).with_name('history-v2.sql').read_text(encoding='utf-8-sig')
DDL_TABLE, DDL_GUARDS = DDL.split('-- INSTALL AFTER RENAME')

class Rejected(Exception):
    pass

@dataclass(frozen=True)
class Credential:
    kind: str
    token_hash: str
    admin_id: str

@dataclass(frozen=True)
class Operation:
    request_id: str
    expected_version: int
    reason: str
    kind: str = 'publish'
    value_json: str | None = None
    target_id: str | None = None
    namespace: str = NS
    key: str = KEY

def statements(source):
    pending = ''
    for line in source.splitlines(True):
        pending += line
        if sqlite3.complete_statement(pending):
            yield pending.strip().rstrip(';')
            pending = ''
    if pending.strip():
        raise Rejected('incomplete_builtin_sql')

def canonical_sql(text):
    return ' '.join(text.strip().rstrip(';').split())

def value(raw):
    if not isinstance(raw, str) or len(raw.encode('utf-8')) > 16000:
        raise Rejected('invalid_value_size')
    def pairs(items):
        result = {}
        for k, v in items:
            if k in result:
                raise Rejected('duplicate_json_key')
            result[k] = v
        return result
    try:
        parsed = json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: (_ for _ in ()).throw(Rejected('nonfinite_json')))
    except (ValueError, TypeError) as error:
        raise Rejected('invalid_json') from error
    if not isinstance(parsed, dict) or set(parsed) != {'enabled'} or type(parsed['enabled']) is not bool:
        raise Rejected('invalid_policy_schema')
    return json.dumps(parsed, separators=(',', ':'))

def reparse(path):
    info = os.lstat(path)
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, 'st_file_attributes', 0) & getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0x400))

def authorizer(action, first, second, _db, _trigger):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and (first or second or '').lower() == 'load_extension':
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_PRAGMA and (first or '').lower() in ('writable_schema', 'temp_store_directory', 'data_store_directory'):
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK

class TemporaryPrototype:
    """Only factory-owned temporary files. Python/OS privileges are NOT sandboxed."""
    def __init__(self, clock=None):
        self._tmp = tempfile.TemporaryDirectory(prefix='t35-prototype-')
        self.root = Path(self._tmp.name).resolve()
        self._root_identity = (self.root.stat().st_dev, self.root.stat().st_ino)
        self.path = self.root / 'model.sqlite'
        self.path.touch(exist_ok=False)
        self._identity = (self.path.stat().st_dev, self.path.stat().st_ino)
        self._connections = set()
        self._registry_lock = threading.Lock()
        self.clock = clock or (lambda: int(time.time() * 1000))
        self._backup = None
        self._closed = False
        con = self.connect()
        for sql in BASE_SQL:
            con.execute(sql)
        if con.execute('PRAGMA journal_mode=WAL').fetchone()[0].lower() != 'wal':
            raise Rejected('wal_unavailable')
        con.execute("INSERT INTO AdminUser VALUES('admin','super',1)")
        for table in ('AdminSession', 'OpsSession'):
            # Table choice is an internal fixed tuple, never caller SQL.
            con.execute(f'INSERT INTO {table} VALUES(?,?,?,NULL)', (table+'-hash','admin',self.clock()+86400000))
        self.close_connection(con)

    def _owned(self):
        if reparse(self.root) or self.root.resolve() != self.root or (self.root.stat().st_dev,self.root.stat().st_ino) != self._root_identity:
            raise Rejected('unowned_root')
        if reparse(self.path) or self.path.parent != self.root or (self.path.stat().st_dev,self.path.stat().st_ino) != self._identity:
            raise Rejected('unowned_database')

    def connect(self, timeout=0.2):
        self._owned()
        con = sqlite3.connect(self.path.as_uri()+'?mode=rw', uri=True, timeout=timeout, isolation_level=None, check_same_thread=False)
        con.row_factory = sqlite3.Row
        con.enable_load_extension(False)
        con.set_authorizer(authorizer)
        with self._registry_lock:
            self._connections.add(con)
        self.check_connection(con)
        return con

    def check_connection(self, con):
        self._owned()
        if con not in self._connections:
            raise Rejected('unregistered_connection')
        for row in con.execute('PRAGMA database_list'):
            if row[1] == 'temp' and not row[2]:
                continue
            if row[1] != 'main' or Path(row[2]).resolve() != self.path:
                raise Rejected('attached_or_unowned_database')

    def close_connection(self, con):
        con.close()
        with self._registry_lock:
            self._connections.discard(con)

    def close(self):
        if self._closed:
            return
        for con in list(self._connections):
            self.close_connection(con)
        try:
            self._owned()
            for child in self.root.iterdir():
                if reparse(child) or not child.is_file() or child.name not in ('model.sqlite','model.sqlite-wal','model.sqlite-shm'):
                    raise Rejected('unsafe_cleanup_entry')
        except Exception:
            # A substituted/junction directory must not be traversed by finalization.
            self._tmp._finalizer.detach()
            raise
        self._tmp.cleanup()
        self._closed = True

    def credential(self, kind='browser'):
        if kind not in ('browser','cli'):
            raise Rejected('invalid_credential_kind')
        return Credential(kind, ('AdminSession' if kind == 'browser' else 'OpsSession')+'-hash', 'admin')

    def seed_history(self, values):
        """Built-in legacy fixture, not a configurable database writer."""
        con = self.connect()
        try:
            previous = 'null'
            for version, enabled in enumerate(values, 1):
                raw = value(json.dumps({'enabled':enabled}))
                con.execute('INSERT INTO PlatformConfigChange(id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId) VALUES(?,?,?,?,?,?,?,?,?)',
                            (f'old-{version}',NS,KEY,f'old-request-{version}',version,previous,raw,'legacy fixture reason','admin'))
                previous = raw
            if values:
                con.execute('INSERT INTO PlatformConfig VALUES(?,?,?,?,?,?,?)', ('config',NS,KEY,previous,len(values),'admin','2026-10-28'))
        finally:
            self.close_connection(con)

    def snapshot(self):
        con = self.connect()
        try:
            return (tuple(tuple(r) for r in con.execute('SELECT * FROM PlatformConfig ORDER BY id')),
                    tuple(tuple(r) for r in con.execute('SELECT * FROM PlatformConfigChange ORDER BY id')),
                    con.execute('SELECT COUNT(*) FROM OpsAudit').fetchone()[0])
        finally:
            self.close_connection(con)

    def _preflight(self, con):
        cols = tuple(r['name'] for r in con.execute('PRAGMA table_info(PlatformConfigChange)'))
        if cols != tuple(OLD_COLUMNS.split(',')):
            raise Rejected('unexpected_old_schema')
        for table in con.execute("SELECT name FROM sqlite_schema WHERE type='table'").fetchall():
            if any(r['table'] == 'PlatformConfigChange' for r in con.execute('SELECT * FROM pragma_foreign_key_list(?)',(table[0],))):
                raise Rejected('external_history_foreign_key')
        rows = con.execute('SELECT * FROM PlatformConfigChange ORDER BY version,id').fetchall()
        current = con.execute('SELECT * FROM PlatformConfig').fetchall()
        if len(current) > 1:
            raise Rejected('unsupported_config_scope')
        prior = 'null'
        for expected, row in enumerate(rows, 1):
            if row['namespace'] != NS or row['key'] != KEY or type(row['version']) is not int or row['version'] != expected:
                raise Rejected('history_scope_or_sequence')
            value(row['afterJson'])
            if row['beforeJson'] != prior:
                raise Rejected('history_chain_mismatch')
            prior = row['afterJson']
        if bool(current) != bool(rows):
            raise Rejected('missing_current_or_history')
        if rows and (current[0]['namespace'] != NS or current[0]['key'] != KEY or current[0]['version'] != len(rows) or current[0]['valueJson'] != prior):
            raise Rejected('current_history_mismatch')
        return [tuple(r) for r in rows]

    def migrate(self, fault=None):
        if fault not in (None,'after_copy','after_swap'):
            raise Rejected('unknown_fault')
        con = self.connect()
        try:
            con.execute('BEGIN IMMEDIATE')
            old = self._preflight(con)
            self._backup = (old, [tuple(r) for r in con.execute('SELECT * FROM PlatformConfig ORDER BY id')])
            for sql in statements(DDL_TABLE):
                con.execute(sql)
            con.execute(f"INSERT INTO PlatformConfigChange_v2({OLD_COLUMNS},operationKind,expectedVersion,rollbackTargetChangeId,requestPayloadHash) SELECT {OLD_COLUMNS},'legacy',NULL,NULL,NULL FROM PlatformConfigChange")
            copied = [tuple(r) for r in con.execute(f'SELECT {OLD_COLUMNS} FROM PlatformConfigChange_v2 ORDER BY version,id')]
            if copied != old:
                raise Rejected('copy_mismatch')
            if fault == 'after_copy':
                raise Rejected('injected_copy_failure')
            con.execute('DROP TABLE PlatformConfigChange')
            con.execute('ALTER TABLE PlatformConfigChange_v2 RENAME TO PlatformConfigChange')
            for sql in statements(DDL_GUARDS):
                con.execute(sql)
            if fault == 'after_swap':
                raise Rejected('injected_swap_failure')
            self._ready(con)
            if con.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or con.execute('PRAGMA foreign_key_check').fetchall():
                raise Rejected('integrity_failure')
            con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            self.close_connection(con)

    def _ready(self, con):
        self.check_connection(con)
        expected = {canonical_sql(s) for s in statements(DDL_GUARDS)}
        actual = {canonical_sql(r[0]) for r in con.execute("SELECT sql FROM sqlite_schema WHERE tbl_name='PlatformConfigChange' AND sql IS NOT NULL AND type IN ('trigger','index')")}
        if actual != expected:
            raise Rejected('enforcement_missing_or_changed')
        table = con.execute("SELECT sql FROM sqlite_schema WHERE type='table' AND name='PlatformConfigChange'").fetchone()
        wanted = canonical_sql(next(statements(DDL_TABLE))).replace('PlatformConfigChange_v2','PlatformConfigChange').replace('"','')
        if not table or canonical_sql(table[0]).replace('"','') != wanted:
            raise Rejected('enforcement_table_definition')
        columns = tuple(r['name'] for r in con.execute('PRAGMA table_info(PlatformConfigChange)'))
        if columns != tuple(OLD_COLUMNS.split(','))+('operationKind','expectedVersion','rollbackTargetChangeId','requestPayloadHash'):
            raise Rejected('enforcement_columns')

    def restore_before_new_operations(self):
        """Governance-only fixture rollback; never restores sessions or auth state."""
        if self._backup is None:
            raise Rejected('backup_unavailable')
        con = self.connect()
        try:
            con.execute('BEGIN IMMEDIATE')
            self._ready(con)
            if con.execute("SELECT COUNT(*) FROM PlatformConfigChange WHERE operationKind<>'legacy'").fetchone()[0]:
                raise Rejected('downgrade_would_lose_history')
            if [tuple(r) for r in con.execute('SELECT * FROM PlatformConfig ORDER BY id')] != self._backup[1]:
                raise Rejected('current_changed_after_migration')
            con.execute('DROP TABLE PlatformConfigChange')
            con.execute(HISTORY_SQL)
            con.execute('CREATE INDEX PlatformConfigChange_namespace_key_createdAt_idx ON PlatformConfigChange(namespace,key,createdAt)')
            con.executemany(f'INSERT INTO PlatformConfigChange({OLD_COLUMNS}) VALUES(?,?,?,?,?,?,?,?,?,?)',self._backup[0])
            con.commit()
        except Exception:
            con.rollback()
            raise
        finally:
            self.close_connection(con)

    def _auth(self, con, credential):
        if credential.kind == 'browser':
            sql = 'SELECT s.*,a.role,a.active FROM AdminSession s JOIN AdminUser a ON a.id=s.adminUserId WHERE tokenHash=?'
        elif credential.kind == 'cli':
            sql = 'SELECT s.*,a.role,a.active FROM OpsSession s JOIN AdminUser a ON a.id=s.adminUserId WHERE tokenHash=?'
        else:
            raise Rejected('unauthorized')
        row = con.execute(sql,(credential.token_hash,)).fetchone()
        if not row or row['adminUserId'] != credential.admin_id or row['revokedAt'] is not None or row['expiresAt'] <= self.clock() or row['role'] != 'super' or row['active'] != 1:
            raise Rejected('unauthorized')

    def write(self, op, credential, checkpoint=None, fault=None):
        """All reads/replays follow BEGIN IMMEDIATE. No automatic retries."""
        check = checkpoint or (lambda _stage: None)
        if fault not in (None,'history','audit'):
            raise Rejected('unknown_fault')
        con = self.connect(timeout=0.5)
        try:
            con.execute('BEGIN IMMEDIATE')
            check('fenced')
            self._ready(con)
            self._auth(con,credential)
            check('after_initial_auth')
            if op.namespace != NS or op.key != KEY or op.kind not in ('publish','rollback'):
                raise Rejected('invalid_operation_scope')
            if not isinstance(op.request_id,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{7,119}',op.request_id):
                raise Rejected('invalid_request_id')
            if type(op.expected_version) is not int or not 0 <= op.expected_version < MAX_VERSION:
                raise Rejected('invalid_expected_version')
            if not isinstance(op.reason,str) or len(op.reason) > 500 or not 8 <= len(op.reason.strip()) <= 500 or re.search(r'[\x00-\x1f\x7f]',op.reason):
                raise Rejected('invalid_reason')
            target_version = None
            if op.kind == 'publish':
                if op.target_id is not None:
                    raise Rejected('publish_target_forbidden')
                after_json = value(op.value_json)
            else:
                if op.value_json is not None or not isinstance(op.target_id,str):
                    raise Rejected('invalid_rollback_input')
                target = con.execute('SELECT * FROM PlatformConfigChange WHERE id=? AND namespace=? AND key=?',(op.target_id,NS,KEY)).fetchone()
                if not target or target['version'] > op.expected_version:
                    raise Rejected('invalid_rollback_target')
                target_version = target['version']
                after_json = value(target['afterJson'])
            payload = dict(namespace=NS,key=KEY,kind=op.kind,targetId=op.target_id,targetVersion=target_version,expectedVersion=op.expected_version,actor=credential.admin_id,reason=op.reason.strip(),after=after_json)
            digest = hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(',',':')).encode()).hexdigest()
            prior = con.execute('SELECT * FROM PlatformConfigChange WHERE requestId=?',(op.request_id,)).fetchone()
            if prior and (prior['requestPayloadHash'] != digest or prior['adminUserId'] != credential.admin_id or prior['afterJson'] != after_json or prior['operationKind'] != op.kind or prior['rollbackTargetChangeId'] != op.target_id or prior['expectedVersion'] != op.expected_version or prior['reason'] != op.reason.strip()):
                raise Rejected('idempotency_conflict')
            current = con.execute('SELECT * FROM PlatformConfig WHERE namespace=? AND key=?',(NS,KEY)).fetchone()
            if not prior and (current['version'] if current else 0) != op.expected_version:
                raise Rejected('version_conflict')
            check('before_final_auth')
            self._auth(con,credential)
            # Authorization linearizes HERE under the write fence, not at commit time.
            check('after_final_auth')
            if prior:
                result = dict(status='replayed',version=prior['version'],changeId=prior['id'])
            else:
                version, identity = op.expected_version+1, uuid.uuid4().hex
                before_json = current['valueJson'] if current else 'null'
                if current:
                    count = con.execute('UPDATE PlatformConfig SET valueJson=?,version=?,updatedByAdminId=?,updatedAt=? WHERE namespace=? AND key=? AND version=?',(after_json,version,credential.admin_id,self.clock(),NS,KEY,op.expected_version)).rowcount
                    if count != 1:
                        raise Rejected('version_conflict')
                else:
                    con.execute('INSERT INTO PlatformConfig VALUES(?,?,?,?,?,?,?)',('config',NS,KEY,after_json,version,credential.admin_id,self.clock()))
                if fault == 'history':
                    raise Rejected('injected_history_failure')
                con.execute('INSERT INTO PlatformConfigChange(id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId,operationKind,expectedVersion,rollbackTargetChangeId,requestPayloadHash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                            (identity,NS,KEY,op.request_id,version,before_json,after_json,op.reason.strip(),credential.admin_id,op.kind,op.expected_version,op.target_id,digest))
                result = dict(status='created',version=version,changeId=identity)
            if fault == 'audit':
                raise Rejected('injected_audit_failure')
            con.execute('INSERT INTO OpsAudit VALUES(?,?,?)',(uuid.uuid4().hex,credential.admin_id,'policy.'+op.kind))
            con.commit()
            return result
        except Exception:
            con.rollback()
            raise
        finally:
            self.close_connection(con)

if __name__ == '__main__':
    raise SystemExit('No CLI. Run the isolated unittest suite; paths and DATABASE_URL are not accepted.')
