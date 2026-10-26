"""Actual Linux custody/isolation/QC loop; official A1, synthetic inference.

Operator runs this only under the dedicated delegated acceptance unit.
No provider credential or production database is read.
"""
from pathlib import Path
import base64, csv, hashlib, json, os, secrets, sys, threading, time, uuid
from http.server import ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = Path('/opt/biogenius-acceptance-20261025')
sys.path.insert(0, str(BASE / 'v48-code/services/biomni-worker'))
import model_broker as mb
import rpc_server as rpc

state = Path('/var/lib/biogenius-acceptance-v46').resolve() / ('scientific-' + uuid.uuid4().hex)
state.mkdir(mode=0o700)
root = Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service')
if os.getuid() != 63952 or root.stat().st_uid != os.getuid():
    raise SystemExit('unexpected acceptance identity')
if (root / 'cgroup.procs').read_text().strip():
    raise SystemExit('delegate contains internal process')
(root / 'cgroup.subtree_control').write_text('+cpu +memory +pids')
requests = []
code = '''import csv,json,hashlib,os
from pathlib import Path
p=Path('/inputs/f_counts'); m=Path('/inputs/f_metadata')
with p.open() as s:
 rows=csv.reader(s,delimiter='\\t'); header=next(rows); genes=sum(1 for _ in rows)
with m.open() as s: metadata=list(csv.DictReader(s,delimiter='\\t'))
assert 'OPENAI_API_KEY' not in os.environ
readonly=False
try:p.write_text('tampered')
except OSError:readonly=True
assert readonly
result={'genes':genes,'samples':len(header)-1,'pairs':len({r['celltype'] for r in metadata}),'countsSha256':hashlib.sha256(p.read_bytes()).hexdigest(),'readonly':readonly}
Path('summary.json').write_text(json.dumps(result,sort_keys=True)+'\\n')
print(json.dumps(result))'''

def fake_transport(payload, key, timeout, limit):
    requests.append({'messageCount': len(json.loads(payload)['messages'])})
    content = '<execute>' + code + '</execute>' if len(requests) == 1 else '<solution>Observed input QC written to summary.json.</solution>'
    return json.dumps({'id': 'synthetic-' + str(len(requests)), 'object': 'chat.completion',
        'created': int(time.time()), 'model': 'deepseek-flash',
        'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': content}, 'finish_reason': 'stop'}],
        'usage': {'prompt_tokens': 50, 'completion_tokens': 50, 'total_tokens': 100}}).encode()

token = secrets.token_hex(32)
broker = mb._Server(('127.0.0.1', 0), mb.ModelBroker(mb.BrokerConfig(
    'synthetic-key-no-provider-call', token, 'deepseek-flash', frozenset({'deepseek-flash'}),
    max_requests=4, max_total_completion_tokens=8192), fake_transport))
threading.Thread(target=broker.serve_forever, daemon=True).start()
client = state / 'client.json'
client.write_text(json.dumps({'baseUrl': f'http://127.0.0.1:{broker.server_address[1]}/v1', 'token': token, 'model': 'deepseek-flash'}))
client.chmod(0o600)
report = {'scope': 'real_linux_authenticated_airway_input_qc_export_download',
          'official_a1': True, 'real_provider_called': False, 'scientific_equivalence': False}
api = None
try:
    cfg = rpc.Config(token=secrets.token_hex(32), db_path=state / 'rpc.sqlite3', enabled=True,
        sandbox_policy=rpc.A1_BROKER_POLICY, max_cpu_seconds=120, max_memory_mb=768,
        max_tool_calls=4, execution_timeout=75, duplicate_wait=85,
        source_root=BASE / 'code/upstream/biomni', data_path=state, service_uid=os.getuid(),
        egress_policy='broker-only-v1', https_proxy='', sandbox_cgroup_root=root,
        sandbox_python_executable=BASE / 'runtime/bin/python', sandbox_runtime_root=BASE / 'runtime',
        sandbox_max_pids=32, sandbox_bwrap_executable=BASE / 'bin/bwrap',
        a1_broker_enabled=True, a1_broker_client_config=client, a1_data_enabled=True)
    api = ThreadingHTTPServer(('127.0.0.1', 0), rpc.make_handler(rpc.RpcApplication(cfg)))
    threading.Thread(target=api.serve_forever, daemon=True).start()
    endpoint = f'http://127.0.0.1:{api.server_address[1]}'
    run_id = str(uuid.uuid4())
    common = dict(runId=run_id, revision=1, inputHash='a' * 64, ownerId='acceptance-owner', projectId='acceptance-project')
    identities, receipts = [], []
    for file_id, name in [('counts', 'counts.tsv'), ('metadata', 'metadata.tsv')]:
        data = (BASE / 'v48-code/test-inputs' / name).read_bytes()
        identity = {**common, 'fileId': file_id, 'name': name, 'sizeBytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
        headers = {'Authorization': 'Bearer ' + cfg.token,
                   'X-Biogenius-Input-Metadata': base64.b64encode(json.dumps(identity).encode()).decode()}
        with urlopen(Request(endpoint + f'/v1/approved-runs/{run_id}/inputs/1/{file_id}', data=data, headers=headers), timeout=30) as response:
            receipt = json.load(response)
        identities.append(identity)
        receipts.append({'fileId': file_id, **receipt})
    body = {**{k: common[k] for k in ('runId', 'revision', 'inputHash')},
        'budget': {'cpuSeconds': 45, 'memoryMb': 512, 'maxToolCalls': 3, 'maxCostFen': 0},
        'plan': {'planId': 'qc', 'pipelineId': 'biogenius-v1', 'params': {'execution': 'a1',
            'goal': 'Read approved counts and metadata; count genes, samples and paired cells. Write summary.json with observed QC only.',
            'inputFileIds': ['counts', 'metadata'], 'outputFiles': ['summary.json']}},
        'stagedInputs': {**common, 'inputs': identities}, 'inputReceipts': receipts}
    headers = {'Authorization': 'Bearer ' + cfg.token, 'Content-Type': 'application/json', 'Idempotency-Key': run_id + ':1'}
    def post(value):
        try:
            with urlopen(Request(endpoint + '/v1/approved-runs/execute', data=json.dumps(value).encode(), headers=headers), timeout=90) as response:
                return json.load(response)
        except HTTPError as error:
            # Stable RPC codes only; never model text or config contents.
            report['rpcError'] = json.loads(error.read()).get('error')
            raise
    result = post(body)
    assert len(result['artifacts']) == 1 and '_vaultIdentity' not in result['artifacts'][0]
    descriptor = result['artifacts'][0]
    _, receipt_id, digest = descriptor['uri'].split(':')
    with urlopen(Request(endpoint + f'/v1/approved-runs/{run_id}/artifacts/1/{receipt_id}',
                headers={'Authorization': 'Bearer ' + cfg.token, 'X-Biogenius-Artifact-Digest': digest}), timeout=10) as response:
        output = response.read()
    assert len(output) == descriptor['sizeBytes'] and hashlib.sha256(output).hexdigest() == descriptor['sha256']
    observed = json.loads(output)
    assert observed == {'genes': 63677, 'samples': 8, 'pairs': 4, 'countsSha256': identities[0]['sha256'], 'readonly': True}
    assert post(body) == result and len(requests) == 2
    with urlopen(Request(endpoint + f'/v1/approved-runs/{run_id}', headers=headers), timeout=5) as response:
        terminal = json.load(response)
    assert terminal['status'] == 'completed' and terminal['requestDigest'] == rpc.canonical_digest(body)
    try:
        urlopen(Request(endpoint + f'/v1/approved-runs/{uuid.uuid4()}/artifacts/1/{receipt_id}',
            headers={'Authorization': 'Bearer ' + cfg.token, 'X-Biogenius-Artifact-Digest': digest}), timeout=5)
        raise AssertionError('cross-run artifact accepted')
    except HTTPError as error:
        assert error.code in (404, 409, 422)
    report.update(status='passed', observed=observed, artifactSha256=descriptor['sha256'],
                  requestDigest=terminal['requestDigest'], duplicateDidNotReexecute=True, crossRunDownloadRefused=True)
except Exception as error:
    report.update(status='failed', errorType=type(error).__name__, errorCode=getattr(error, 'code', None))
finally:
    if api is not None:
        api.shutdown(); api.server_close()
    broker.shutdown(); broker.server_close()
    client.unlink(missing_ok=True)
report['providerRequests'] = len(requests)
report['leftoverCgroups'] = [p.name for p in root.glob('run-*')]
if report['leftoverCgroups']:
    report['status'] = 'failed'
(state.parent / 'v48-scientific-result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report), flush=True)
raise SystemExit(0 if report['status'] == 'passed' else 1)
