import sys, tempfile, unittest, hashlib, threading, os, io
import http.client as http_client
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from model_ledger import ModelLedger, Approval, RateCard, PromptTokenCeiling, Usage, LedgerError
import ledgered_broker_http as http

class RevocationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        if os.name == 'posix': os.chmod(self.tmp.name, 0o700)
        self.l = ModelLedger(Path(self.tmp.name)/'db')
        self.a = Approval('run','rev','a'*64,'model','rate',1000,10,100,100,'validator')
        self.rate = RateCard('model','rate',1000000,1000000)
        self.token = self.l.issue_control_approval(self.a,self.rate)
        self.digest = hashlib.sha256(b'body').hexdigest()
        self.ceiling = PromptTokenCeiling(10,'validator',self.digest)
    def tearDown(self): self.tmp.cleanup()
    def reserve(self, req): return self.l.reserve('run','rev',req,self.token,self.digest,self.ceiling,10)
    def denied(self, fn):
        with self.assertRaises(LedgerError) as cm: fn()
        self.assertEqual(cm.exception.code, 'ledger_capability_invalid')
    def test_revoke_replay_issue_and_finalize(self):
        self.reserve('one'); self.reserve('two')
        self.l.finalize('run','rev','one',self.token,self.digest,Usage(1,1),b'response')
        with self.assertRaises(LedgerError): self.l.revoke_capability_controller('run','wrong')
        self.l.revoke_capability_controller('run','rev'); self.l.revoke_capability_controller('run','rev')
        self.denied(lambda: self.reserve('one'))
        self.denied(lambda: self.reserve('three'))
        self.denied(lambda: self.l.get_cached_response('run','rev','one',self.token,self.digest))
        self.denied(lambda: self.l.issue_control_approval(self.a,self.rate))
        self.denied(lambda: self.l.authorize('run','rev',self.token))
        self.l.mark_unknown('run','rev','two',self.token,self.digest)
        summary = self.l.usage_summary_controller('run','rev')
        self.assertGreater(summary['reservedCostMicrofen'],0)
        self.l.close_run_controller('run','rev')
        self.assertFalse(self.l.usage_summary_controller('run','rev')['reconciliationReady'])
        self.l.finalize('run','rev','two',self.token,self.digest,Usage(1,1),b'answer')
        self.denied(lambda: self.reserve('two'))
        self.denied(lambda: ModelLedger(Path(self.tmp.name)/'db').issue_control_approval(self.a,self.rate))
    def test_inflight_finalize_and_restart(self):
        self.reserve('inflight')
        self.l.revoke_capability_controller('run','rev')
        result = self.l.finalize('run','rev','inflight',self.token,self.digest,Usage(2,3),b'answer')
        self.assertEqual(result.status,'settled')
        self.assertEqual(self.l.usage_summary_controller('run','rev')['committedCostMicrofen'],5)
        self.l.close_run_controller('run','rev')
        self.assertTrue(self.l.usage_summary_controller('run','rev')['reconciliationReady'])
        self.l = ModelLedger(Path(self.tmp.name)/'db')
        self.denied(lambda: self.reserve('new'))

    def test_race_serializes(self):
        barrier=threading.Barrier(2); outcome=[]
        def reserve():
            barrier.wait()
            try: outcome.append(self.reserve('race'))
            except LedgerError as e: outcome.append(e.code)
        t=threading.Thread(target=reserve); t.start(); barrier.wait()
        self.l.revoke_capability_controller('run','rev'); t.join()
        if outcome[0] != 'ledger_capability_invalid':
            self.assertTrue(outcome[0].is_new)
            self.l.mark_unknown('run','rev','race',self.token,self.digest)
            self.assertGreater(self.l.usage_summary_controller('run','rev')['reservedCostMicrofen'],0)
        self.denied(lambda: self.reserve('later'))
    def test_cross_instance_reserve_and_issue_race(self):
        other = ModelLedger(Path(self.tmp.name)/'db')
        barrier = threading.Barrier(3)
        outcomes = {}
        def invoke(name, action):
            try:
                barrier.wait(timeout=5)
                outcomes[name] = action()
            except LedgerError as e:
                outcomes[name] = e.code
            except Exception as e:
                outcomes[name] = e
        actions = {
            'reserve': lambda: other.reserve('run','rev','race2',self.token,self.digest,self.ceiling,10),
            'issue': lambda: other.issue_control_approval(self.a,self.rate),
            'revoke': lambda: self.l.revoke_capability_controller('run','rev'),
        }
        threads = [threading.Thread(target=invoke, args=(name, action)) for name, action in actions.items()]
        for thread in threads: thread.start()
        for thread in threads: thread.join(timeout=10)
        self.assertTrue(all(not thread.is_alive() for thread in threads))
        self.assertIsNone(outcomes['revoke'])
        self.assertIn(outcomes['issue'], (self.token, 'ledger_capability_invalid'))
        if outcomes['reserve'] != 'ledger_capability_invalid':
            self.assertTrue(outcomes['reserve'].is_new)
            other.mark_unknown('run','rev','race2',self.token,self.digest)
            self.assertGreater(self.l.usage_summary_controller('run','rev')['reservedCostMicrofen'],0)
        self.denied(lambda: other.issue_control_approval(self.a,self.rate))
        self.denied(lambda: other.reserve('run','rev','after',self.token,self.digest,self.ceiling,10))

    def test_storage_error_fails_closed(self):
        with patch.object(self.l,'_connect',side_effect=LedgerError('ledger_storage_unavailable')):
            with self.assertRaises(LedgerError): self.l.revoke_capability_controller('run','rev')
            with self.assertRaises(LedgerError): self.reserve('new')
    def test_real_http_auth_and_revision(self):
        server = HTTPServer(('127.0.0.1', 0), http._Handler)
        server.service = type('Service', (), {'ledger': self.l})()
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.01})
        thread.start()
        token = 'x' * 32
        def request(path, headers):
            conn = http_client.HTTPConnection('127.0.0.1', server.server_port, timeout=5)
            try:
                conn.putrequest('POST', path)
                for key, value in headers: conn.putheader(key, value)
                conn.putheader('Content-Length', '0')
                conn.endheaders()
                response = conn.getresponse()
                status, body = response.status, response.read()
                return status, body
            finally: conn.close()
        path = '/v1/approved-runs/run/revisions/rev/revoke'
        try:
            with patch.dict(os.environ, {http._CONTROLLER_ENV: token}, clear=True):
                self.assertEqual(request(path, [('Authorization','Bearer '+token)])[0], 404)
                os.environ[http._REVOKE_ENV] = '1'
                self.assertEqual(request(path, [])[0], 403)
                self.assertEqual(request(path, [('Authorization','Bearer wrong')])[0], 403)
                self.assertEqual(request(path, [('Authorization','Bearer '+token),('Authorization','Bearer '+token)])[0], 403)
                self.assertNotEqual(request('/v1/approved-runs/run/revisions/wrong/revoke', [('Authorization','Bearer '+token)])[0], 200)
                self.assertNotEqual(request('/v1/approved-runs/wrong/revisions/rev/revoke', [('Authorization','Bearer '+token)])[0], 200)
                self.l.authorize('run','rev',self.token)
                status, body = request(path, [('Authorization','Bearer '+token)])
                self.assertEqual((status, body), (200, b'{"revoked":true}'))
                self.assertNotIn(self.token.encode(), body)
                self.denied(lambda: self.l.authorize('run','rev',self.token))
        finally:
            server.shutdown(); thread.join(timeout=5); server.server_close()

    def test_http_revoke_success(self):
        class Headers:
            def get(self,k): return None
            def get_all(self,k): return []
        class Handler:
            headers=Headers()
            def __init__(self, ledger):
                self.server=type('Server',(),{'service':type('Service',(),{'ledger':ledger})()})()
                self.wfile=io.BytesIO()
            def send_response(self,code): self.status=code
            def send_header(self,*args): pass
            def end_headers(self): pass
            def _reply(self,status,body): self.status=status
        h=Handler(self.l)
        with patch.dict(os.environ, {http._REVOKE_ENV:'1',http._CONTROLLER_ENV:'x'*32}, clear=True):
            http._Handler._revoke(h,'POST','run','rev',True)
        self.assertEqual(h.status,200)
        self.assertEqual(h.wfile.getvalue(),b'{"revoked":true}')
        self.denied(lambda: self.reserve('new'))

    def test_http_route_gating(self):
        class Headers:
            def get(self,k): return None
            def get_all(self,k): return []
        class Handler:
            headers=Headers()
            def _reply(self,status,body): self.result=(status,body)
        h=Handler()
        with patch.dict(os.environ, {}, clear=True):
            http._Handler._revoke(h,'POST','run','rev',False)
            self.assertEqual(h.result[0],404)
        with patch.dict(os.environ, {http._REVOKE_ENV:'1',http._CONTROLLER_ENV:'x'*32}, clear=True):
            http._Handler._revoke(h,'POST','run','rev',False)
            self.assertEqual(h.result[0],403)

if __name__ == '__main__': unittest.main()
