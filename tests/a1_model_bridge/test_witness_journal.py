import os
import pathlib
import sqlite3
import sys
import tempfile
import unittest
import threading
import subprocess
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path[:0]=[str(WORKER),str(pathlib.Path(__file__).resolve().parent)]
from test_primitives import fixture
from model_ledger import ModelLedger,Approval,RateCard,PromptTokenCeiling,Usage,LedgerError
from a1_model_ledger_witness import LedgerWitness
from a1_guardian_model_journal import Journal
from a1_model_registration import binding_digest

class WitnessTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);os.chmod(self.tmp.name,0o700)
        provision=ModelLedger.create_guardian(pathlib.Path(self.tmp.name)/'ledger.db')
        self.ledger=ModelLedger.open_guardian(provision.path,provision.guardian_identity()['ledgerInstanceId'])
        self.lease=self.ledger.acquire_broker_lease()
        self.addCleanup(self.lease.close)
        _,envelope=fixture();self.identity=envelope['identity'];b=self.identity['binding'];h='a'*64
        b['runId']='run-test';self.identity['bindingDigest']=binding_digest(b)
        approval=Approval(b['runId'],'1',h,'deepseek-chat','rate1',1000,4,100,100,'test-validator',h)
        rate=RateCard('deepseek-chat','rate1',1000000,1000000)
        self.cap=self.ledger.issue_control_approval(approval,rate)
        registration=self.ledger.register_guardian(approval,rate,b,h,h)
        self.identity['registrationDigest']=registration['registrationDigest']
        self.identity['deploymentPin']['ledgerInstanceId']=registration['ledgerInstanceId']
        self.witness=LedgerWitness(self.ledger)
    def reserve(self):
        i=self.identity
        return self.ledger.reserve(i['binding']['runId'],'1',i['requestId'],self.cap,i['providerBodySha256'],PromptTokenCeiling(4,'test-validator',i['providerBodySha256']),8)
    def test_real_absent_reserved_settled(self):
        projection,_=self.witness.read(self.identity);self.assertEqual(projection['presence'],'absent')
        self.assertTrue(self.reserve().is_new)
        projection,_=self.witness.read(self.identity);self.assertEqual(projection['call']['status'],'reserved');self.assertEqual(projection['approval']['reservedCostMicrofen'],12)
        i=self.identity;self.ledger.finalize(i['binding']['runId'],'1',i['requestId'],self.cap,i['providerBodySha256'],Usage(2,3),b'actual-response')
        projection,response=self.witness.read(i);self.assertEqual(response,b'actual-response');self.assertEqual(projection['call']['actualCostMicrofen'],5);self.assertEqual(projection['approval']['reservedCostMicrofen'],0)
    def test_overrun_not_normalized(self):
        self.reserve();i=self.identity
        with self.assertRaises(LedgerError):self.ledger.finalize(i['binding']['runId'],'1',i['requestId'],self.cap,i['providerBodySha256'],Usage(5,3),b'response')
        p,_=self.witness.read(i);self.assertEqual(p['call']['status'],'overrun');self.assertEqual(p['approval']['reservedCostMicrofen'],12);self.assertIsNone(p['call']['actualCostMicrofen'])
    def test_lease_loss_fails(self):
        self.lease.close()
        with self.assertRaises(LedgerError):self.witness.read(self.identity)
    def test_registration_mismatch(self):
        self.identity['registrationDigest']='f'*64
        with self.assertRaises(RuntimeError):self.witness.read(self.identity)

    def test_midread_close_drains_and_other_process_cannot_acquire(self):
        entered=threading.Event();release=threading.Event();closed=threading.Event();results=[]
        original=self.ledger._verify_guardian_identity
        def paused(db):
            original(db)
            if not entered.is_set():
                entered.set()
                if not release.wait(5):raise RuntimeError('test_reader_timeout')
        self.ledger._verify_guardian_identity=paused
        def reader():
            try:results.append(self.witness.read(self.identity))
            except BaseException as error:results.append(error)
        def closer():self.lease.close();closed.set()
        read_thread=threading.Thread(target=reader);close_thread=threading.Thread(target=closer)
        read_thread.start()
        try:
            self.assertTrue(entered.wait(2));close_thread.start()
            self.assertFalse(closed.wait(0.1))
            code="import sys;sys.path.insert(0,sys.argv[1]);from model_ledger import ModelLedger,LedgerError\nl=ModelLedger.open_guardian(sys.argv[2],sys.argv[3])\ntry:\n lease=l.acquire_broker_lease()\nexcept LedgerError:\n sys.exit(2)\nlease.close()"
            args=[sys.executable,'-B','-c',code,str(WORKER),str(self.ledger.path),self.ledger._expected_ledger_instance]
            self.assertEqual(subprocess.run(args,capture_output=True,timeout=3).returncode,2)
        finally:
            release.set();read_thread.join(3)
            if close_thread.ident is not None:close_thread.join(3)
        self.assertTrue(closed.is_set());self.assertEqual(len(results),1);self.assertIsInstance(results[0],tuple)
        self.assertEqual(subprocess.run(args,capture_output=True,timeout=3).returncode,0)

    def test_nested_reader_reentrant_close_rejected_without_lease_loss(self):
        code="import sys;sys.path.insert(0,sys.argv[1]);from model_ledger import ModelLedger,LedgerError\nl=ModelLedger.open_guardian(sys.argv[2],sys.argv[3])\ntry:\n lease=l.acquire_broker_lease()\nexcept LedgerError:\n sys.exit(2)\nlease.close()"
        args=[sys.executable,'-B','-c',code,str(WORKER),str(self.ledger.path),self.ledger._expected_ledger_instance]
        with self.ledger.guardian_witness_connection() as db:
            with self.ledger.guardian_witness_connection():
                with self.assertRaises(LedgerError) as error:self.lease.close()
                self.assertEqual(error.exception.code,'ledger_broker_reader_active')
                self.assertIsNotNone(self.lease.fd)
                self.assertEqual(subprocess.run(args,capture_output=True,timeout=3).returncode,2)
            with self.assertRaises(LedgerError):self.lease.close()
            self.assertEqual(db.execute('SELECT COUNT(*) FROM guardian_identity').fetchone()[0],1)
            self.assertEqual(subprocess.run(args,capture_output=True,timeout=3).returncode,2)
        self.lease.close()
        self.assertEqual(subprocess.run(args,capture_output=True,timeout=3).returncode,0)

@unittest.skipUnless(os.name=='posix','requires real POSIX permissions/fsync; no platform spoof')
class JournalTests(unittest.TestCase):
    def test_allocation_rejects_binding_generation_mismatch(self):
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory,0o700);journal=Journal(pathlib.Path(directory)/'journal.db','b'*64,create=True)
            _,e=fixture();template={k:v for k,v in e['identity'].items() if k not in ('sequence','requestId','operationId')}
            with self.assertRaises(RuntimeError):journal.allocate(template)
    def test_dropped_trigger_rejected_on_reopen_and_existing_object(self):
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory,0o700);path=pathlib.Path(directory)/'journal.db';journal=Journal(path,'a'*64,create=True)
            with sqlite3.connect(path) as db:db.execute('DROP TRIGGER events_DELETE')
            with self.assertRaises(RuntimeError):Journal(path,'a'*64)
            with self.assertRaises(RuntimeError):journal.pending_requests()

    def test_uri_special_characters_target_exact_inode(self):
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory,0o700);path=pathlib.Path(directory)/'journal?#%test.db'
            journal=Journal(path,'a'*64,create=True)
            self.assertEqual(journal.inode,(path.stat().st_dev,path.stat().st_ino))
            with sqlite3.connect(path) as db:self.assertEqual(db.execute('SELECT instance FROM identity').fetchone()[0],journal.instance)
            self.assertEqual(Journal(path,'a'*64).instance,journal.instance)
            self.assertFalse((path.parent/'journal').exists())

    def test_restart_no_rearm_and_sql_mutation(self):
        with tempfile.TemporaryDirectory() as directory:
            os.chmod(directory,0o700);path=pathlib.Path(directory)/'journal.db'
            journal=Journal(path,'a'*64,create=True)
            _,e=fixture();template={k:v for k,v in e['identity'].items() if k not in ('sequence','requestId','operationId')}
            state=journal.allocate(template);request=state['identity']['requestId']
            journal.append(request,'reserve_attempted',{});journal.append(request,'reservation_observed',{});journal.append(request,'sending_consumed',{})
            restarted=Journal(path,'a'*64)
            with self.assertRaises(sqlite3.IntegrityError):restarted.append(request,'sending_consumed',{})
            with self.assertRaises(RuntimeError):restarted.allocate(template)
            for statement in ('UPDATE events SET kind=kind','DELETE FROM events','INSERT OR REPLACE INTO events SELECT * FROM events','INSERT OR REPLACE INTO allocations SELECT * FROM allocations'):
                with sqlite3.connect(path) as db,self.assertRaises(sqlite3.IntegrityError):db.execute(statement)
            restarted.quarantine(request,'reservation_unresolved')
            with self.assertRaises(RuntimeError):restarted.allocate(template)

if __name__=='__main__':unittest.main()
