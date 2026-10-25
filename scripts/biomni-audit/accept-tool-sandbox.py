"""Opt-in live acceptance: real delegated cgroup + unmodified tool backend.

Run only in an operator-owned transient acceptance unit. No credentials or
production inputs are used. All payloads are the two fixed reviewed tools.
"""
import argparse
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--code', required=True, type=Path)
    parser.add_argument('--runtime', required=True, type=Path)
    parser.add_argument('--cgroup', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.code / 'services/biomni-worker'))
    import sandbox_backend as backend
    config = backend.SandboxConfig(args.cgroup, args.code / 'upstream/biomni', args.runtime / 'bin/python', args.runtime,
                                   timeout_seconds=8, max_pids=16)
    report = {'scope': 'live_fixed_tool_backend_resources_only', 'uid': os.getuid(), 'cases': [],
              'sourceSha256': hashlib.sha256((args.code / 'services/biomni-worker/sandbox_backend.py').read_bytes()).hexdigest(),
              'LLM_called': False, 'production_flags_enabled': False}
    try:
        report['preflight'] = backend.preflight(config)
    except backend.SandboxError as error:
        report.update(status='blocked', code=error.code)
        args.out.write_text(json.dumps(report, indent=2) + '\n')
        return 2
    observed = []
    diagnostics = []
    remove = backend._remove_empty_cgroup
    drain = backend._drain

    def observe_drain(stream, limit, chunks, overflow):
        drain(stream, limit, chunks, overflow)
        # This opt-in harness uses only fixed synthetic sequences and a clean
        # environment; keep startup diagnostics here, never in production RPC.
        diagnostics.append(b''.join(chunks)[:1500].decode('utf-8', errors='replace'))
    backend._drain = observe_drain

    def observe_remove(path):
        snapshot = {'name': path.name}
        for name in ('cpu.max', 'cpu.stat', 'memory.max', 'memory.swap.max', 'memory.events', 'memory.peak', 'pids.max', 'pids.events', 'cgroup.events'):
            if (path / name).exists():
                snapshot[name] = (path / name).read_text()
        remove(path)
        snapshot['removed'] = not path.exists()
        observed.append(snapshot)
    # Observe real kernel files at cleanup; limits, spawn, kill and removal are
    # the production backend implementations, not mocks or an alternate runner.
    backend._remove_empty_cgroup = observe_remove
    ordinary = {'cpuSeconds': 6, 'memoryMb': 192, 'maxToolCalls': 1}
    heavy = {'sequence': 'ACGT' * 25000, 'forward_primer': 'ACGT' * 125, 'reverse_primer': 'ACGT' * 125}

    def count_event(snapshot, file, key):
        return sum(int(parts[1]) for line in snapshot.get(file, '').splitlines()
                   if len(parts := line.split()) == 2 and parts[0] == key)

    def run(name, tool, payload, budget=ordinary, cfg=config, expected=None, event=None, cancel=False):
        start = len(observed)
        diagnostics.clear()
        entry = {'case': name, 'expected': expected or 'completed', 'budget': budget}
        before = time.monotonic()
        key = 'live-acceptance-' + name
        cancellation = None
        if cancel:
            def cancel_active():
                # Wait for this exact lease to have an actual cgroup and process.
                until = time.monotonic() + 5
                while time.monotonic() < until:
                    with backend._LOCK:
                        lease = backend._LEASES.get(key)
                    if lease and lease.process and lease.cgroup:
                        time.sleep(.25)
                        backend.cancel(key)
                        return
                    time.sleep(.01)
            cancellation = threading.Thread(target=cancel_active)
            cancellation.start()
        try:
            result = backend.execute_reviewed(tool, payload, budget, cfg, key)
            decoded = json.loads(result['text'])
            entry['actual'] = 'completed'
            entry['resultTool'] = decoded.get('tool')
            entry['provenance'] = decoded.get('provenance')
            entry['resultSha256'] = hashlib.sha256(result['text'].encode()).hexdigest()
        except backend.SandboxError as error:
            entry['actual'] = error.code
        if cancellation:
            cancellation.join(timeout=6)
            entry['cancel_thread_finished'] = not cancellation.is_alive()
        entry['elapsed_seconds'] = time.monotonic() - before
        entry['kernel'] = observed[start:]
        if entry['actual'] != 'completed':
            entry['synthetic_diagnostics'] = list(diagnostics)
        clean = bool(entry['kernel']) and all(s['removed'] and 'populated 0' in s.get('cgroup.events', '') for s in entry['kernel'])
        entry['passed'] = entry['actual'] == entry['expected'] and clean
        if event:
            file, keyname = event
            entry['passed'] = entry['passed'] and any(count_event(s, file, keyname) > 0 for s in entry['kernel'])
        if not expected:
            entry['passed'] = entry['passed'] and entry.get('resultTool') == tool and bool(entry.get('provenance', {}).get('sourceSha256'))
        report['cases'].append(entry)
        # Preserve every outcome incrementally if the outer unit times out.
        args.out.write_text(json.dumps(report, indent=2) + '\n')

    run('restriction', 'find_restriction_sites', {'dna_sequence': 'GAATTC', 'enzymes': ['EcoRI'], 'is_circular': False})
    run('pcr', 'pcr_simple', {'sequence': 'ATGCGGTTATTTCCGGCATA', 'forward_primer': 'ATGC', 'reverse_primer': 'TATG'})
    run('cpu', 'pcr_simple', heavy, {**ordinary, 'cpuSeconds': 1}, expected='sandbox_cpu_limit')
    run('memory', 'pcr_simple', heavy, {**ordinary, 'memoryMb': 16}, expected='sandbox_tool_failed', event=('memory.events', 'oom_kill'))
    run('pids', 'find_restriction_sites', {'dna_sequence': 'GAATTC', 'enzymes': ['EcoRI'], 'is_circular': False},
        cfg=replace(config, max_pids=1), expected='sandbox_tool_failed', event=('pids.events', 'max'))
    run('output', 'pcr_simple', {'sequence': 'ACGT' * 60, 'forward_primer': 'ACGT', 'reverse_primer': 'ACGT'},
        cfg=replace(config, output_limit=1024), expected='sandbox_output_limit')
    run('wall', 'pcr_simple', heavy, cfg=replace(config, timeout_seconds=1), expected='sandbox_timeout')
    run('cancel', 'pcr_simple', heavy, expected='sandbox_cancelled', cancel=True)
    report['status'] = 'passed' if all(case['passed'] for case in report['cases']) else 'failed'
    report['leftover_run_cgroups'] = [p.name for p in args.cgroup.glob('run-*')]
    if report['leftover_run_cgroups']:
        report['status'] = 'failed'
    args.out.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'status': report['status'], 'cases': [{k: c[k] for k in ('case', 'actual', 'passed')} for c in report['cases']]}))
    return 0 if report['status'] == 'passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())
