import json, os, pathlib, socket, sys, time
from a1_guardian_ipc import call, GuardianIPCError
expected = sys.argv[1]
request = {'id': expected, 'method': 'status', 'params': {'marker': 'synthetic-ipc-only'}}
try:
    reply = call('/ipc/guardian.sock', request, time.monotonic() + 5, server_uid=0)
    outcome = 'accepted'
except GuardianIPCError:
    reply = None
    outcome = 'rejected'
paths = ['/var/run/docker.sock', '/run/docker.sock', '/run/containerd/containerd.sock', '/run/podman/podman.sock']
missing = all(not os.path.lexists(p) for p in paths)
mounts = pathlib.Path('/proc/mounts').read_text()
no_engine_mount = not any(p in mounts for p in paths)
with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as net:
    net.settimeout(1)
    try:
        net.connect(('198.51.100.1', 443))
        network_result = 'unexpected_connected'
    except OSError as error:
        network_result = error.__class__.__name__ + ':' + str(error.errno)
parent = os.stat('/ipc')
result = {'uid': os.geteuid(), 'gid': os.getegid(), 'outcome': outcome, 'reply': reply,
          'engine_paths_absent': missing, 'no_engine_mount': no_engine_mount,
          'external_connect': network_result, 'ipc_parent_mode': oct(parent.st_mode & 0o777),
          'ipc_parent_writable': os.access('/ipc', os.W_OK), 'synthetic_only': True}
print(json.dumps(result), flush=True)
assert outcome == expected and missing and no_engine_mount
assert network_result != 'unexpected_connected' and not result['ipc_parent_writable']
if expected == 'accepted':
    assert reply['ok'] and reply['result'] == {'synthetic': True, 'method': 'status', 'marker': 'synthetic-ipc-only'}
