"""No SDK/provider dependency: exercise persistence before the HTTP hook returns."""
import asyncio
import hashlib
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/biomni-worker'))
from model_request_journal import ModelRequestJournal, RequestJournalError
import a1_control_adapter as control

ENDPOINT = 'http://127.0.0.1:18790/v1/chat/completions'


class RequestJournalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.root.chmod(0o700)
        self.journal = ModelRequestJournal(self.root / 'calls', 'run-one', 7, ENDPOINT)

    def request(self, body=b'{"messages":"private prompt"}'):
        return SimpleNamespace(method='POST', url=ENDPOINT, content=body, headers={})

    def test_persist_before_send_distinct_logical_calls_and_reuse_same_request(self):
        first, second = self.request(), self.request()
        first.headers.update({'Idempotency-Key': 'untrusted', 'X-Biogenius-Request-Id': 'different'})
        self.journal.bind(first)
        first_id = first.headers['Idempotency-Key']
        raw = (self.root / 'calls' / (first_id + '.json')).read_bytes()
        record = json.loads(raw)
        self.assertEqual(record['payloadSha256'], hashlib.sha256(first.content).hexdigest())
        self.assertNotIn(b'private prompt', raw)
        self.assertEqual(record['status'], 'prepared')
        self.journal.bind(first)
        self.assertEqual(first.headers['Idempotency-Key'], first_id)
        self.assertEqual(first.headers['X-Biogenius-Request-Id'], first_id)
        self.journal.bind(second)
        self.assertNotEqual(second.headers['Idempotency-Key'], first_id)
        self.assertEqual(len(list((self.root / 'calls').iterdir())), 2)
        self.assertEqual(first.headers['X-Biogenius-Run-Id'], 'run-one')
        self.assertEqual(first.headers['X-Biogenius-Revision'], '7')

    def test_scoped_config_requires_matching_journal(self):
        base = 'http://127.0.0.1:18790/v1/approved-runs/run-one/revisions/7'
        config = SimpleNamespace(base_url=base, model='deepseek-chat', token='x' * 64)
        with mock.patch.object(control, 'load_broker_client_config', return_value=config):
            with self.assertRaisesRegex(control.A1ControlError, 'scope_invalid'):
                with control.create_broker_llm(Path('unused'), lambda **kw: None): pass
            with self.assertRaisesRegex(control.A1ControlError, 'scope_invalid'):
                with control.create_broker_llm(Path('unused'), lambda **kw: None, journal=self.journal): pass
            for run, revision in [('other', '7'), ('run-one', '07')]:
                journal = SimpleNamespace(run_id=run, revision=revision, endpoint=base + '/chat/completions')
                with self.assertRaisesRegex(control.A1ControlError, 'scope_invalid'):
                    with control.create_broker_llm(Path('unused'), lambda **kw: None, journal=journal): pass

    def test_changed_bytes_for_same_invocation_are_refused(self):
        request = self.request()
        self.journal.bind(request)
        request.content = b'changed'
        with self.assertRaisesRegex(RequestJournalError, 'identity_conflict'):
            self.journal.bind(request)

    def test_destination_size_and_write_failure_never_authorize_send(self):
        for change in ({'url':'https://api.deepseek.com/chat/completions'},
                       {'method':'GET'}, {'content':b'x' * 65_537}):
            request = self.request()
            request.__dict__.update(change)
            with self.assertRaises(RequestJournalError): self.journal.bind(request)
            self.assertNotIn('Idempotency-Key', request.headers)
        request = self.request()
        with mock.patch('model_request_journal.os.fsync', side_effect=OSError):
            with self.assertRaisesRegex(RequestJournalError, 'journal_unavailable'):
                self.journal.bind(request)
        self.assertNotIn('Idempotency-Key', request.headers)
        self.assertEqual(len(self.journal._requests), 0)

    def test_async_hook_and_trusted_scope_overwrite_caller_headers(self):
        request = self.request()
        request.headers.update({'Idempotency-Key':'caller', 'X-Biogenius-Run-Id':'other',
                                'X-Biogenius-Revision':'999'})
        asyncio.run(self.journal.bind_async(request))
        self.assertNotEqual(request.headers['Idempotency-Key'], 'caller')
        self.assertEqual(request.headers['X-Biogenius-Run-Id'], 'run-one')
        self.assertEqual(request.headers['X-Biogenius-Revision'], '7')

    def test_existing_journal_and_excessive_calls_refused(self):
        with self.assertRaisesRegex(RequestJournalError, 'journal_unavailable'):
            ModelRequestJournal(self.root / 'calls', 'run-one', 7, ENDPOINT)
        for _ in range(128): self.journal.bind(self.request())
        with self.assertRaisesRegex(RequestJournalError, 'journal_limit'):
            self.journal.bind(self.request())

    def test_sdk_receives_both_hooks_and_no_implicit_proxy_redirect_or_retry(self):
        clients = []
        transports = []
        def client(**options):
            async def aclose(): pass
            instance = SimpleNamespace(options=options, close=lambda: None, aclose=aclose)
            clients.append(instance)
            return instance
        def transport(**options):
            transports.append(options)
            return object()
        fake_httpx = SimpleNamespace(Client=client, AsyncClient=client,
                                     HTTPTransport=transport, AsyncHTTPTransport=transport)
        config = control.BrokerClientConfig(ENDPOINT.removesuffix('/chat/completions'),
                                            'synthetic-token-long-enough-000000001', 'deepseek-chat')
        seen = {}
        with mock.patch.object(control, 'load_broker_client_config', return_value=config), \
                mock.patch.dict(sys.modules, {'httpx':fake_httpx}):
            with control.create_broker_llm(Path('unused'), lambda **kw: seen.update(kw), journal=self.journal):
                pass
        self.assertEqual(seen['max_retries'], 0)
        self.assertEqual(transports, [{'retries':0}, {'retries':0}])
        for item in clients:
            self.assertFalse(item.options['trust_env'])
            self.assertFalse(item.options['follow_redirects'])
            self.assertEqual(item.options['timeout'], 100.0)
        self.assertEqual(clients[0].options['event_hooks']['request'], [self.journal.bind])
        self.assertEqual(clients[1].options['event_hooks']['request'], [self.journal.bind_async])
        scoped = 'http://127.0.0.1:18790/v1/approved-runs/run-one/revisions/7'
        scoped_journal = ModelRequestJournal(self.root / 'scoped', 'run-one', 7, scoped + '/chat/completions')
        with mock.patch.object(control, 'load_broker_client_config', return_value=control.BrokerClientConfig(scoped, 'x' * 64, 'deepseek-chat')), \
                mock.patch.dict(sys.modules, {'httpx': fake_httpx}):
            with control.create_broker_llm(Path('unused'), lambda **kw: seen.update(kw), journal=scoped_journal): pass
        self.assertEqual(seen['base_url'], scoped)
        with mock.patch.object(control, 'load_broker_client_config', return_value=config):
            with self.assertRaisesRegex(control.A1ControlError, 'request_journal_unavailable'):
                with control.create_broker_llm(Path('unused')):
                    pass

    def test_owned_clients_close_on_success_body_failure_and_partial_initialization(self):
        config = control.BrokerClientConfig(ENDPOINT.removesuffix('/chat/completions'),
                                            'synthetic-token-long-enough-000000001', 'deepseek-chat')
        for failure in (None, 'body', 'factory', 'async_transport', 'async_client', 'sync_client'):
            with self.subTest(failure=failure):
                made, closed = [], []
                def resource(name, *, asynchronous=False):
                    made.append(name)
                    async def aclose(): closed.append(name)
                    return SimpleNamespace(close=lambda: closed.append(name), aclose=aclose)
                def transport(): return resource('sync_transport')
                def sync_client(**kw):
                    if failure == 'sync_client': raise ValueError('synthetic')
                    client = resource('sync_client')
                    client.close = lambda: (closed.append('sync_client'), kw['transport'].close())
                    return client
                def async_transport(**kw):
                    if failure == 'async_transport': raise ValueError('synthetic')
                    return resource('async_transport')
                def async_client(**kw):
                    if failure == 'async_client': raise ValueError('synthetic')
                    client = resource('async_client')
                    async def aclose():
                        closed.append('async_client')
                        await kw['transport'].aclose()
                    client.aclose = aclose
                    return client
                def factory(**kw):
                    if failure == 'factory': raise ValueError('synthetic')
                    return object()
                fake_httpx = SimpleNamespace(Client=sync_client, AsyncClient=async_client,
                    HTTPTransport=lambda **kw: transport(), AsyncHTTPTransport=async_transport)
                with mock.patch.object(control, 'load_broker_client_config', return_value=config), \
                        mock.patch.dict(sys.modules, {'httpx':fake_httpx}):
                    if failure:
                        expected = 'body_failed' if failure == 'body' else 'initialization_failed'
                        with self.assertRaisesRegex(Exception, expected):
                            with control.create_broker_llm(Path('unused'), factory, journal=self.journal):
                                if failure == 'body': raise RuntimeError('body_failed')
                    else:
                        with control.create_broker_llm(Path('unused'), factory, journal=self.journal):
                            self.assertEqual(closed, [])
                self.assertCountEqual(closed, made)

    def test_cleanup_attempts_both_clients_and_preserves_existing_cleanup_proof_failure(self):
        for body_failure in (False, True):
            closed = []
            def close():
                closed.append('sync')
                raise RuntimeError('private transport error')
            async def aclose():
                closed.append('async')
                raise RuntimeError('private async transport error')
            clients = {'http_client':SimpleNamespace(close=close),
                       'http_async_client':SimpleNamespace(aclose=aclose)}
            config = control.BrokerClientConfig(ENDPOINT.removesuffix('/chat/completions'),
                                                'synthetic-token-long-enough-000000001', 'deepseek-chat')
            fake_httpx = SimpleNamespace(HTTPTransport=lambda **kw: clients['http_client'],
                AsyncHTTPTransport=lambda **kw: clients['http_async_client'],
                Client=lambda **kw: clients['http_client'], AsyncClient=lambda **kw: clients['http_async_client'])
            with mock.patch.object(control, 'load_broker_client_config', return_value=config), \
                    mock.patch.dict(sys.modules, {'httpx':fake_httpx}):
                expected = 'session_cleanup_proof_failed' if body_failure else 'client_cleanup_failed'
                with self.assertRaisesRegex(control.A1ControlError, expected):
                    with control.create_broker_llm(Path('unused'), lambda **kw: object(), journal=self.journal):
                        if body_failure: raise control.A1ControlError('session_cleanup_proof_failed')
            self.assertEqual(closed, ['async', 'sync'])


if __name__ == '__main__': unittest.main()
