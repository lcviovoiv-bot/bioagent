"""Synthetic in-process contracts only; no live grant, Docker or watchdog service."""
import hashlib,json,sqlite3,sys,tempfile,unittest
from contextlib import closing
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_docker_grant_binding import DockerGrantBinding
from a1_docker_watchdog import run_once

class Authority:
    def __init__(self,decision,mutate=None):self.decision,self.mutate=decision,mutate
    def claim_stop(self,binding):
        if self.mutate:self.mutate(binding)
        return {'decision':self.decision,'binding':binding}
class Engine:
    def __init__(self,fingerprint='b'*64,info=None,result='confirmed'):
        self.daemon=fingerprint;self.info=info;self.result=result;self.removals=[]
    def fingerprint(self):return self.daemon
    def inspect_exact(self,cid):return self.info or {'containerId':cid,'owner':'c'*64,'imageDigest':'sha256:'+'a'*64,'running':True}
    def stop_remove_exact(self,binding):self.removals.append(binding);return self.result

class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);path=Path(self.tmp.name)/'db';path.touch();self.store=DockerGrantBinding(path);self.store.provision()
        image='sha256:'+'a'*64;manifest={'runId':'run1','revisionId':'rev1','userId':'user1','projectId':'proj1','imageDigest':image};raw=json.dumps(manifest,separators=(',',':'))
        grant={'runId':'run1','revisionId':'rev1','userId':'user1','projectId':'proj1','approvedContentDigest':hashlib.sha256(b'bioagent-approved-content-v1\n'+raw.encode()).hexdigest(),'manifestJson':raw,'state':'claimed','executionId':'exec1','instance':'inst1','startNonce':'nonce1','epoch':1,'leaseUntil':1000,'cancelPending':0,'terminalReason':None,'dispatchId':'f'*64}
        self.holder={k:grant[k] for k in ('executionId','instance','startNonce','epoch')};self.store.prepare(grant,daemon_identity='b'*64,image_digest=image,owner='c'*64);self.store.bind_container('run1','rev1',self.holder,'d'*64,dispatch_id='f'*64)
    def run_watch(self,authority,engine):return run_once(store=self.store,run_id='run1',revision_id='rev1',authority=authority,engine=engine)
    def state(self):
        with closing(sqlite3.connect(self.store.path)) as db:return db.execute('SELECT localState FROM docker_grant_binding').fetchone()[0]
    def test_fenced_stop_exact_removal_never_claims_a1_cleanup(self):
        engine=Engine();result=self.run_watch(Authority('fenced_stop'),engine)
        self.assertEqual((result.state,result.docker_removal,result.a1_cleanup_proof),('docker_removed','confirmed','unknown'));self.assertEqual(len(engine.removals),1);self.assertEqual(self.state(),'quarantined')
    def test_active_does_not_remove_or_quarantine(self):
        engine=Engine();self.assertEqual(self.run_watch(Authority('active'),engine).state,'observed_active');self.assertEqual(engine.removals,[]);self.assertEqual(self.state(),'bound')
    def test_authority_unavailable_or_mismatch_quarantines(self):
        for authority in (None,Authority('unknown'),Authority('fenced_stop',lambda x:x.update(epoch=2))):
            engine=Engine();self.assertEqual(self.run_watch(authority,engine).state,'unknown');self.assertEqual(engine.removals,[]);self.assertEqual(self.state(),'quarantined')
        self.assertEqual(self.run_watch(Authority('active'),Engine()).state,'unknown')
    def test_daemon_change_or_wrong_container_never_removes(self):
        for engine in (Engine(fingerprint='e'*64),Engine(info={'containerId':'d'*64,'owner':'e'*64,'imageDigest':'sha256:'+'a'*64,'running':True})):
            result=self.run_watch(Authority('fenced_stop'),engine);self.assertEqual(result.state,'unknown');self.assertEqual(result.a1_cleanup_proof,'unknown');self.assertEqual(engine.removals,[])
        engine=Engine(result='unknown');result=self.run_watch(Authority('fenced_stop'),engine)
        self.assertEqual(result.state,'unknown');self.assertEqual(result.a1_cleanup_proof,'unknown');self.assertEqual(len(engine.removals),1)
        self.assertEqual(self.state(),'quarantined')
    def test_daemon_generation_changes_after_inspect_never_removes(self):
        engine=Engine();calls=[]
        def fingerprint():
            calls.append(1);return 'b'*64 if len(calls)==1 else 'e'*64
        engine.fingerprint=fingerprint
        self.assertEqual(self.run_watch(Authority('fenced_stop'),engine).state,'unknown')
        self.assertEqual(engine.removals,[]);self.assertEqual(self.state(),'quarantined')
    def test_engine_failure_keeps_quarantine(self):
        engine=Engine()
        def broken(_):raise RuntimeError('daemon unavailable')
        engine.inspect_exact=broken
        self.assertEqual(self.run_watch(Authority('fenced_stop'),engine).state,'unknown')
        self.assertEqual(engine.removals,[]);self.assertEqual(self.state(),'quarantined')
    def test_quarantine_during_active_inspect_is_not_reported_active(self):
        engine=Engine();original=engine.inspect_exact
        def inspect(cid):
            info=original(cid);self.store.quarantine('run1','rev1',self.holder,dispatch_id='f'*64);return info
        engine.inspect_exact=inspect
        self.assertEqual(self.run_watch(Authority('active'),engine).state,'unknown');self.assertEqual(engine.removals,[])
    def test_unknown_create_cannot_be_searched_by_name(self):
        with closing(sqlite3.connect(self.store.path)) as db,db:db.execute("UPDATE docker_grant_binding SET containerId=NULL,localState='quarantined'")
        engine=Engine();self.assertEqual(self.run_watch(Authority('fenced_stop'),engine).state,'unknown');self.assertEqual(engine.removals,[])

if __name__=='__main__':unittest.main()
