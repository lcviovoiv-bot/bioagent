"""Bounded synthetic file/network probe and read-only cgroup inspection.

This does NOT bypass the execution backend's missing-resource gate or prove
resource enforcement. It runs only this fixed synthetic payload, with no data,
secrets, model or arbitrary code supplied by a request.
"""
import hashlib
import ctypes
import json
import os
from pathlib import Path
import socket
import shutil
import subprocess
import sys
import tempfile


def payload(port, host_pid, sentinel):
    operations = {
        'write': lambda: Path('/input/keep.txt').write_text('changed'),
        'create': lambda: Path('/input/new.txt').write_text('changed'),
        'rename': lambda: Path('/input/keep.txt').rename('/input/moved.txt'),
        'delete': lambda: Path('/input/keep.txt').unlink(),
    }
    denied = {}
    for name, operation in operations.items():
        try:
            operation()
            denied[name] = False
        except OSError as error:
            denied[name] = error.errno in (1, 13, 30)
    Path('/work/result.txt').write_text('private scratch')
    try:
        Path('/probe.py').write_text('must not overwrite source')
        source_readonly = False
    except OSError as error:
        source_readonly = error.errno in (1, 13, 30)
    sock = socket.socket()
    sock.settimeout(.5)
    try:
        sock.connect(('127.0.0.1', int(port)))
        connected = True
    except OSError:
        connected = False
    finally:
        sock.close()
    report = {'input_operations_denied': denied,
              'source_readonly': source_readonly,
              'private_scratch_writable': Path('/work/result.txt').read_text() == 'private scratch',
              'host_sentinel_hidden': not Path(sentinel).exists(),
              'host_proc_hidden': not Path('/proc', host_pid).exists(),
              'host_listener_reachable': connected,
              'host_canary_absent': 'SANDBOX_HOST_CANARY' not in os.environ,
              'pid_namespace': os.readlink('/proc/self/ns/pid'),
              'net_namespace': os.readlink('/proc/self/ns/net')}
    try:
        report['apparmor_label'] = Path('/proc/self/attr/current').read_text().strip()
    except OSError:
        report['apparmor_label'] = 'unavailable'
    # Observe remaining attack surface only. A nested namespace stays inside
    # the same cgroup/mount tree; this is not a host-namespace escape test.
    libc = ctypes.CDLL(None, use_errno=True)
    nested = libc.unshare(0x10000000)  # CLONE_NEWUSER, after all boundary checks
    report['nested_userns_allowed'] = nested == 0
    report['nested_userns_errno'] = 0 if nested == 0 else ctypes.get_errno()
    print(json.dumps(report))


def main():
    if len(sys.argv) > 1 and sys.argv[1] == '--payload':
        payload(*sys.argv[2:])
        return 0
    out = Path(sys.argv[1]).resolve()
    os.environ['SANDBOX_HOST_CANARY'] = 'synthetic-not-a-secret'
    result = {'scope': 'synthetic_file_network_only_no_resource_acceptance',
              'node': socket.gethostname(), 'job': os.getenv('SLURM_JOB_ID'),
              'cgroup_membership': Path('/proc/self/cgroup').read_text().splitlines(),
              'cgroup2_mounts': [line for line in Path('/proc/self/mountinfo').read_text().splitlines() if ' - cgroup2 ' in line],
              'cgroup_v2_delegation_proven': False, 'LLM_called': False}
    script_hash = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    bus = Path('/run/user') / str(os.getuid()) / 'bus'
    try:
        result['user_bus_socket_exists'] = bus.exists()
    except OSError:
        result['user_bus_socket_exists'] = False
        result['user_bus_inspection'] = 'inaccessible'
    if result['user_bus_socket_exists']:
        try:
            show = subprocess.run(['systemctl', '--user', 'show', '--property=ControlGroup', '--property=Delegate'],
                                  env={**os.environ, 'XDG_RUNTIME_DIR': str(bus.parent)}, capture_output=True, text=True, timeout=3)
            result['user_manager'] = {'exit': show.returncode, 'stdout': show.stdout[:1000], 'stderr': show.stderr[:1000]}
        except (OSError, subprocess.TimeoutExpired):
            result['user_manager'] = {'status': 'unavailable'}
    with tempfile.TemporaryDirectory(prefix='owned-sandbox-probe-', dir=str(out.parent)) as directory:
        root = Path(directory).resolve()
        inputs = root / 'input'; inputs.mkdir()
        keep = inputs / 'keep.txt'; keep.write_text('synthetic input')
        before = hashlib.sha256(keep.read_bytes()).hexdigest()
        sentinel = root / 'host-only.txt'; sentinel.write_text('synthetic sentinel')
        listener = socket.socket(); listener.bind(('127.0.0.1', 0)); listener.listen(1)
        port = listener.getsockname()[1]
        command = [shutil.which('bwrap') or 'bwrap', '--die-with-parent', '--new-session', '--unshare-user', '--unshare-pid',
                   '--unshare-net', '--unshare-ipc', '--unshare-uts', '--cap-drop', 'ALL']
        for host in ('/usr', '/bin', '/lib', '/lib64'):
            if Path(host).exists():
                command += ['--ro-bind', host, host]
        command += ['--ro-bind', str(inputs), '/input', '--ro-bind', str(Path(__file__).resolve()), '/probe.py',
                    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/work', '--chdir', '/work',
                    '--', '/usr/bin/python3', '-I', '-B', '/probe.py', '--payload', str(port), str(os.getpid()), str(sentinel)]
        try:
            proc = subprocess.run(command, env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'},
                                  capture_output=True, text=True, timeout=10, close_fds=True)
            result['bwrap_exit'] = proc.returncode
            result['stderr'] = proc.stderr[:1000]
            if proc.returncode == 0:
                result['payload'] = json.loads(proc.stdout)
            else:
                result['status'] = 'blocked_bwrap_namespace_setup'
        except (OSError, subprocess.TimeoutExpired, ValueError) as error:
            result['status'] = 'probe_error'
            result['error_type'] = type(error).__name__
        finally:
            listener.close()
        result['host_input_hash_unchanged'] = keep.exists() and hashlib.sha256(keep.read_bytes()).hexdigest() == before
        result['host_source_hash_unchanged'] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest() == script_hash
        p = result.get('payload', {})
        passed = (all(p.get('input_operations_denied', {}).values()) and len(p.get('input_operations_denied', {})) == 4
                  and p.get('private_scratch_writable') and p.get('host_sentinel_hidden') and p.get('host_proc_hidden')
                  and p.get('source_readonly') and result['host_source_hash_unchanged']
                  and not p.get('host_listener_reachable', True) and p.get('host_canary_absent')
                  and p.get('pid_namespace') != os.readlink('/proc/self/ns/pid')
                  and p.get('net_namespace') != os.readlink('/proc/self/ns/net') and result['host_input_hash_unchanged'])
        result.setdefault('status', 'file_network_probe_passed' if passed else 'failed')
    out.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result))
    return 0 if result['status'] == 'file_network_probe_passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())
