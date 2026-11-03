import hashlib
import json
import re
import subprocess
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(r'E:\ResDomain\outputs\pr439-4866-node-log-audit-20261102')
OUT.mkdir(parents=True, exist_ok=True)
HELPER = Path(r'D:\BioAgent-coordination-20261102\github-curl-api.py')
OLD_AUDIT = Path(r'E:\ResDomain\outputs\pr439-9458-node-log-audit-20261102')
EXPECTED_HEAD = '4866419b70a82115b94f4c51e1b45bd02498a918'
RUN_ID = 41465443009
JOBS = {'node-integration': 125344953428, 'linux-contracts': 125344953060}
REPO_API = 'repos/lcviovoiv-bot/BioGenius/'

# Reuse the existing scoped helper credential in memory, replacing only its
# obsolete executable path without modifying the helper file.
source = HELPER.read_text(encoding='utf-8-sig')
old_path = r"_gh = r'E:\ResDomain\_tools\GitHubCLI\bin\gh.exe'"
new_path = r"_gh = r'D:\BioAgent-coordination-20261102\tools-gh\gh.exe'"
assert source.count(old_path) == 1
namespace = {'__file__': str(HELPER), '__name__': 'readonly_log_audit'}
exec(compile(source.replace(old_path, new_path), str(HELPER), 'exec'), namespace)
api, curl_config = namespace['api'], namespace['_config']

with ThreadPoolExecutor(max_workers=3) as pool:
    run_f = pool.submit(api, REPO_API + f'actions/runs/{RUN_ID}')
    jobs_f = pool.submit(api, REPO_API + f'actions/runs/{RUN_ID}/jobs?per_page=100')
    pr_f = pool.submit(api, REPO_API + 'pulls/439')
    run, jobs_response, pr = run_f.result(), jobs_f.result(), pr_f.result()

assert run.get('id') == RUN_ID and run.get('head_sha') == EXPECTED_HEAD, 'run/head mismatch'
assert pr.get('head', {}).get('sha') == EXPECTED_HEAD, 'PR head mismatch'
job_rows = {j.get('id'): j for j in jobs_response.get('jobs', [])}
selected = {}
for name, job_id in JOBS.items():
    row = job_rows.get(job_id)
    assert row and row.get('name') == name, f'{name} job mismatch'
    assert row.get('run_id') == RUN_ID, f'{name} run mismatch'
    selected[name] = row

def curl_config_quote(value):
    return '"' + value.replace('\\', '\\\\').replace('"', '\\"') + '"'

def fetch_job_log(job_id):
    endpoint = f'https://api.github.com/{REPO_API}actions/jobs/{job_id}/logs'
    request_config = curl_config + 'url = ' + curl_config_quote(endpoint) + '\n'
    redirect_response = subprocess.run([
        'curl.exe', '-q', '--ipv4', '--silent', '--show-error', '--noproxy', 'api.github.com',
        '--connect-timeout', '8', '--max-time', '30', '--config', '-', '-D', '-', '-o', 'NUL'
    ], input=request_config.encode(), capture_output=True, timeout=40)
    assert redirect_response.returncode == 0, f'job {job_id} redirect request failed'
    match = re.search(rb'^location:\s*(.+)$', redirect_response.stdout, re.M | re.I)
    assert match, f'job {job_id} redirect missing'
    signed_url = match.group(1).decode('ascii').strip()
    parsed = urllib.parse.urlsplit(signed_url)
    assert parsed.scheme == 'https' and parsed.hostname and parsed.hostname.endswith('.blob.core.windows.net'), 'unexpected log redirect host'
    # Keep the signed URL in memory and pass it via curl config stdin, never argv/output/file.
    download_response = subprocess.run([
        'curl.exe', '-q', '--ipv4', '--silent', '--show-error', '--fail', '--noproxy', '*',
        '--connect-timeout', '8', '--max-time', '60', '--config', '-'
    ], input=('url = ' + curl_config_quote(signed_url) + '\n').encode(), capture_output=True, timeout=65)
    assert download_response.returncode == 0, f'job {job_id} log download failed'
    return download_response.stdout

logs = {name: fetch_job_log(row['id']) for name, row in selected.items()}
log_paths = {}
for name, data in logs.items():
    path = OUT / f'pr439-4866-{name}.log'
    path.write_bytes(data)
    log_paths[name] = path

def parse_failures(path):
    lines = [re.sub(r'^\d{4}-\d\d-\d\dT\S+Z ', '', x) for x in path.read_text(encoding='utf-8-sig').splitlines()]
    failures = []
    for i, line in enumerate(lines):
        match = re.match(r'^\s*not ok (\d+) - (.*)$', line)
        if not match:
            continue
        end = i + 1
        while end < len(lines) and lines[end].strip() != '...':
            end += 1
        block = lines[i:end + 1]
        if any("failureType: 'subtestsFailed'" in x for x in block):
            continue
        diagnostic = [x for x in block[1:] if not re.match(r'^\s*duration_ms:', x)]
        failures.append({'name': match.group(2), 'tapIndex': int(match.group(1)), 'logLine': i + 1, 'diagnostic': diagnostic})
    return lines, failures

current_lines, current_failures = parse_failures(log_paths['node-integration'])
old_lines, old_failures = parse_failures(OLD_AUDIT / 'pr439-9458-node-integration.log')
old_map = {f['name']: f for f in old_failures}
new_map = {f['name']: f for f in current_failures}
def normalize_diagnostic(diagnostic):
    return [re.sub(r'((?:tests|services)/[^\s():]+\.tsx?):\d+:\d+', r'\1:<line>:<column>', line.strip()) for line in diagnostic]
comparison = {
    'previousHead': '9458e847260d9155d07f934a58ba7cef7a9cf62d',
    'currentHead': EXPECTED_HEAD,
    'previousLeafFailures': len(old_failures),
    'currentLeafFailures': len(current_failures),
    'newFailureNames': sorted(set(new_map) - set(old_map)),
    'removedFailureNames': sorted(set(old_map) - set(new_map)),
    'sameDiagnostics': sorted(n for n in set(new_map) & set(old_map) if new_map[n]['diagnostic'] == old_map[n]['diagnostic']),
    'changedDiagnostics': sorted(n for n in set(new_map) & set(old_map) if new_map[n]['diagnostic'] != old_map[n]['diagnostic']),
    'sameNormalizedDiagnostics': sorted(n for n in set(new_map) & set(old_map) if normalize_diagnostic(new_map[n]['diagnostic']) == normalize_diagnostic(old_map[n]['diagnostic'])),
    'changedNormalizedDiagnostics': sorted(n for n in set(new_map) & set(old_map) if normalize_diagnostic(new_map[n]['diagnostic']) != normalize_diagnostic(old_map[n]['diagnostic'])),
    'newFailures': [new_map[n] for n in sorted(set(new_map) - set(old_map))],
    'removedFailures': [old_map[n] for n in sorted(set(old_map) - set(new_map))],
    'changedFailureDetails': [{'name': n, 'previous': old_map[n]['diagnostic'], 'current': new_map[n]['diagnostic']} for n in sorted(set(new_map) & set(old_map)) if new_map[n]['diagnostic'] != old_map[n]['diagnostic']],
}
(OUT / 'failure-comparison.json').write_text(json.dumps(comparison, indent=2), encoding='utf-8')

metadata = {
    'repository': 'lcviovoiv-bot/BioGenius', 'prNumber': 439,
    'runId': RUN_ID, 'runNumber': run.get('run_number'), 'runStatus': run.get('status'),
    'runConclusion': run.get('conclusion'), 'event': run.get('event'), 'workflowName': run.get('name'),
    'runAttempt': run.get('run_attempt'), 'headSha': run.get('head_sha'), 'expectedHeadSha': EXPECTED_HEAD,
    'prHeadSha': pr.get('head', {}).get('sha'),
    'jobs': {name: {k: row.get(k) for k in ('id', 'name', 'status', 'conclusion', 'started_at', 'completed_at', 'runner_name', 'labels')} | {
        'logBytes': len(logs[name]), 'logSha256': hashlib.sha256(logs[name]).hexdigest()
    } for name, row in selected.items()},
    'comparisonSource': str(OLD_AUDIT / 'pr439-9458-node-integration.log'),
    'comparisonSourceSha256': hashlib.sha256((OLD_AUDIT / 'pr439-9458-node-integration.log').read_bytes()).hexdigest(),
    'redirectHandling': 'signed URL kept in memory and supplied to curl via stdin config; not logged or persisted',
}
(OUT / 'run-metadata.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')

def tap_counts(lines):
    def total(label):
        matches = re.findall(r'^# ' + label + r' (\d+)\s*$', '\n'.join(lines), re.M)
        return int(matches[-1]) if matches else None
    return {label: total(label) for label in ('tests', 'pass', 'fail', 'skipped')}
summary = {
    'runConclusion': run.get('conclusion'),
    'jobs': {name: {'conclusion': selected[name].get('conclusion'), 'counts': tap_counts(parse_failures(log_paths[name])[0])} for name in selected},
    'nodeFailureComparison': {k: comparison[k] for k in ('previousLeafFailures', 'currentLeafFailures', 'newFailureNames', 'removedFailureNames', 'sameNormalizedDiagnostics', 'changedNormalizedDiagnostics')},
}
(OUT / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
print(json.dumps(summary, ensure_ascii=False))
