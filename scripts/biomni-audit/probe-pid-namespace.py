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
            if p.stat().st_uid != os.getuid():
                continue
            args = (p / 'cmdline').read_bytes().split(b'\0')
            if token.encode() not in args or not (p / 'comm').read_text().startswith('python'):
                continue
            item = identity(p.name)
            if item and item['state'] != 'Z':
                item['role'] = args[args.index(b'--payload') + 1].decode('ascii')
                found.append(item)
        except (OSError, ValueError, IndexError):
            continue
    return found


def task_state(item):
    current = identity(item['pid'])
    if current:
        if current['starttime'] != item['starttime']:
            return 'reused'
        return 'zombie' if current['state'] == 'Z' else 'live'
    try:
        return 'unreadable' if (Path('/proc') / str(item['pid'])).exists() else 'gone'
    except OSError:
        return 'unreadable'


def run_case(mode):
    token = 'v43-pid-' + uuid.uuid4().hex
    cmd = ['unshare', '--user', '--map-root-user', '--pid', '--fork',
           '--mount-proc', '--kill-child=KILL', sys.executable, str(Path(__file__).resolve()),
           '--payload', 'init', token, mode]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    started = time.monotonic()
    observed = []
    result = {'mode': mode, 'observed_before_trigger': [], 'fallback_killed': [],
              'numeric_descendant_signals_sent': 0, 'timing_passed': False}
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
            trigger = time.monotonic()
            if mode == 'parent_sigterm':
                proc.terminate()
            elif mode == 'parent_sigkill':
                proc.kill()
            else:
                init = next(p for p in observed if p['role'] == 'init')
                deadline = time.monotonic() + 6
                while task_state(init) == 'live' and time.monotonic() < deadline:
                    time.sleep(.01)
                if task_state(init) not in ('gone', 'zombie', 'reused'):
                    result['status'] = 'failed_init_exit_not_observed'
                # For normal exit, the latency origin is the external observer's
                # first detection of init exit, not an unmeasured kernel timestamp.
                trigger = time.monotonic()
            result['trigger_monotonic_seconds'] = trigger
            deadline = trigger + 1
            while True:
                states = [{'pid': p['pid'], 'state': task_state(p)} for p in observed]
                checked = time.monotonic()
                if all(p['state'] in ('gone', 'zombie', 'reused') for p in states) or checked >= deadline:
                    break
                time.sleep(.01)
            result['checked_monotonic_seconds'] = checked
            result['elapsed_from_trigger_seconds'] = checked - trigger
            result['post_trigger_states'] = states
            result['survivors_before_fallback'] = [p for p in states if p['state'] in ('live', 'unreadable')]
            result['timing_passed'] = not result['survivors_before_fallback'] and checked - trigger <= 1
            result.setdefault('status', 'pending_output_check')
    finally:
        # Only signal the unreaped direct child Popen owns. Never signal a
        # descendant by a numeric PID after a racy starttime check.
        try:
            stdout, stderr = proc.communicate(timeout=2)
        except subprocess.TimeoutExpired:
            result['fallback_supervisor_kill'] = True
            if proc.poll() is None:
                proc.kill()
            # Synthetic descendants have independent 15-second alarms. If the
            # namespace boundary failed, wait for those bounded expiries and
            # keep the test failed rather than claiming fallback as isolation.
            while any(task_state(p) in ('live', 'unreadable') for p in observed) and time.monotonic() < started + 17:
                time.sleep(.05)
            try:
                stdout, stderr = proc.communicate(timeout=2)
            except subprocess.TimeoutExpired:
                stdout, stderr = '', 'cleanup pipe timeout'
                result['cleanup_pipe_timeout'] = True
        if proc.poll() is None:
            proc.kill()
        result.update({'outer_exit': proc.poll(), 'stdout': stdout, 'stderr': stderr})
    init_proven = '"namespace_init_pid": 1' in result['stdout']
    expected_exit = proc.returncode == (0 if mode == 'normal' else -getattr(signal, 'SIGTERM' if mode == 'parent_sigterm' else 'SIGKILL'))
    if result.get('status') == 'pending_output_check':
        result['status'] = 'passed' if (
            result['timing_passed'] and init_proven and expected_exit
            and result['detached_descendants_observed'] and result['namespace_separate_from_supervisor']
            and not result.get('fallback_supervisor_kill') and not result.get('cleanup_pipe_timeout')
        ) else 'failed'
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
