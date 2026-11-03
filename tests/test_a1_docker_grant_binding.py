import hashlib,json,sqlite3,sys,tempfile,threading,unittest
from contextlib import closing
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_docker_grant_binding import DockerGrantBinding,BindingError

class BindingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);path=Path(self.tmp.name)/'worker.db';path.touch();self.journal=DockerGrantBinding(path);self.journal.provision()
        self.image='sha256:'+'a'*64;self.manifest={'runId':'run1','revisionId':'rev1','userId':'user1','projectId':'project1','imageDigest':self.image}
        raw=json.dumps(self.manifest,separators=(',',':'));digest=hashlib.sha256(b'bioagent-approved-content-v1\n'+raw.encode()).hexdigest()
        self.grant={'runId':'run1','revisionId':'rev1','userId':'user1','projectId':'project1','approvedContentDigest':digest,'manifestJson':raw,'state':'claimed','executionId':'exec1','instance':'inst1','startNonce':'nonce1','epoch':1,'leaseUntil':1000,'cancelPending':0,'terminalReason':None,'dispatchId':'f'*64}
        self.holder={k:self.grant[k] for k in ('executionId','instance','startNonce','epoch')};self.args={'daemon_identity':'b'*64,'image_digest':self.image,'owner':'c'*64}
    def test_initial_bind_and_same_holder_replay_only(self):
        self.assertEqual(self.journal.prepare(self.grant,**self.args),'prepared')
        self.assertEqual(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'bound')
        self.assertEqual(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'reconcile_only')
        self.assertEqual(self.journal.prepare({**self.grant,'leaseUntil':2000},**self.args),'reconcile_only')
    def test_holder_daemon_and_container_conflicts_fail(self):
        self.journal.prepare(self.grant,**self.args)
        with self.assertRaisesRegex(BindingError,'binding_conflict'):self.journal.prepare({**self.grant,'startNonce':'other'},**self.args)
        with self.assertRaisesRegex(BindingError,'binding_conflict'):self.journal.prepare(self.grant,**{**self.args,'daemon_identity':'e'*64})
        with self.assertRaisesRegex(BindingError,'holder_mismatch'):self.journal.bind_container('run1','rev1',{**self.holder,'epoch':2},'d'*64,dispatch_id='f'*64)
        self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64)
        with self.assertRaisesRegex(BindingError,'container_conflict'):self.journal.bind_container('run1','rev1',self.holder,'e'*64,dispatch_id='f'*64)
    def test_cancel_unknown_and_unsigned_extra_fields_fail(self):
        for value in ({**self.grant,'cancelPending':1},{**self.grant,'state':'unknown'},{**self.grant,'organizationId':'invented'}):
            with self.assertRaisesRegex(BindingError,'claim_invalid'):self.journal.prepare(value,**self.args)
    def test_manifest_and_image_binding(self):
        with self.assertRaisesRegex(BindingError,'manifest_digest_mismatch'):self.journal.prepare({**self.grant,'manifestJson':self.grant['manifestJson']+' '},**self.args)
        with self.assertRaisesRegex(BindingError,'manifest_binding_mismatch'):self.journal.prepare(self.grant,**{**self.args,'image_digest':'sha256:'+'e'*64})
    def test_concurrent_same_holder_never_prepares_twice(self):
        gate=threading.Barrier(2);results=[]
        def attempt():
            gate.wait()
            try:results.append(self.journal.prepare(self.grant,**self.args))
            except Exception as exc:results.append(type(exc).__name__)
        threads=[threading.Thread(target=attempt) for _ in range(2)]
        for t in threads:t.start()
        for t in threads:t.join(3)
        self.assertTrue(all(not t.is_alive() for t in threads));self.assertEqual(sorted(results),['prepared','reconcile_only'])
    def test_concurrent_different_holder_has_one_winner(self):
        gate=threading.Barrier(2);results=[]
        def attempt(grant):
            gate.wait()
            try:results.append(self.journal.prepare(grant,**self.args))
            except BindingError as exc:results.append(str(exc))
        threads=[threading.Thread(target=attempt,args=(g,)) for g in (self.grant,{**self.grant,'startNonce':'other'})]
        for t in threads:t.start()
        for t in threads:t.join(3)
        self.assertTrue(all(not t.is_alive() for t in threads));self.assertEqual(sorted(results),['binding_conflict','prepared'])
    def test_quarantined_late_id_is_recorded_without_reactivation(self):
        self.journal.prepare(self.grant,**self.args)
        self.assertEqual(self.journal.quarantine('run1','rev1',self.holder,dispatch_id='f'*64),'quarantined')
        self.assertEqual(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'quarantined')
        self.assertEqual(self.journal.prepare(self.grant,**self.args),'reconcile_only')
        with closing(sqlite3.connect(self.journal.path)) as db:
            self.assertEqual(db.execute('SELECT localState,containerId FROM docker_grant_binding').fetchone(),('quarantined','d'*64))
        with self.assertRaisesRegex(BindingError,'container_conflict'):self.journal.bind_container('run1','rev1',self.holder,'e'*64,dispatch_id='f'*64)
    def test_bound_container_can_be_quarantined_without_losing_id(self):
        self.journal.prepare(self.grant,**self.args)
        self.assertEqual(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'bound')
        self.assertEqual(self.journal.quarantine('run1','rev1',self.holder,dispatch_id='f'*64),'quarantined')
        with closing(sqlite3.connect(self.journal.path)) as db:self.assertEqual(db.execute('SELECT localState,containerId FROM docker_grant_binding').fetchone(),('quarantined','d'*64))
    def test_quarantine_and_late_id_concurrent_stays_quarantined(self):
        self.journal.prepare(self.grant,**self.args);gate=threading.Barrier(2);results=[]
        def bind():
            gate.wait();results.append(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64))
        def quarantine():
            gate.wait();results.append(self.journal.quarantine('run1','rev1',self.holder,dispatch_id='f'*64))
        ts=[threading.Thread(target=bind),threading.Thread(target=quarantine)]
        for t in ts:t.start()
        for t in ts:t.join(3)
        self.assertTrue(all(not t.is_alive() for t in ts));self.assertEqual(len(results),2)
        with closing(sqlite3.connect(self.journal.path)) as db:self.assertEqual(db.execute('SELECT localState,containerId FROM docker_grant_binding').fetchone(),('quarantined','d'*64))
    def test_boolean_epoch_cannot_impersonate_holder(self):
        self.journal.prepare(self.grant,**self.args)
        with self.assertRaisesRegex(BindingError,'holder_invalid'):self.journal.quarantine('run1','rev1',{**self.holder,'epoch':True},dispatch_id='f'*64)
        with self.assertRaisesRegex(BindingError,'holder_invalid'):self.journal.bind_container('run1','rev1',{**self.holder,'epoch':True},'d'*64,dispatch_id='f'*64)
    def test_v2_dispatch_id_mismatch_and_local_stop_are_reconcile_only(self):
        self.journal.prepare(self.grant,**self.args)
        with self.assertRaisesRegex(BindingError,'binding_conflict'):self.journal.prepare({**self.grant,'dispatchId':'e'*64},**self.args)
        self.assertEqual(self.journal.request_local_stop('run1','rev1',self.holder,dispatch_id='f'*64),'local_stop_recorded')
        self.assertEqual(self.journal.request_local_stop('run1','rev1',self.holder,dispatch_id='f'*64),'local_stop_recorded')
        self.assertEqual(self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'quarantined')
        self.assertEqual(self.journal.prepare(self.grant,**self.args),'reconcile_only')
    def test_missing_or_wrong_holder_cannot_create_local_stop(self):
        with self.assertRaisesRegex(BindingError,'holder_mismatch'):self.journal.request_local_stop('run1','rev1',self.holder,dispatch_id='f'*64)
        self.journal.prepare(self.grant,**self.args)
        with self.assertRaisesRegex(BindingError,'holder_mismatch'):self.journal.request_local_stop('run1','rev1',{**self.holder,'startNonce':'different'},dispatch_id='f'*64)
    def test_stale_dispatch_id_cannot_bind_or_change_stop_state(self):
        self.journal.prepare(self.grant,**self.args)
        with self.assertRaisesRegex(BindingError,'holder_mismatch'):
            self.journal.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='e'*64)
        with self.assertRaisesRegex(BindingError,'holder_mismatch'):
            self.journal.request_local_stop('run1','rev1',self.holder,dispatch_id='e'*64)
        with closing(sqlite3.connect(self.journal.path)) as db:self.assertEqual(db.execute('SELECT localState,containerId FROM docker_grant_binding').fetchone(),('prepared',None))
    def test_local_stop_survives_journal_reopen_and_late_id(self):
        self.journal.prepare(self.grant,**self.args);self.journal.request_local_stop('run1','rev1',self.holder,dispatch_id='f'*64)
        reopened=DockerGrantBinding(self.journal.path)
        self.assertEqual(reopened.prepare(self.grant,**self.args),'reconcile_only')
        self.assertEqual(reopened.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64),'quarantined')
        with closing(sqlite3.connect(reopened.path)) as db:self.assertEqual(db.execute('SELECT localState,dispatchId FROM docker_grant_binding').fetchone(),('quarantined','f'*64))
    def test_node_approved_content_vector_has_identical_digest(self):
        fixture=json.loads((Path(__file__).parent/'fixtures'/'a1-approved-content-vector.json').read_text(encoding='utf-8'))
        manifest=fixture['manifest'];grant={**self.grant,**{k:manifest[k] for k in ('runId','revisionId','userId','projectId')},'manifestJson':fixture['canonical'],'approvedContentDigest':fixture['digest']}
        self.assertEqual(self.journal.prepare(grant,**{**self.args,'image_digest':manifest['imageDigest']}),'prepared')
    def test_unverified_caller_is_not_checked_here(self):
        # The store only binds provided bytes; this is not an approval verifier.
        self.assertEqual(self.journal.prepare(self.grant,**self.args),'prepared')

if __name__=='__main__':unittest.main()
