"""Host-only real vault -> sealed memfd fixture; no Docker or real approval."""
import hashlib, io, multiprocessing, os, sys, tempfile, unittest, uuid
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from scientific_data import ScientificDataStore
from a1_docker_input_bridge import seal_vault_snapshot

@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'memfd_create'), 'Linux memfd required')
class InputBridgeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.store=ScientificDataStore(Path(self.temp.name)/'data'); self.payload=b'test-approved-input\n'
        ctx={'runId':str(uuid.uuid4()),'revision':1,'inputHash':'a'*64,'ownerId':'owner','projectId':'project'}
        self.identity={**ctx,'fileId':'file1','name':'input.txt','sha256':hashlib.sha256(self.payload).hexdigest(),'sizeBytes':len(self.payload)}
        self.snapshot={**ctx,'inputs':[self.identity]}; self.receipt=self.store.upload(self.identity,io.BytesIO(self.payload),len(self.payload))
        self.approvals=[]
    def invoke(self, *, authorize=None, receipt=None):
        return seal_vault_snapshot(store=self.store,snapshot=self.snapshot,receipts=[self.receipt if receipt is None else receipt],run_id=self.snapshot['runId'],revision=1,input_hash='a'*64,file_ids=['file1'],authorize=authorize or self.approvals.append)
    def test_real_vault_bytes_are_sealed_and_close_is_idempotent(self):
        sealed=self.invoke(); self.addCleanup(sealed.close); fd=sealed.descriptors['f_file1']
        self.assertEqual(os.read(fd,1024),self.payload)
        with self.assertRaises(OSError): os.write(fd,b'x')
        self.assertEqual(len(self.approvals),1); sealed.close(); sealed.close()
    def test_denied_approval_prevents_access(self):
        def deny(_): raise PermissionError('not approved')
        with patch.object(self.store, 'resolve', side_effect=AssertionError('resolve must not run')):
            with self.assertRaises(PermissionError): self.invoke(authorize=deny)
    def test_replaced_fifo_is_rejected_without_blocking(self):
        objects=self.store.resolve(self.snapshot,[self.receipt]); path=objects['f_file1'][0]
        os.unlink(path); os.mkfifo(path,0o400)
        ctx=multiprocessing.get_context('fork'); queue=ctx.Queue()
        def child():
            try: self.invoke(); queue.put('unexpected_success')
            except Exception: queue.put('rejected')
        process=ctx.Process(target=child); process.start(); process.join(3)
        if process.is_alive():
            process.terminate(); process.join(3); self.fail('vault resolution blocked on FIFO')
        self.assertEqual(process.exitcode,0); self.assertEqual(queue.get(timeout=1),'rejected')

    def test_wrong_receipt_or_changed_selection_is_rejected(self):
        with self.assertRaises(Exception): self.invoke(receipt={**self.receipt,'identityDigest':'b'*64})
        with self.assertRaises(Exception):
            seal_vault_snapshot(store=self.store,snapshot=self.snapshot,receipts=[self.receipt],run_id=self.snapshot['runId'],revision=1,input_hash='a'*64,file_ids=['other'],authorize=self.approvals.append)

if __name__=='__main__': unittest.main()
