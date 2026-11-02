from contextlib import closing
"""Local deterministic journal tests; no claim of real Node/Docker acceptance."""
import sys
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_effect_fence import EffectFence


class FenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.path=str(Path(self.temp.name)/'fence.db')
        self.fence=EffectFence(self.path,'a'*64,'b'*64)
        self.projection={k:k for k in ('runId','revisionId','dispatchId','executionId','instance','startNonce','requestDigest','approvedContentDigest')}
        self.projection.update(revision=1,epoch=1,guardianGeneration='a'*64,storageGeneration='b'*64)
        self.fence.install(self.projection)

    def tearDown(self): self.temp.cleanup()

    def command(self,op='one',phase='create',cid=None):
        c={'operationId':op,'semanticSlot':'container:0','phase':phase,'phasePayloadDigest':'c'*64,
           'guardianGeneration':'a'*64,'storageGeneration':'b'*64,'containerId':cid,'daemonId':'d'*64}
        return c,{**self.projection,**c}

    def send(self,op='one',phase='create',cid=None):
        c,a=self.command(op,phase,cid)
        return self.fence.begin_send(c,a,time.monotonic()+1)

    def test_changed_operation_cannot_mint_second_create(self):
        self.assertTrue(self.send())
        self.fence.finish('one',{'containerId':'e'*64,'daemonId':'d'*64})
        self.assertFalse(self.send('different'))

    def test_concurrent_semantic_slot_has_one_winner(self):
        results=[]
        def attempt(op): results.append(self.send(op))
        threads=[threading.Thread(target=attempt,args=(str(i),)) for i in range(2)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual(sorted(results),[False,True])

    def test_start_requires_created_exact_container(self):
        with self.assertRaises(PermissionError): self.send('start','start','e'*64)
        self.send(); self.fence.finish('one',{'containerId':'e'*64,'daemonId':'d'*64})
        with self.assertRaises(PermissionError): self.send('start','start','f'*64)
        self.assertTrue(self.send('start','start','e'*64))

    def test_stop_before_send_has_no_sending_row(self):
        self.assertEqual(self.fence.stop()['status'],'deny_committed')
        with self.assertRaises(PermissionError): self.send()
        with closing(sqlite3.connect(self.path)) as db, db:
            self.assertEqual(db.execute('SELECT count(*) FROM effect_commands').fetchone()[0],0)

    def test_stop_after_linearization_is_bounded_unknown(self):
        self.send()
        # Simulate a sender blocked outside journal; stop needs no sender lock.
        began=time.monotonic(); stopped=self.fence.stop()
        self.assertLess(time.monotonic()-began,.5)
        self.assertEqual(stopped['status'],'deny_committed')
        self.assertEqual(stopped['drained'],'unknown')
        self.assertEqual(self.fence.status()['status'],'unknown')

    def test_busy_storage_returns_pending_not_deny_ack(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            began=time.monotonic()
            self.assertEqual(self.fence.stop()['status'],'stop_pending')
            self.assertLess(time.monotonic()-began,.6)

    def test_restart_old_generation_never_replays(self):
        self.send()
        restarted=EffectFence(self.path,'f'*64,'b'*64)
        self.assertFalse(restarted._fresh)
        with self.assertRaises(PermissionError): restarted.install({**self.projection,'guardianGeneration':'f'*64})
        with self.assertRaises(PermissionError):
            c,a=self.command('new'); restarted.begin_send(c,a,time.monotonic()+1)
        self.assertFalse(self.send('old-object'))
        with closing(sqlite3.connect(self.path)) as db, db:
            self.assertEqual(db.execute('SELECT state FROM effect_commands').fetchone()[0],'unknown')

    def test_stop_before_bootstrap_cannot_be_lost(self):
        path=str(Path(self.temp.name)/'second.db')
        fence=EffectFence(path,'a'*64,'b'*64)
        fence.stop()
        with self.assertRaises(PermissionError): fence.install(self.projection)

    def test_expired_or_cross_generation_admission_refused(self):
        c,a=self.command()
        with self.assertRaises(PermissionError): self.fence.begin_send(c,a,time.monotonic()-1)
        a['guardianGeneration']='f'*64
        with self.assertRaises(PermissionError): self.fence.begin_send(c,a,time.monotonic()+1)


if __name__=='__main__': unittest.main()
