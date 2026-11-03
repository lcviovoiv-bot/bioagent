"""Real local HTTP + SQLite boundaries. Synthetic authority, no provider calls."""
import copy, dataclasses, hashlib, json, sys, tempfile, threading, time, unittest
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_node_grant_client as client
from a1_model_registration import binding_digest, canonical, LEDGER_SCHEMA_ID
from a1_guardian_model_registration_client import register_committed_model
from model_ledger import ModelLedger,Approval,RateCard,LedgerError

class ModelRegistrationHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.requests=[];cls.response=None;cls.raw=None;cls.status=200;cls.delay=0
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                cls.requests.append((self.path,body))
                data=cls.raw if cls.raw is not None else json.dumps(cls.response).encode()
                if cls.delay:time.sleep(cls.delay)
                self.send_response(cls.status);self.send_header('Content-Type','application/json')
                self.send_header('Content-Length',str(len(data)));self.end_headers()
                try:self.wfile.write(data)
                except OSError:pass
            def log_message(self,*args):pass
        cls.server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True);cls.thread.start()
    @classmethod
    def tearDownClass(cls):cls.server.shutdown();cls.server.server_close();cls.thread.join(2)
    def setUp(self):
        type(self).requests=[];type(self).raw=None;type(self).status=200;type(self).delay=0
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        path=Path(self.tmp.name)/'ledger.db';path.parent.chmod(0o700)
        self.ledger=ModelLedger.create_guardian(path);self.lease=self.ledger.acquire_broker_lease();self.addCleanup(self.lease.close)
        self.approval=Approval('run','1','a'*64,'deepseek-chat','rate',1000,10,100,10,'validator','b'*64)
        self.rate=RateCard('deepseek-chat','rate',1000000,2000000)
        self.ledger.issue_control_approval(self.approval,self.rate)
        self.envelope={'ticket':'synthetic','dispatchId':'d'*64,'requestDigest':'e'*64,'holder':{'executionId':'execution','instance':'instance','startNonce':'nonce','epoch':1}}
        self.binding={'runId':'run','revisionId':'revision','revision':1,'userId':'owner','projectId':'project',
          'dispatchId':'d'*64,**self.envelope['holder'],'guardianGeneration':'c'*64,'storageGeneration':'f'*64,
          'requestDigest':'e'*64,'approvedContentDigest':'b'*64,'modelPolicyHash':'0'*64}
        p={'enabled':True,'model':'deepseek-chat','rateVersion':'rate','rateSource':'fixture-source','inputMicrofenPerMillion':1000000,
           'outputMicrofenPerMillion':2000000,'promptValidatorId':'validator','contextSource':'fixture-context',
           'validUntil':'2099-01-01T00:00:00.000Z','maxCostMicrofen':1000,'maxRequests':10,'maxPromptTokens':100,'maxCompletionTokens':10}
        policy={'schemaVersion':1,'payer':'platform',**{k:self.binding[k] for k in ('runId','revisionId','revision','userId','projectId')},
                'inputHash':'a'*64,'configNamespace':'model-routing','configKey':'a1-platform-model-policy','configVersion':1,'configHash':'2'*64,'policy':p}
        raw=json.dumps(policy,separators=(',',':'));self.binding['modelPolicyHash']=hashlib.sha256(raw.encode()).hexdigest()
        self.pin={'schema':1,'deploymentId':'deployment','configVersion':1,'configHash':'3'*64,'ledgerSchemaId':LEDGER_SCHEMA_ID,
          'ledgerInstanceId':self.ledger.guardian_identity()['ledgerInstanceId'],'contextRegistryDigest':'4'*64,'providerProfileDigest':'5'*64}
        self.reply={'schema':1,'action':'model_policy','binding':self.binding,'bindingDigest':binding_digest(self.binding),
                    'deploymentPin':self.pin,'policyJson':raw,'policyHash':self.binding['modelPolicyHash'],
                    'serverNowMs':1000000,'leaseUntil':1030000,'leaseDurationMs':30000}
        self.client=client.GuardianNodeClient.__new__(client.GuardianNodeClient)
        self.client._config=client.GuardianServiceConfig(f'http://127.0.0.1:{self.server.server_port}',10001,Path('unused'),1)
        # Only credential custody is substituted; actual HTTP transport and parsing run.
        self.credential=patch.object(self.client,'_credential',return_value='a'*43);self.credential.start();self.addCleanup(self.credential.stop)
        type(self).response=copy.deepcopy(self.reply)
    def bootstrap(self):
        return self.client.model_bootstrap('d'*64,self.envelope,self.binding,self.pin,'a'*64)
    def committed(self):
        return self.ledger.register_guardian(self.approval,self.rate,self.binding,self.pin['contextRegistryDigest'],self.pin['providerProfileDigest'])
    def register_reply(self,metadata,action='registered'):
        keys=('ledgerInstanceId','registrationDigest','modelPolicyHash','approvedContentDigest','contextRegistryDigest','providerProfileDigest')
        type(self).response={'schema':1,'action':action,'dispatchId':'d'*64,**{k:metadata[k] for k in keys}}
    def test_bootstrap_exact_request_and_immutable_snapshot(self):
        snapshot=self.bootstrap();self.assertIsInstance(snapshot.reply_bytes,bytes)
        self.assertEqual(set(self.requests[0][1]),{'executionId','instance','startNonce','epoch','requestDigest','guardianGeneration','storageGeneration'})
        self.assertNotIn('ticket',self.requests[0][1]);self.assertLess(snapshot.lease_deadline-time.monotonic(),30)
        decoded=snapshot.projection();decoded['binding']['userId']='changed'
        self.assertEqual(snapshot.projection()['binding']['userId'],'owner')
    def test_every_binding_and_pin_field_is_independently_pinned(self):
        for group in ('binding','deploymentPin'):
            for field in self.reply[group]:
                reply=copy.deepcopy(self.reply);v=reply[group][field]
                reply[group][field]=v+1 if type(v) is int else '9'*64
                type(self).response=reply
                with self.subTest(group=group,field=field),self.assertRaises(client.NodeGrantError):self.bootstrap()
    def test_shape_bool_unsafe_digest_and_nested_unknown_rejected(self):
        for field,value in (('schema',True),('bindingDigest','0'*64),('policyHash','0'*64),('serverNowMs',True),('leaseUntil',9007199254740992),('leaseDurationMs',29999),('extra',1)):
            type(self).response={**copy.deepcopy(self.reply),field:value}
            with self.subTest(field=field),self.assertRaises(client.NodeGrantError):self.bootstrap()
        for group in ('binding','deploymentPin'):
            reply=copy.deepcopy(self.reply);reply[group]['extra']=1;type(self).response=reply
            with self.assertRaises(client.NodeGrantError):self.bootstrap()
    def test_duplicate_large_and_surrogate_http_rejected(self):
        for raw in (b'{"schema":1,"schema":1}',b' '*1048577,b'{"value":"\\ud800"}'):
            type(self).raw=raw
            with self.assertRaises(client.NodeGrantError):self.bootstrap()
    def test_policy_digest_and_binding_and_integer_validation(self):
        for key,value in (('inputHash','0'*64),('revision',True),('userId','other'),('unknown',1)):
            p=json.loads(self.reply['policyJson']);p[key]=value
            type(self).response={**self.reply,'policyJson':json.dumps(p)}
            with self.assertRaises(client.NodeGrantError):self.bootstrap()
        p=json.loads(self.reply['policyJson']);p['policy']['maxRequests']=True
        raw=json.dumps(p);b={**self.binding,'modelPolicyHash':hashlib.sha256(raw.encode()).hexdigest()}
        type(self).response={**self.reply,'binding':b,'bindingDigest':binding_digest(b),'policyHash':b['modelPolicyHash'],'policyJson':raw}
        with self.assertRaises(client.NodeGrantError):self.client.model_bootstrap('d'*64,self.envelope,b,self.pin,'a'*64)
    def test_expired_response_does_not_extend_lease(self):
        type(self).response={**self.reply,'leaseUntil':1000300,'leaseDurationMs':300};type(self).delay=.08
        with self.assertRaises(client.NodeGrantError):self.bootstrap()
    def test_no_registration_before_commit(self):
        snapshot=self.bootstrap();count=len(self.requests)
        with self.assertRaises(LedgerError):self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)
        self.assertEqual(len(self.requests),count)
    def test_wrapper_commit_readback_before_http_exact_six_metadata(self):
        snapshot=self.bootstrap()
        # Compute expected metadata without committing; actual wrapper must commit it.
        from a1_model_registration import registration_digest
        meta={'schema':1,'ledgerSchemaId':LEDGER_SCHEMA_ID,'ledgerInstanceId':self.pin['ledgerInstanceId'],
              'bindingDigest':binding_digest(self.binding),'modelPolicyHash':self.binding['modelPolicyHash'],
              'approvedContentDigest':'b'*64,'contextRegistryDigest':'4'*64,'providerProfileDigest':'5'*64}
        meta['registrationDigest']=registration_digest(meta);self.register_reply(meta)
        result=register_committed_model(self.client,self.envelope,snapshot,self.ledger,self.approval,self.rate)
        self.assertEqual(result['action'],'registered')
        self.assertEqual(self.ledger.guardian_registration_controller('run','1'),meta)
        sent=self.requests[-1][1];self.assertEqual(len(sent),13)
        self.assertNotIn('bindingDigest',sent);self.assertNotIn('ledgerSchemaId',sent)
        self.register_reply(meta,'reconcile');self.assertEqual(self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)['action'],'reconcile')
    def test_wrapper_rate_approval_mismatch_sends_nothing(self):
        snapshot=self.bootstrap();count=len(self.requests)
        for approval,rate in ((dataclasses.replace(self.approval,max_requests=9),self.rate),
                             (self.approval,dataclasses.replace(self.rate,input_microfen_per_million=999))):
            with self.assertRaises(client.NodeGrantError):register_committed_model(self.client,self.envelope,snapshot,self.ledger,approval,rate)
        self.assertEqual(len(self.requests),count)
        with self.assertRaises(LedgerError):self.ledger.guardian_registration_controller('run','1')
    def test_snapshot_expiry_or_bytes_tamper_sends_nothing(self):
        snapshot=self.bootstrap();self.committed();count=len(self.requests)
        for bad in (dataclasses.replace(snapshot,lease_deadline=time.monotonic()-1),dataclasses.replace(snapshot,reply_bytes=b'{}')):
            with self.assertRaises(client.NodeGrantError):self.client.model_register('d'*64,self.envelope,bad,self.ledger)
        self.assertEqual(len(self.requests),count)
    def test_registration_reply_drift_rejected_without_reset(self):
        snapshot=self.bootstrap();metadata=self.committed()
        for key,value in (('schema',True),('registrationDigest','0'*64),('dispatchId','0'*64),('extra',1),('action','admit')):
            self.register_reply(metadata);type(self).response[key]=value
            with self.assertRaises(client.NodeGrantError):self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)
        self.assertEqual(self.ledger.guardian_registration_controller('run','1'),metadata)
    def test_failed_commit_or_readback_prevents_http(self):
        snapshot=self.bootstrap();count=len(self.requests)
        with patch.object(self.ledger,'register_guardian',side_effect=LedgerError('fixture_commit_failure')):
            with self.assertRaises(LedgerError):register_committed_model(self.client,self.envelope,snapshot,self.ledger,self.approval,self.rate)
        with self.assertRaises(LedgerError):self.ledger.guardian_registration_controller('run','1')
        self.committed()
        with patch.object(self.ledger,'guardian_registration_controller',return_value={}):
            with self.assertRaises(client.NodeGrantError):self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)
        self.assertEqual(len(self.requests),count)

    def test_closed_broker_lease_cannot_commit_or_send(self):
        snapshot=self.bootstrap();count=len(self.requests);self.lease.close()
        with self.assertRaises(LedgerError):register_committed_model(self.client,self.envelope,snapshot,self.ledger,self.approval,self.rate)
        self.assertEqual(len(self.requests),count)

    def test_registration_timeout_keeps_exact_record_without_retry(self):
        snapshot=self.bootstrap();metadata=self.committed();self.register_reply(metadata)
        self.client._config=dataclasses.replace(self.client._config,timeout_seconds=.05)
        type(self).delay=.12;count=len(self.requests)
        try:
            with self.assertRaises(client.NodeGrantError):self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)
            self.assertEqual(len(self.requests),count+1)
            self.assertEqual(self.ledger.guardian_registration_controller('run','1'),metadata)
        finally:
            self.assertTrue(client._TRANSPORT_SLOT.acquire(timeout=2));client._TRANSPORT_SLOT.release()

    def test_registration_http_failure_preserves_identity_and_committed_record(self):
        snapshot=self.bootstrap();metadata=self.committed();type(self).status=503;count=len(self.requests)
        with self.assertRaises(client.NodeGrantError):self.client.model_register('d'*64,self.envelope,snapshot,self.ledger)
        self.assertEqual(len(self.requests),count+1)
        self.assertEqual(self.ledger.guardian_registration_controller('run','1'),metadata)
        self.assertEqual(self.ledger.guardian_identity()['ledgerInstanceId'],self.pin['ledgerInstanceId'])

if __name__=='__main__':unittest.main()
