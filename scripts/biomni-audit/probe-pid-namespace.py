"""Synthetic Linux PID-namespace lifecycle probe; never enables A1 execution.

Run only in an authorized isolated allocation. No model, credentials, network,
production input, mount policy or aggregate resource enforcement is exercised.
"""
import argparse
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
import uuid


def payload(role, token, mode):
    # Each process sets its own expiry, including after fork.
    signal.alarm(15)
    if role == 'leaf':
        child = os.fork()
        if child == 0:
            signal.alarm(15)
            os.setsid()
        time.sleep(12)
        return
    assert os.getpid() == 1, 'payload_not_namespace_init'
    subprocess.Popen([sys.executable, __file__, '--payload', 'leaf', token, mode], start_new_session=True)
    print(json.dumps({'namespace_init_pid': os.getpid(), 'token': token}), flush=True)
    time.sleep(4 if mode == 'normal' else 12)


def identity(pid):
    p = Path('/proc') / str(pid)
    try:
        if p.stat().st_uid != os.getuid():
            return None
        stat = (p / 'stat').read_text()
        fields = stat[stat.rfind(')') + 2:].split()
        return {'pid': int(pid), 'starttime': fields[19], 'state': fields[0],
                'pgrp': int(fields[2]), 'session': int(fields[3]),
                'pid_namespace': os.readlink(p / 'ns/pid')}
    except (OSError, ValueError, IndexError):
        return None


def find_owned(token):
    found = []
    for p in Path('/proc').iterdir():
        if not p.name.isdigit():
            continue
        try:
            args = (p / 'cmdline').read_bytes().split(b'\0')
            if token.encode() not in args or not (p / 'comm').read_text().startswith('python'):
                continue
            item = identity(p.name)
            if item and item['state'] != 'Z':
                found.append(item)
        except OSError:
            continue
    return found


def same_live(item):
    current = identity(item['pid'])
    return bool(current and current['starttime'] == item['starttime'] and current['state'] != 'Z')


def run_case(mode):
    token = 'v43-pid-' + uuid.uuid4().hex
    cmd = ['unshare', '--user', '--map-root-user', '--pid', '--fork',
           '--mount-proc', '--kill-child=KILL', sys.executable, str(Path(__file__).resolve()),
           '--payload', 'init', token, mode]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    observed = []
    drained = False
    result = {'mode': mode, 'observed_before_trigger': [], 'fallback_killed': []}
    try:
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and proc.poll() is None:
            observed = find_owned(token)
            if len(observed) >= 3:
                break
            time.sleep(.05)
        result['observed_before_trigger'] = observed
        result['detached_descendants_observed'] = len({p['session'] for p in observed}) >= 3
        result['namespace_separate_from_supervisor'] = bool(observed) and all(
            p['pid_namespace'] != os.readlink('/proc/self/ns/pid') for p in observed)
        if len(observed) < 3:
            result['status'] = 'inconclusive_payload_not_fully_observed'
        else:
            if mode == 'parent_sigterm':
                proc.terminate()
            elif mode == 'parent_sigkill':
                proc.kill()
            try:
                stdout, stderr = proc.communicate(timeout=6)
                drained = True
            except subprocess.TimeoutExpired:
                result['status'] = 'failed_timeout'
                proc.kill()
                # Fallback cleanup below handles descendants if the boundary failed.
                stdout, stderr = '', 'supervisor communicate timeout'
            result.update({'outer_exit': proc.poll(), 'stdout': stdout, 'stderr': stderr})
            deadline = time.monotonic() + 1
            while any(same_live(p) for p in observed) and time.monotonic() < deadline:
                time.sleep(.05)
            survivors = [p for p in observed if same_live(p)]
            result['survivors_before_fallback'] = survivors
            init_proven = '"namespace_init_pid": 1' in stdout
            expected_exit = proc.returncode == (0 if mode == 'normal' else -getattr(signal, 'SIGTERM' if mode == 'parent_sigterm' else 'SIGKILL'))
            result['status'] = 'passed' if (
                result.get('status') != 'failed_timeout' and not survivors and init_proven and expected_exit
                and result['detached_descendants_observed'] and result['namespace_separate_from_supervisor']
            ) else 'failed'
    finally:
        if proc.poll() is None:
            proc.kill()
        # Kill only exact same-user identities observed for this unpredictable token.
        # Record this separately: fallback success never converts a failed test to pass.
        for p in observed:
            if same_live(p):
                try:
                    os.kill(p['pid'], signal.SIGKILL)
                    result['fallback_killed'].append(p)
                except ProcessLookupError:
                    pass
        if not drained:
            try:
                stdout, stderr = proc.communicate(timeout=2)
                result.setdefault('stdout', stdout)
                result.setdefault('stderr', stderr)
            except subprocess.TimeoutExpired:
                result['cleanup_pipe_timeout'] = True
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    report = {'node': socket.gethostname(), 'slurm_job_id': os.getenv('SLURM_JOB_ID'),
              'boot_id': Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
              'scope': 'synthetic_PID_namespace_lifecycle_only', 'llm_called': False,
              'production_capabilities_enabled': False, 'aggregate_resource_limits_proven': False}
    preflight = subprocess.run(['unshare', '--user', '--map-root-user', '--pid', '--fork',
                                '--mount-proc', '--kill-child=KILL', '/bin/true'], capture_output=True, text=True, timeout=5)
    report['preflight'] = {'exit': preflight.returncode, 'stderr': preflight.stderr}
    report['cases'] = [] if preflight.returncode else [run_case(m) for m in ('normal', 'parent_sigterm', 'parent_sigkill')]
    report['status'] = ('blocked_namespace_unavailable' if preflight.returncode else
                        'passed' if all(c['status'] == 'passed' and not c['fallback_killed'] for c in report['cases']) else 'failed')
    Path(args.out).write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))
    return 0 if report['status'] == 'passed' else 1


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--payload':
        payload(*sys.argv[2:])
    else:
        raise SystemExit(main())
