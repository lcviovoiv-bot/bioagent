"""Executable, disposable SQLite model tests; no app/Prisma/global DB imports."""
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from dataclasses import replace

MODULE = Path(__file__).resolve().parents[1] / 'scripts/biomni-audit/t35-prototype/prototype.py'
spec = importlib.util.spec_from_file_location('t35_prototype', MODULE)
p = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = p
spec.loader.exec_module(p)

class PrototypeTests(unittest.TestCase):
    def setUp(self):
        self.model = p.TemporaryPrototype()
        self.addCleanup(self.model.close)

    def ready(self, values=(True, False, True)):
        self.model.seed_history(values)
        self.model.migrate()
        return self.model.credential()

    def op(self, expected=3, **changes):
        return replace(p.Operation('test-request-0001', expected, 'reviewed test reason', value_json='{"enabled":false}'), **changes)

    def sql(self, sql, parameters=()):
        # SQL is supplied only by literal test cases below, never external input.
        con = self.model.connect()
        try:
            return con.execute(sql, parameters).fetchall()
        finally:
            self.model.close_connection(con)

    def test_populated_upgrade_preserves_every_legacy_field_and_restores(self):
        self.model.seed_history([True, False, True])
        before = self.model.snapshot()
        self.model.migrate()
        after = self.model.snapshot()
        self.assertEqual(after[0], before[0])
        self.assertEqual(tuple(r[:10] for r in after[1]), before[1])
        self.assertTrue(all(r[10:] == ('legacy', None, None, None) for r in after[1]))
        self.model.restore_before_new_operations()
        self.assertEqual(self.model.snapshot(), before)

    def test_empty_database_and_legacy_writes_not_silently_accepted(self):
        credential = self.ready(())
        result = self.model.write(self.op(expected=0), credential)
        self.assertEqual(result['version'], 1)
        with self.assertRaises(sqlite3.DatabaseError):
            self.sql("INSERT INTO PlatformConfigChange(id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId) VALUES('legacy',?,?, 'old-write',2,'null','{}','legacy reason','admin')", (p.NS,p.KEY))
        with self.assertRaisesRegex(p.Rejected, 'downgrade_would_lose_history'):
            self.model.restore_before_new_operations()

    def test_migration_failure_after_copy_and_after_swap_is_atomic(self):
        self.model.seed_history([True,False])
        before = self.model.snapshot()
        for fault in ('after_copy','after_swap'):
            with self.assertRaises(p.Rejected):
                self.model.migrate(fault=fault)
            self.assertEqual(self.model.snapshot(), before)
            self.assertEqual(self.sql("SELECT count(*) FROM sqlite_schema WHERE name='PlatformConfigChange_v2'")[0][0],0)
        self.model.migrate()

    def test_duplicate_history_stops_without_repair(self):
        self.model.seed_history([True])
        self.sql("INSERT INTO PlatformConfigChange(id,namespace,key,requestId,version,beforeJson,afterJson,reason,adminUserId) SELECT 'dup',namespace,key,'duplicate-request',version,beforeJson,afterJson,reason,adminUserId FROM PlatformConfigChange")
        before = self.model.snapshot()
        with self.assertRaises(p.Rejected): self.model.migrate()
        self.assertEqual(self.model.snapshot(), before)

    def test_corrupt_current_and_secret_legacy_values_stop_migration(self):
        self.model.seed_history([True])
        self.sql("UPDATE PlatformConfig SET valueJson='{}'")
        with self.assertRaisesRegex(p.Rejected,'current_history_mismatch'): self.model.migrate()
        self.sql("UPDATE PlatformConfig SET valueJson=?", ('{"enabled":true,"apiKey":"secret"}',))
        self.sql("UPDATE PlatformConfigChange SET afterJson=?", ('{"enabled":true,"apiKey":"secret"}',))
        with self.assertRaisesRegex(p.Rejected,'invalid_policy_schema'): self.model.migrate()

    def test_all_identity_replace_guards_with_recursive_triggers_off_and_on(self):
        self.ready()
        before = self.model.snapshot()
        con = self.model.connect()
        try:
            for pragma in (0,1):
                con.execute(f'PRAGMA recursive_triggers={pragma}')
                self.assertEqual(con.execute('PRAGMA recursive_triggers').fetchone()[0],pragma)
                for verb in ('INSERT OR REPLACE', 'REPLACE'):
                    for identity, request, version in [('old-1','different-request',99),('different-id','old-request-1',99),('different-id','different-request',1),('old-1','old-request-2',3)]:
                        with self.subTest(pragma=pragma,verb=verb,identity=identity,request=request,version=version):
                            # verb is a fixed two-element literal whitelist, not input SQL.
                            with self.assertRaises(sqlite3.IntegrityError):
                                con.execute(f'{verb} INTO PlatformConfigChange VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', (identity,p.NS,p.KEY,request,version,'null','{"enabled":true}','valid test reason','admin','2026-10-28','publish',version-1,None,'a'*64))
                            self.assertEqual(self.model.snapshot(), before)
            for sql in ("UPDATE PlatformConfigChange SET afterJson='{}'", "UPDATE OR REPLACE PlatformConfigChange SET id='old-2' WHERE id='old-1'", "DELETE FROM PlatformConfigChange", "INSERT INTO PlatformConfigChange SELECT * FROM PlatformConfigChange WHERE id='old-1' ON CONFLICT(id) DO UPDATE SET afterJson='{}'"):
                with self.assertRaises(sqlite3.DatabaseError): con.execute(sql)
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("INSERT INTO PlatformConfigChange VALUES('new',?,?,'new-legacy',99,'null','{}','valid test reason','admin','2026','legacy',NULL,NULL,NULL)",(p.NS,p.KEY))
            self.assertEqual(self.model.snapshot(), before)
        finally:
            self.model.close_connection(con)

    def test_digest_byte_length_rejects_embedded_nul_suffix(self):
        self.ready()
        before=self.model.snapshot()
        for digest in ('a'*64+'\x00suffix', 'a'*63+'\x00', 'a'*65, 'a'*63+'é'):
            with self.assertRaises(sqlite3.IntegrityError):
                self.sql('INSERT INTO PlatformConfigChange VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ('new-id',p.NS,p.KEY,'new-request',99,'null','{"enabled":true}','valid test reason','admin','2026','publish',98,None,digest))
        self.assertEqual(self.model.snapshot(),before)

    def test_missing_or_tampered_enforcement_refuses_writer(self):
        credential = self.ready()
        self.sql('DROP TRIGGER PlatformConfigChange_no_replace')
        with self.assertRaisesRegex(p.Rejected,'enforcement_missing'): self.model.write(self.op(),credential)

    def test_operation_identity_includes_target_even_when_values_match(self):
        credential = self.ready()
        rollback = self.op(kind='rollback', value_json=None, target_id='old-1')
        result = self.model.write(rollback,credential)
        self.assertEqual(result['version'],4)
        self.assertEqual(self.model.write(rollback,credential)['status'],'replayed')
        for changed in (replace(rollback,target_id='old-3'), replace(rollback,reason='another reviewed reason'), replace(rollback,expected_version=4), self.op(value_json='{"enabled":true}')):
            with self.assertRaisesRegex(p.Rejected,'idempotency_conflict'): self.model.write(changed,credential)
        with self.assertRaisesRegex(p.Rejected,'idempotency_conflict'):
            self.model.write(self.op(expected=0,request_id='old-request-1',value_json='{"enabled":true}'),credential)
        before=self.model.snapshot()
        for changed in (self.op(expected=4,kind='rollback',value_json=None,target_id='absent',request_id='unknown-target'),self.op(expected=3,request_id='stale-version')):
            with self.assertRaises(p.Rejected): self.model.write(changed,credential)
        self.assertEqual(self.model.snapshot(),before)

    def test_full_policy_validation_and_atomic_history_audit_failures(self):
        credential=self.ready()
        before=self.model.snapshot()
        for raw in ('{}','{"enabled":"true"}','{"enabled":true,"secret":"x"}','{"enabled":true,"apiKey":"x"}','{"enabled":NaN}','{"enabled":true,"enabled":false}',' '*16001+'{"enabled":true}'):
            with self.subTest(raw=raw[:60]),self.assertRaises(p.Rejected): self.model.write(self.op(value_json=raw),credential)
        for changed in (self.op(namespace='skills'),self.op(key='other'),self.op(reason='short'),self.op(reason=' '*501+'valid reason'),self.op(request_id='x'),self.op(expected=-1),self.op(expected=True),self.op(expected=p.MAX_VERSION)):
            with self.assertRaises(p.Rejected): self.model.write(changed,credential)
        for fault in ('history','audit'):
            with self.assertRaises(p.Rejected): self.model.write(self.op(),credential,fault=fault)
        self.assertEqual(self.model.snapshot(),before)

    def test_rollback_revalidates_bad_historical_target(self):
        credential=self.ready()
        # Simulate privileged tampering, not a supported operation; guards are restored
        # so the test specifically reaches the rollback value validator.
        self.sql('DROP TRIGGER PlatformConfigChange_no_update')
        self.sql("UPDATE PlatformConfigChange SET afterJson=? WHERE id='old-1'", ('{"enabled":true,"apiKey":"secret"}',))
        guard=next(s for s in p.statements(p.DDL_GUARDS) if 'CREATE TRIGGER PlatformConfigChange_no_update' in s)
        self.sql(guard)
        with self.assertRaisesRegex(p.Rejected,'invalid_policy_schema'):
            self.model.write(self.op(kind='rollback',value_json=None,target_id='old-1'),credential)

    def test_selected_identity_and_replay_revocation(self):
        credential=self.ready()
        op=self.op()
        self.model.write(op,credential)
        before=self.model.snapshot()
        self.sql('UPDATE AdminSession SET revokedAt=1')
        with self.assertRaisesRegex(p.Rejected,'unauthorized'): self.model.write(op,credential)
        self.assertEqual(self.model.snapshot(),before)
        # Another valid CLI is deliberately not substituted.
        self.assertIsNone(self.sql('SELECT revokedAt FROM OpsSession')[0][0])
        self.sql('UPDATE AdminSession SET revokedAt=NULL')
        for sql in ("UPDATE AdminUser SET role='admin'",'UPDATE AdminUser SET active=0'):
            self.sql(sql)
            with self.assertRaisesRegex(p.Rejected,'unauthorized'): self.model.write(op,credential)
            self.sql("UPDATE AdminUser SET role='super',active=1")
        with self.assertRaisesRegex(p.Rejected,'unauthorized'): self.model.write(op,replace(credential,admin_id='spoof'))

    def test_selected_cli_revocation_and_changed_actor_do_not_replay(self):
        credential=self.ready()
        cli=self.model.credential('cli')
        op=self.op();self.model.write(op,cli)
        self.sql('UPDATE OpsSession SET revokedAt=1')
        with self.assertRaisesRegex(p.Rejected,'unauthorized'):self.model.write(op,cli)
        self.assertIsNone(self.sql('SELECT revokedAt FROM AdminSession')[0][0])
        self.sql("INSERT INTO AdminUser VALUES('other','super',1)")
        self.sql("INSERT INTO AdminSession VALUES('other-hash','other',?,NULL)",(self.model.clock()+86400000,))
        with self.assertRaisesRegex(p.Rejected,'idempotency_conflict'):
            self.model.write(op,p.Credential('browser','other-hash','other'))

    def test_natural_expiry_boundary_is_final_auth_not_commit(self):
        credential=self.ready()
        ticks=[1000]
        self.model.clock=lambda:ticks[0]
        self.sql('UPDATE AdminSession SET expiresAt=1010')
        with self.assertRaisesRegex(p.Rejected,'unauthorized'):
            self.model.write(self.op(),credential,checkpoint=lambda stage: ticks.__setitem__(0,1011) if stage=='before_final_auth' else None)
        ticks[0]=1000
        result=self.model.write(self.op(),credential,checkpoint=lambda stage: ticks.__setitem__(0,1011) if stage=='after_final_auth' else None)
        self.assertEqual(result['status'],'created')
        with self.assertRaisesRegex(p.Rejected,'unauthorized'): self.model.write(self.op(),credential)

    def threads(self, *functions):
        errors=[]
        def call(fn):
            try: fn()
            except BaseException as error: errors.append(error)
        workers=[threading.Thread(target=call,args=(fn,),daemon=True) for fn in functions]
        for worker in workers: worker.start()
        for worker in workers: worker.join(8)
        self.assertFalse(any(w.is_alive() for w in workers),'bounded independent thread join')
        if errors: raise errors[0]

    def test_fenced_replay_serializes_revocation_and_never_falls_back(self):
        credential=self.ready()
        op=self.op()
        self.model.write(op,credential)
        fenced,busy_observed,replayed,revoked= [threading.Event() for _ in range(4)]
        results=[]
        def checkpoint(stage):
            if stage=='after_initial_auth':
                fenced.set()
                self.assertTrue(busy_observed.wait(3))
                self.assertFalse(revoked.is_set())
        def replay():
            try: results.append(self.model.write(op,credential,checkpoint=checkpoint))
            finally: replayed.set()
        def revoke():
            self.assertTrue(fenced.wait(3))
            con=self.model.connect(timeout=0)
            try:
                try: con.execute('BEGIN IMMEDIATE')
                except sqlite3.OperationalError as error:
                    self.assertEqual(error.sqlite_errorname,'SQLITE_BUSY')
                else:
                    con.rollback()
                    self.fail('revocation acquired write lock inside replay fence')
                finally: busy_observed.set()
                self.assertTrue(replayed.wait(3))
                con.execute('BEGIN IMMEDIATE')
                con.execute('UPDATE AdminSession SET revokedAt=1')
                con.commit();revoked.set()
            finally:self.model.close_connection(con)
        self.threads(replay,revoke)
        self.assertEqual(results[0]['status'],'replayed')
        self.assertTrue(revoked.is_set())
        with self.assertRaisesRegex(p.Rejected,'unauthorized'):self.model.write(op,credential)

    def test_revocation_committed_first_denies_new_write_and_replay(self):
        credential=self.ready()
        op=self.op(); self.model.write(op,credential)
        done=threading.Event()
        def revoke():
            con=self.model.connect()
            try:
                con.execute('BEGIN IMMEDIATE');con.execute('UPDATE AdminSession SET revokedAt=1');con.commit();done.set()
            finally:self.model.close_connection(con)
        def denied():
            self.assertTrue(done.wait(3))
            for operation in (op,self.op(expected=4,request_id='fresh-after-revoke')):
                with self.assertRaisesRegex(p.Rejected,'unauthorized'):self.model.write(operation,credential)
        self.threads(revoke,denied)

    def test_wal_stale_snapshot_and_unsafe_readonly_replay_control(self):
        self.ready()
        observations=[]
        for writes in (False,True):
            self.sql('UPDATE AdminSession SET revokedAt=NULL')
            read,changed=threading.Event(),threading.Event()
            def stale():
                con=self.model.connect()
                try:
                    mode=con.execute('PRAGMA journal_mode').fetchone()[0]
                    timeout=con.execute('PRAGMA busy_timeout').fetchone()[0]
                    con.execute('BEGIN')
                    self.assertIsNone(con.execute('SELECT revokedAt FROM AdminSession').fetchone()[0]);read.set()
                    self.assertTrue(changed.wait(3))
                    if writes:
                        try:con.execute("INSERT INTO OpsAudit VALUES('stale','admin','unsafe')")
                        except sqlite3.OperationalError as error:
                            self.assertEqual(error.sqlite_errorname,'SQLITE_BUSY_SNAPSHOT')
                            observations.append(dict(wal=mode,sqlite=sqlite3.sqlite_version,busyTimeoutMs=timeout,code=error.sqlite_errorcode,name=error.sqlite_errorname))
                        else:self.fail('stale write unexpectedly committed')
                        con.rollback()
                    else:
                        # A read-only replay can commit an obsolete authorized snapshot.
                        self.assertIsNone(con.execute('SELECT revokedAt FROM AdminSession').fetchone()[0]);con.commit()
                        observations.append(dict(control='unsafe_readonly_replay_committed'))
                finally:self.model.close_connection(con)
            def mutate():
                self.assertTrue(read.wait(3))
                con=self.model.connect()
                try:con.execute('BEGIN IMMEDIATE');con.execute('UPDATE AdminSession SET revokedAt=1');con.commit();changed.set()
                finally:self.model.close_connection(con)
            self.threads(stale,mutate)
        self.assertEqual(self.model.snapshot()[2],0)
        print(json.dumps({'walEvidence':observations}))

    def test_authorizer_blocks_attach_vacuum_extension_and_unsafe_pragma(self):
        con=self.model.connect()
        outside=self.model.root/'forbidden.sqlite'
        try:
            for sql,parameters in [('ATTACH DATABASE ? AS extra',(str(outside),)),('VACUUM INTO ?',(str(outside),)),("SELECT load_extension('nonexistent')",()),('PRAGMA writable_schema=ON',())]:
                with self.assertRaises(sqlite3.DatabaseError):con.execute(sql,parameters)
            self.assertFalse(outside.exists())
            self.assertEqual(len(con.execute('PRAGMA database_list').fetchall()),1)
            # Even explicitly enabling C extensions does not permit SQL load_extension.
            con.enable_load_extension(True)
            with self.assertRaises(sqlite3.DatabaseError):con.execute("SELECT load_extension('nonexistent')")
        finally:self.model.close_connection(con)

    def test_no_external_path_or_connection_accepted(self):
        with self.assertRaises(TypeError):p.TemporaryPrototype(path='production.sqlite')
        outside=sqlite3.connect(':memory:')
        try:
            with self.assertRaisesRegex(p.Rejected,'unregistered_connection'):self.model.check_connection(outside)
        finally:outside.close()
        self.assertTrue(self.model.root.name.startswith('t35-prototype-'))

    def test_database_identity_substitution_refuses_connect(self):
        backup=self.model.root/'held.sqlite'
        self.model.path.rename(backup)
        try:
            self.model.path.touch(exist_ok=False)
            with self.assertRaisesRegex(p.Rejected,'unowned_database'):self.model.connect()
        finally:
            self.model.path.unlink()
            backup.rename(self.model.path)

    def test_root_junction_substitution_refuses_connect_and_cleanup(self):
        original=self.model.root
        held=original.with_name(original.name+'-held')
        self.assertEqual(original.parent,held.parent)
        original.rename(held)
        with tempfile.TemporaryDirectory(prefix='t35-outside-') as external:
            sentinel=Path(external)/'sentinel';sentinel.write_text('preserve')
            linked=False
            try:
                if os.name=='nt':
                    linked=subprocess.run(['cmd','/c','mklink','/J',str(original),external],capture_output=True).returncode==0
                else:original.symlink_to(external,target_is_directory=True);linked=True
                if not linked:self.skipTest('root junction creation unavailable; not claimed tested')
                with self.assertRaisesRegex(p.Rejected,'unowned_root'):self.model.connect()
                with self.assertRaisesRegex(p.Rejected,'unowned_root'):self.model.close()
                self.assertEqual(sentinel.read_text(),'preserve')
            finally:
                if linked:
                    if os.name=='nt':os.rmdir(original)
                    else:original.unlink()
                held.rename(original)

    def test_cleanup_closes_connections_before_deleting_owned_directory(self):
        con=self.model.connect();root=self.model.root
        self.model.close()
        with self.assertRaises(sqlite3.ProgrammingError):con.execute('SELECT 1')
        self.assertFalse(root.exists())
        # The unittest cleanup must be idempotent after a deliberate close.
        self.model.close=lambda:None

    def test_cleanup_refuses_symlinks_or_windows_junction(self):
        with tempfile.TemporaryDirectory(prefix='t35-outside-') as external:
            sentinel=Path(external)/'sentinel';sentinel.write_text('preserve')
            alias=self.model.root/'alias'
            if os.name=='nt':
                created=subprocess.run(['cmd','/c','mklink','/J',str(alias),external],capture_output=True).returncode==0
            else:
                alias.symlink_to(external,target_is_directory=True);created=True
            if not created:self.skipTest('junction creation unavailable; not claimed tested')
            try:
                with self.assertRaisesRegex(p.Rejected,'unsafe_cleanup_entry'):self.model.close()
                self.assertEqual(sentinel.read_text(),'preserve')
            finally:
                if os.name=='nt':os.rmdir(alias)
                else:alias.unlink()

if __name__=='__main__':unittest.main(verbosity=2)
