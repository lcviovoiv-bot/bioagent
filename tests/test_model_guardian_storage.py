"""Real SQLite identity/seal/registration checks; no provider/network calls."""
import dataclasses,hashlib,json,sqlite3,sys,tempfile,threading,unittest
from contextlib import closing
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from model_ledger import ModelLedger,LedgerError,Approval,RateCard,PromptTokenCeiling,Usage
from a1_model_registration import binding_digest,registration_digest

class GuardianStorageTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/'guardian.db';self.path.parent.chmod(0o700)
        self.ledger=ModelLedger.create_guardian(self.path)
        self.identity=self.ledger.guardian_identity();self.leases=[]
        self.lease=self.ledger.acquire_broker_lease();self.leases.append(self.lease)
        self.addCleanup(lambda:[lease.close() for lease in self.leases])
        self.approval=Approval('run','1','a'*64,'deepseek-chat','fixture-rates',1000,10,100,10,'fixture-validator','b'*64)
        self.rate=RateCard('deepseek-chat','fixture-rates',1000000,2000000)
        self.cap=self.ledger.issue_control_approval(self.approval,self.rate)
        self.binding={'runId':'run','revisionId':'revision-identity','revision':1,'userId':'owner','projectId':'project','dispatchId':'dispatch','executionId':'execution','instance':'instance','startNonce':'nonce','epoch':1,'guardianGeneration':'c'*64,'storageGeneration':'d'*64,'requestDigest':'e'*64,'approvedContentDigest':'b'*64,'modelPolicyHash':'f'*64}
    def reserve(self,name='request',ledger=None,cap=None):
        return (ledger or self.ledger).reserve('run','1',name,cap or self.cap,'1'*64,PromptTokenCeiling(10,'fixture-validator','1'*64),5)
    def register(self,**changes):
        args={'approval':self.approval,'rate':self.rate,'binding':self.binding,'context_registry_digest':'2'*64,'provider_profile_digest':'3'*64};args.update(changes)
        return self.ledger.register_guardian(**args)
    def test_instance_survives_restart_and_wrong_expected_pin_refused(self):
        opened=ModelLedger.open_guardian(self.path,self.identity['ledgerInstanceId'])
        self.assertEqual(opened.guardian_identity(),self.identity)
        with self.assertRaises(LedgerError):ModelLedger.open_guardian(self.path,'0'*64)
        with self.assertRaises(LedgerError):ModelLedger.create_guardian(self.path)
    def test_legacy_populated_and_empty_files_not_migrated_or_reset(self):
        for name,initialize in (('legacy',True),('empty',False)):
            path=self.path.parent/name
            if initialize:ModelLedger(path)
            else:path.write_bytes(b'')
            before=path.read_bytes()
            with self.assertRaises(LedgerError):ModelLedger.open_guardian(path,'0'*64)
            self.assertEqual(path.read_bytes(),before)
            with self.assertRaises(LedgerError):ModelLedger.create_guardian(path)
            self.assertEqual(path.read_bytes(),before)
    def test_replaced_and_missing_database_refuse_without_creating_new_file(self):
        self.lease.close();self.path.unlink()
        with self.assertRaises(LedgerError):self.ledger.guardian_identity()
        self.assertFalse(self.path.exists())
        other=ModelLedger.create_guardian(self.path)
        self.assertNotEqual(other.guardian_identity()['ledgerInstanceId'],self.identity['ledgerInstanceId'])
        with self.assertRaises(LedgerError):self.ledger.guardian_identity()
        with self.assertRaises(LedgerError):ModelLedger.open_guardian(self.path,self.identity['ledgerInstanceId'])
    def test_registration_binds_actual_rates_approval_and_full_identity(self):
        registration=self.register()
        self.assertEqual(self.register(),registration)
        self.assertEqual(registration['bindingDigest'],binding_digest(self.binding))
        metadata={k:v for k,v in registration.items() if k!='registrationDigest'}
        self.assertEqual(registration_digest(metadata),registration['registrationDigest'])
        for key,value in (('input_microfen_per_million',999),('output_microfen_per_million',999),('version','other'),('model','other')):
            with self.subTest(key=key),self.assertRaises(LedgerError):self.register(rate=dataclasses.replace(self.rate,**{key:value}))
        for key,value in (('max_cost_microfen',999),('max_requests',9),('max_prompt_tokens',99),('max_completion_tokens',9),('prompt_validator_id','other'),('approved_input_hash','9'*64)):
            with self.subTest(key=key),self.assertRaises(LedgerError):self.register(approval=dataclasses.replace(self.approval,**{key:value}))
        for key,value in (('instance','other'),('revisionId','other'),('epoch',2),('modelPolicyHash','9'*64),('storageGeneration','9'*64)):
            with self.subTest(key=key),self.assertRaises(LedgerError):self.register(binding={**self.binding,key:value})
        with self.assertRaises(LedgerError):self.register(context_registry_digest='9'*64)
        with self.assertRaises(LedgerError):self.register(provider_profile_digest='9'*64)
        self.assertEqual(self.ledger.guardian_registration_controller('run','1'),registration)
    def test_identity_and_registration_reject_update_delete_replace(self):
        self.register()
        with closing(sqlite3.connect(self.path)) as db:
            for sql in ("UPDATE guardian_identity SET instance_id='"+'0'*64+"'",'DELETE FROM guardian_identity',
                        'INSERT OR REPLACE INTO guardian_identity SELECT * FROM guardian_identity',
                        'DELETE FROM guardian_registrations','UPDATE guardian_registrations SET revision=\'2\'',
                        'INSERT OR REPLACE INTO guardian_registrations SELECT * FROM guardian_registrations'):
                with self.subTest(sql=sql),self.assertRaises(sqlite3.IntegrityError):db.execute(sql)
    def test_schema_tampering_detected_on_next_connection(self):
        with closing(sqlite3.connect(self.path)) as db:db.execute('DROP TRIGGER guardian_identity_no_delete')
        with self.assertRaises(LedgerError):self.ledger.guardian_identity()
    def test_seal_preserves_quotes_issuance_and_allows_restart_late_finalize(self):
        self.register();reserved=self.reserve()
        self.ledger.seal_new_reservations_controller('run','1')
        self.ledger.seal_new_reservations_controller('run','1')
        with self.assertRaisesRegex(LedgerError,'ledger_run_closed'):self.reserve('second')
        summary=self.ledger.usage_summary_controller('run','1')
        self.assertEqual(summary['reservedCostMicrofen'],reserved.reserved_cost_microfen)
        self.assertFalse(summary['reconciliationReady'])
        self.lease.close();opened=ModelLedger.open_guardian(self.path,self.identity['ledgerInstanceId'])
        lease=opened.acquire_broker_lease();self.leases.append(lease)
        self.assertEqual(lease.recovered_calls,1)
        cap=opened.issue_control_approval(self.approval,self.rate);self.assertEqual(cap,self.cap)
        self.assertEqual(opened.usage_receipt('run','1',cap)['calls'][0]['status'],'unknown')
        settled=opened.finalize('run','1','request',cap,'1'*64,Usage(2,1),b'fixture-response')
        self.assertEqual(settled.status,'settled')
        self.assertEqual(opened.get_cached_response('run','1','request',cap,'1'*64).cached_response,b'fixture-response')
        with self.assertRaisesRegex(LedgerError,'ledger_run_closed'):self.reserve('third',opened,cap)
        with closing(sqlite3.connect(self.path)) as db:self.assertEqual(db.execute('SELECT count(*) FROM control_issuance').fetchone()[0],1)
    def test_exclusive_lease_required_for_guardian_issue_and_reserve(self):
        other=ModelLedger.open_guardian(self.path,self.identity['ledgerInstanceId'])
        with self.assertRaises(LedgerError):other.acquire_broker_lease()
        with self.assertRaises(LedgerError):other.issue_control_approval(self.approval,self.rate)
        with self.assertRaises(LedgerError):self.reserve(ledger=other)
    def test_legacy_constructor_rejects_active_guardian_without_mutating_bytes(self):
        self.register();self.reserve()
        before=self.path.read_bytes()
        with self.assertRaisesRegex(LedgerError,'ledger_guardian_open_required'):
            ModelLedger(self.path)
        self.assertEqual(self.path.read_bytes(),before)
        self.assertEqual(self.ledger.usage_receipt('run','1',self.cap)['calls'][0]['status'],'reserved')

    def test_legacy_rejects_partial_guardian_metadata_before_any_initializer(self):
        definitions=(
            'CREATE TABLE guardian_identity(x)',
            'CREATE TABLE guardian_registrations(x)',
            'CREATE TABLE GUARDIAN_unfinished(x)',
            'CREATE VIEW guardian_identity AS SELECT 1',
            'CREATE TABLE ordinary(x); CREATE TRIGGER guardian_leftover AFTER INSERT ON ordinary BEGIN SELECT 1; END',
        )
        for index,definition in enumerate(definitions):
            path=self.path.parent/f'partial-{index}.db'
            with closing(sqlite3.connect(path)) as db:db.executescript(definition)
            path.chmod(0o600);before=path.read_bytes()
            with self.subTest(definition=definition):
                with self.assertRaisesRegex(LedgerError,'ledger_guardian_open_required'):ModelLedger(path)
                self.assertEqual(path.read_bytes(),before)

    def test_legacy_rechecks_mode_on_each_connection(self):
        path=self.path.parent/'legacy-recheck.db';legacy=ModelLedger(path)
        with closing(sqlite3.connect(path)) as db:db.execute('CREATE TABLE guardian_identity(x)')
        before=path.read_bytes()
        with self.assertRaisesRegex(LedgerError,'ledger_guardian_open_required'):
            legacy.issue_control_approval(self.approval,self.rate)
        self.assertEqual(path.read_bytes(),before)

    def test_corrupt_guardian_identity_or_schema_cannot_fall_back_to_legacy(self):
        for mutation in ('DROP TRIGGER guardian_identity_no_delete',
                         'DROP TRIGGER guardian_identity_no_update; UPDATE guardian_identity SET instance_id="0000000000000000000000000000000000000000000000000000000000000000"'):
            with self.subTest(mutation=mutation):
                path=self.path.parent/('corrupt-'+str(len(mutation))+'.db')
                ledger=ModelLedger.create_guardian(path);identity=ledger.guardian_identity()
                with closing(sqlite3.connect(path)) as db:db.executescript(mutation)
                before=path.read_bytes()
                with self.assertRaises(LedgerError):ModelLedger.open_guardian(path,identity['ledgerInstanceId'])
                with self.assertRaisesRegex(LedgerError,'ledger_guardian_open_required'):ModelLedger(path)
                self.assertEqual(path.read_bytes(),before)

    def test_unlocked_recovery_cannot_change_active_reservation(self):
        self.reserve()
        other=ModelLedger.open_guardian(self.path,self.identity['ledgerInstanceId'])
        before=self.path.read_bytes()
        with self.assertRaisesRegex(LedgerError,'ledger_broker_ownership_unavailable'):
            other.recover_interrupted_calls()
        self.assertEqual(self.path.read_bytes(),before)
        receipt=self.ledger.usage_receipt('run','1',self.cap)
        self.assertEqual(receipt['calls'][0]['status'],'reserved')
        self.lease.close()
        lease=other.acquire_broker_lease();self.leases.append(lease)
        self.assertEqual(lease.recovered_calls,1)
        self.assertEqual(other.usage_receipt('run','1',self.cap)['calls'][0]['status'],'unknown')

    def test_same_run_different_revision_cannot_reset_approval(self):
        with self.assertRaises(LedgerError):self.ledger.issue_control_approval(dataclasses.replace(self.approval,revision='2'),self.rate)
    def test_fresh_schema_failure_retains_file_without_partial_schema(self):
        path=self.path.parent/'incomplete.db'
        with patch('model_ledger._BASE_SCHEMA','CREATE TABLE partial(x); INVALID SQL;'):
            with self.assertRaises(LedgerError):ModelLedger.create_guardian(path)
        self.assertTrue(path.exists())
        with closing(sqlite3.connect(path)) as db:self.assertEqual(db.execute('SELECT count(*) FROM sqlite_master').fetchone()[0],0)
        with self.assertRaises(LedgerError):ModelLedger.create_guardian(path)
        with self.assertRaises(LedgerError):ModelLedger.open_guardian(path,'0'*64)
    def test_seal_racing_reserve_never_loses_barrier_or_releases_quote(self):
        gate=threading.Barrier(3);outcomes=[]
        def reserve():
            gate.wait()
            try:outcomes.append(self.reserve())
            except LedgerError as error:outcomes.append(error.code)
        def seal():gate.wait();self.ledger.seal_new_reservations_controller('run','1')
        threads=[threading.Thread(target=reserve),threading.Thread(target=seal)]
        for thread in threads:thread.start()
        gate.wait()
        for thread in threads:thread.join(2);self.assertFalse(thread.is_alive())
        self.assertEqual(len(outcomes),1)
        summary=self.ledger.usage_summary_controller('run','1');self.assertTrue(summary['runClosed'])
        if isinstance(outcomes[0],str):self.assertEqual(outcomes[0],'ledger_run_closed');self.assertEqual(summary['calls'],0)
        else:self.assertEqual(summary['reservedCostMicrofen'],outcomes[0].reserved_cost_microfen)
        with self.assertRaisesRegex(LedgerError,'ledger_run_closed'):self.reserve('post-seal')

if __name__=='__main__':unittest.main()
