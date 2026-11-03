import dataclasses
from contextlib import closing
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_effect_guardian import GuardianBinding
from a1_guardian_model_sender import GuardianModelSender
from ledgered_model_broker import LedgeredModelBroker
from model_broker import BrokerConfig, ModelBroker
from model_ledger import Approval, LedgerError, ModelLedger, RateCard, PromptTokenCeiling, Usage


class ContentDigestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'ledger.db'
        self.ledger = ModelLedger(self.path)
        self.approval = Approval('run','rev','a'*64,'deepseek-chat','v1',100000,5,100,100,'synthetic','b'*64)
        self.rate = RateCard('deepseek-chat','v1',100,100)

    def test_issue_replay_immutable_and_recovery(self):
        cap = self.ledger.issue_control_approval(self.approval, self.rate)
        self.assertEqual(cap, self.ledger.issue_control_approval(self.approval, self.rate))
        self.assertEqual(self.ledger.authorized_approval('run','rev',cap), self.approval)
        self.ledger.validate_registered_approval(self.approval)
        for changed in (dataclasses.replace(self.approval, approved_content_digest=None),
                        dataclasses.replace(self.approval, approved_content_digest='c'*64),
                        dataclasses.replace(self.approval, revision='other')):
            with self.subTest(changed=changed), self.assertRaises(LedgerError) as e:
                self.ledger.issue_control_approval(changed, self.rate)
            self.assertEqual(e.exception.code, 'ledger_approval_immutable')
            with self.assertRaises(LedgerError): self.ledger.validate_registered_approval(changed)
        with self.assertRaises(LedgerError): self.ledger.authorized_approval('run','other',cap)

    def test_old_rows_no_backfill_or_upgrade_and_guardian_denies(self):
        old = dataclasses.replace(self.approval, approved_content_digest=None)
        cap = self.ledger.issue_control_approval(old, self.rate)
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            db.execute('DROP TABLE approval_content_digests')
        self.ledger = ModelLedger(self.path)
        self.assertEqual(self.ledger.authorized_approval('run','rev',cap), old)
        self.assertEqual(self.ledger.issue_control_approval(old, self.rate), cap)
        with self.assertRaises(LedgerError): self.ledger.issue_control_approval(self.approval, self.rate)
        self.assertEqual(self.ledger.usage_receipt('run','rev',cap)['schema'], 1)
        with self.assertRaises(LedgerError): self.ledger.usage_receipt('run','rev',cap,schema=2)
        binding = GuardianBinding('run','rev','user','project','a'*64,'c'*64,'exec','inst','nonce',1,'d'*64,'sha256:'+'e'*64,'f'*64)
        broker = ModelBroker(BrokerConfig('x'*20,'y'*32,'deepseek-chat',frozenset({'deepseek-chat'}),max_response_bytes=47000), lambda *_: b'')
        wrapper = LedgeredModelBroker(self.ledger,broker,old)
        with self.assertRaisesRegex(ValueError, 'guardian_model_binding_invalid'): GuardianModelSender(binding,wrapper,cap)

    def test_guardian_rejects_wrong_content_digest(self):
        cap=self.ledger.register_approval(self.approval,self.rate)
        broker=ModelBroker(BrokerConfig('x'*20,'y'*32,'deepseek-chat',frozenset({'deepseek-chat'}),max_response_bytes=47000),lambda *_: b'')
        wrapper=LedgeredModelBroker(self.ledger,broker,self.approval)
        wrong=GuardianBinding('run','rev','user','project','c'*64,'d'*64,'exec','inst','nonce',1,'e'*64,'sha256:'+'f'*64,'0'*64)
        with self.assertRaisesRegex(ValueError,'guardian_model_binding_invalid'):
            GuardianModelSender(wrong,wrapper,cap)
        correct=dataclasses.replace(wrong,approved_content_digest='b'*64)
        GuardianModelSender(correct,wrapper,cap)
    def test_receipt_schema_and_independent_hashes(self):
        cap = self.ledger.register_approval(self.approval, self.rate)
        one = self.ledger.usage_receipt('run','rev',cap)
        two = self.ledger.usage_receipt('run','rev',cap,schema=2)
        self.assertEqual(one['schema'], 1)
        self.assertNotIn('approvedContentDigest', one)
        self.assertEqual(two['approvedInputHash'], 'a'*64)
        self.assertEqual(two['approvedContentDigest'], 'b'*64)
        self.assertEqual({**one, 'schema': 2, 'approvedContentDigest': 'b'*64}, two)
        for schema in (True, 0, 3, '2'):
            with self.assertRaises(LedgerError): self.ledger.usage_receipt('run','rev',cap,schema=schema)

    def test_legacy_historical_state_survives_binding_table_recreation(self):
        old=dataclasses.replace(self.approval,approved_content_digest=None)
        cap=self.ledger.issue_control_approval(old,self.rate)
        digest='d'*64; ceiling=PromptTokenCeiling(10,'synthetic',digest)
        self.ledger.reserve('run','rev','settled',cap,digest,ceiling,4)
        self.ledger.finalize('run','rev','settled',cap,digest,Usage(2,1),b'{"synthetic":true}')
        self.ledger.reserve('run','rev','uncertain',cap,digest,ceiling,4)
        self.ledger.mark_unknown('run','rev','uncertain',cap,digest)
        self.ledger.close_run('run','rev',cap)
        revoked=dataclasses.replace(old,run_id='revoked')
        revoked_cap=self.ledger.issue_control_approval(revoked,self.rate)
        self.ledger.revoke_capability_controller('revoked','rev')
        before=self.ledger.usage_receipt('run','rev',cap)
        with self.assertRaises(LedgerError): self.ledger.authorized_approval('revoked','rev',revoked_cap)
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            db.execute('DROP TABLE approval_content_digests')
        migrated=ModelLedger(self.path)
        self.assertEqual(migrated.usage_receipt('run','rev',cap),before)
        self.assertEqual(migrated.authorized_approval('run','rev',cap),old)
        self.assertEqual(migrated.reserve('run','rev','settled',cap,digest,ceiling,4).cached_response,b'{"synthetic":true}')
        self.assertEqual(migrated.reserve('run','rev','uncertain',cap,digest,ceiling,4).status,'unknown')
        with self.assertRaises(LedgerError): migrated.authorized_approval('revoked','rev',revoked_cap)
        with self.assertRaises(LedgerError): migrated.usage_receipt('run','rev',cap,schema=2)
    def test_issuance_failure_after_digest_insert_rolls_back(self):
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            db.execute("CREATE TRIGGER deny_issue BEFORE INSERT ON control_issuance BEGIN SELECT RAISE(ABORT, 'injected'); END")
        with self.assertRaises(LedgerError): self.ledger.issue_control_approval(self.approval,self.rate)
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            for table in ('approvals','approval_content_digests','control_issuance'):
                self.assertEqual(db.execute('SELECT count(*) FROM '+table).fetchone()[0],0)

    def test_concurrent_control_issue_same_and_conflicting_digest(self):
        for conflicting in (False,True):
            with self.subTest(conflicting=conflicting), tempfile.TemporaryDirectory() as directory:
                path=Path(directory)/'db'; first=ModelLedger(path); second=ModelLedger(path)
                barrier=threading.Barrier(2); output=[]
                def issue(ledger,approval):
                    barrier.wait()
                    try: output.append(('ok',ledger.issue_control_approval(approval,self.rate)))
                    except LedgerError as error: output.append(('error',error.code))
                other=dataclasses.replace(self.approval,approved_content_digest='c'*64) if conflicting else self.approval
                threads=[threading.Thread(target=issue,args=(first,self.approval)),threading.Thread(target=issue,args=(second,other))]
                for thread in threads:thread.start()
                for thread in threads:thread.join(5);self.assertFalse(thread.is_alive())
                if conflicting:self.assertEqual(sorted(x[0] for x in output),['error','ok'])
                else:self.assertEqual(len({x[1] for x in output if x[0]=='ok'}),1);self.assertEqual(len([x for x in output if x[0]=='ok']),2)
                with closing(sqlite3.connect(path)) as db:
                    self.assertEqual(db.execute('SELECT count(*) FROM approval_content_digests').fetchone()[0],1)
                    self.assertEqual(db.execute('SELECT count(*) FROM control_issuance').fetchone()[0],1)
    def test_transaction_failure_rolls_back_all_issuance(self):
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            db.execute("CREATE TRIGGER deny_content BEFORE INSERT ON approval_content_digests BEGIN SELECT RAISE(ABORT, 'injected'); END")
        for method in (self.ledger.register_approval, self.ledger.issue_control_approval):
            with self.assertRaises(LedgerError) as error: method(self.approval, self.rate)
            self.assertEqual(error.exception.code, 'ledger_storage_unavailable')
            with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM approvals').fetchone()[0], 0)
                self.assertEqual(db.execute('SELECT count(*) FROM control_issuance').fetchone()[0], 0)
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db: db.execute('DROP TRIGGER deny_content')
        self.ledger.issue_control_approval(self.approval, self.rate)

if __name__ == '__main__': unittest.main()



