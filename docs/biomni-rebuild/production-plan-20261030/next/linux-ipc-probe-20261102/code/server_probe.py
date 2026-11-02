import json, os, time
from a1_guardian_ipc import GuardianServer, GuardianIPCError
calls = []
def dispatch(method, params):
    calls.append((method, params))
    return {'synthetic': True, 'method': method, 'marker': params['marker']}
with GuardianServer('/ipc/guardian.sock', 10001, dispatch) as server:
    print(json.dumps({'event': 'ready', 'uid': os.geteuid(), 'expected_peer_uid': 10001}), flush=True)
    deadline = time.monotonic() + 20
    outcomes = []
    for _ in range(2):
        try:
            server.serve_once(deadline)
            outcomes.append('accepted')
        except GuardianIPCError:
            outcomes.append('rejected')
    result = {'event': 'summary', 'outcomes': outcomes, 'handler_calls': len(calls), 'synthetic_only': True}
    print(json.dumps(result), flush=True)
    assert outcomes == ['accepted', 'rejected'] and len(calls) == 1
