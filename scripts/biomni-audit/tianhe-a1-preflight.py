"""Read-only compute-node inventory. Never enables A1 or proves execution.

Uses stdlib only, including on older Python, to diagnose the missing runtime.
No credential files/environment values, HTTP bodies or package imports emitted.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import ssl
import sys
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, HTTPRedirectHandler, HTTPSHandler, build_opener


PRODUCTION_GATES = [
    'arm64_dependency_artifact_lock_and_source_verification',
    'slurm_worker_same_candidate_sha',
    'real_cpu_memory_pids_pressure_and_whole_tree_cleanup',
    'bwrap_file_network_and_credential_isolation',
    'authenticated_broker_compute_node_roundtrip',
    'real_receipt_issue_verify_replay_and_revocation',
    'provider_usage_durable_platform_cost_settlement_and_unknown_recovery',
    'authenticated_production_scientific_e2e',
    'rollback_no_new_admissions_running_job_cleanup_and_cost_reconciliation',
]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def probe_gateway(url):
    parsed = urlsplit(url)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment):
        raise ValueError('gateway_requires_https_without_credentials_or_query')
    result = {'scope': 'unauthenticated_tls_reachability_only', 'reachable': False}
    opener = build_opener(ProxyHandler({}), HTTPSHandler(context=ssl.create_default_context()), NoRedirect())
    try:
        with opener.open(url, timeout=8) as response:
            result.update(reachable=True, httpStatus=response.status)
    except HTTPError as error:
        # 401 is useful network evidence, never authenticated broker acceptance.
        result.update(reachable=400 <= error.code < 600, httpStatus=error.code)
        error.close()
    except Exception:
        result['error'] = 'gateway_tls_or_network_unavailable'
    return result


def cgroup_inventory(root):
    result = {'configured': root is not None, 'staticDelegateCandidate': False}
    if root is None:
        return result
    if sys.platform != 'linux' or not hasattr(os, 'getuid'):
        result['error'] = 'linux_cgroup_v2_required'
        return result
    root = Path(root)
    if not root.is_absolute() or root.is_symlink():
        return result
    try:
        controllers = (root / 'cgroup.controllers').read_text().split()
        result['controllers'] = controllers
        result['ownedByCurrentUid'] = root.stat().st_uid == os.getuid()
        result['requiredFilesWritable'] = all(os.access(str(root / name), os.W_OK) for name in (
            'cgroup.procs', 'cgroup.subtree_control'))
        result['killInterfacePresent'] = (root / 'cgroup.kill').is_file()
        result['staticDelegateCandidate'] = (os.getuid() != 0 and result['ownedByCurrentUid']
            and result['requiredFilesWritable'] and result['killInterfacePresent']
            and {'cpu', 'memory', 'pids'} <= set(controllers))
    except (OSError, ValueError):
        result['error'] = 'cgroup_v2_delegate_unavailable'
    return result


def collect(cgroup_root=None, gateway=None):
    job_id = os.environ.get('SLURM_JOB_ID', '')
    job_id = job_id if re.fullmatch(r'[0-9][0-9_]{0,63}', job_id) else None
    in_job = bool(job_id) and bool(os.environ.get('SLURMD_NODENAME'))
    cg = cgroup_inventory(cgroup_root)
    facts = {
        'arm64': platform.machine().lower() in ('aarch64', 'arm64'),
        'python311Plus': sys.version_info >= (3, 11),
        'linuxNonRoot': sys.platform == 'linux' and hasattr(os, 'getuid') and os.getuid() != 0,
        'slurmComputeAllocation': in_job,
        'bwrapInstalled': shutil.which('bwrap') is not None,
        'cgroupDelegateCandidate': cg['staticDelegateCandidate'],
    }
    network = probe_gateway(gateway) if gateway else {'reachable': False, 'scope': 'not_configured'}
    facts['gatewayTlsReachable'] = network['reachable']
    return {
        'schema': 1, 'scope': 'read-only-static-compute-inventory',
        'architecture': platform.machine(), 'pythonVersion': platform.python_version(),
        'slurmJobId': job_id,
        'probeSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'facts': facts, 'cgroup': cg, 'gateway': network,
        'capabilityPreflightPassed': all(facts.values()),
        'blockedReasons': [name for name, ok in facts.items() if not ok],
        'unverifiedProductionGates': PRODUCTION_GATES,
        'executionVerified': False, 'productionEnabled': False,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cgroup-root', type=Path)
    parser.add_argument('--gateway-health-url')
    args = parser.parse_args()
    try:
        result = collect(args.cgroup_root, args.gateway_health_url)
    except ValueError:
        print(json.dumps({'error': 'invalid_gateway_url', 'productionEnabled': False}))
        return 2
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0 if result['capabilityPreflightPassed'] else 2


if __name__ == '__main__':
    sys.exit(main())
