"""Validate source completeness, byte/line provenance, and executable plan links."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'docs/biomni-rebuild/production-plan-20261030'
MAPPING_FILES = ['mapping-early-a.json', 'mapping-early-b.json',
                 'mapping-product-runtime.json', 'mapping-late-tools.json',
                 'mapping-supplemental.json', 'mapping-supplemental-hpc.json']


def read(name):
    return json.loads((BASE / name).read_text(encoding='utf-8-sig'))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--git', default='git')
    args = parser.parse_args()
    c = read('research-coverage.json')
    supplemental = read('supplemental-coverage.json')
    plan = read('execution-backlog.json')
    require(c['revision'] == supplemental['revision'] == plan['baseline_revision'], 'revision disagreement')
    resolution = read('source-resolution-90.json')
    source = next(r for r in c['reports'] if r['path'] == resolution['source_path'])
    require(resolution['status'] == 'source_identity_confirmed' and resolution['confirmation_text'], 'missing source confirmation')
    require(resolution['source_sha256'] == source['sha256'] and resolution['source_git_blob'] == source['git_blob'], 'source resolution hash mismatch')
    require(resolution['mapped_section_ids'] == [s['id'] for s in source['sections']], 'source resolution section mismatch')
    require(plan['resolved_source_questions'] == [resolution] and not any(x['id'] == 'SRC-90' for x in plan['blocking_unknowns']), 'source resolution not applied')
    lock = read('planning-input-lock.json')
    require(lock['revision'] == c['revision'], 'planning input revision disagreement')
    for name, digest in lock['sha256'].items():
        require(Path(name).name == name, 'invalid planning input path')
        require(hashlib.sha256((BASE/name).read_bytes()).hexdigest() == digest, 'frozen planning input changed: '+name)
    frozen = read('frozen-acceptance-contracts.json')
    require(frozen == plan['frozen_acceptance_contracts'], 'release gates/acceptance contract changed')
    source_json = []
    for source in frozen['sources']:
        raw = subprocess.check_output([args.git, '-C', str(ROOT), 'show', c['revision']+':'+source['path']])
        require(hashlib.sha256(raw).hexdigest() == source['sha256'], 'original contract hash mismatch')
        source_json.append(json.loads(raw.decode('utf-8-sig')))
    require(frozen['gates'] == source_json[0]['gates'], 'original release gates lost')
    require(frozen['acceptance_groups'] == source_json[1]['acceptance_groups'] and
            len(frozen['acceptance_groups']) == 17, 'original acceptance groups lost')
    require(frozen['admin_entries'] == source_json[2]['admin_entries'] and len(frozen['admin_entries']) == 28,
            'original admin scope lost')
    require(frozen['resources'] == source_json[2]['resources'] and len(frozen['resources']) == 10,
            'original resource scope lost')
    listing = subprocess.check_output([args.git, '-C', str(ROOT), 'ls-tree', '-rz', c['revision']])
    expected = {}
    for record in listing.split(b'\0'):
        if not record:
            continue
        meta, path = record.split(b'\t', 1)
        path = path.decode()
        if path.startswith(tuple(c['scope_prefixes'])):
            _, kind, blob = meta.decode().split()
            require(kind == 'blob', 'unexpected non-blob research asset')
            expected[path] = blob
    assets = {a['path']: a for a in c['assets']}
    require(len(assets) == len(c['assets']) and set(assets) == set(expected), 'asset inventory incomplete/duplicated')
    docs = {d['path']: d for d in c['reports'] + supplemental['documents']}
    require(set(docs) == {p for p in expected if p.endswith('.md')}, 'Markdown source missing or duplicated')
    source_secrets = set()
    sections = {}
    process = subprocess.Popen([args.git, '-C', str(ROOT), 'cat-file', '--batch'],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        for path, blob in expected.items():
            process.stdin.write((blob + '\n').encode())
            process.stdin.flush()
            header = process.stdout.readline().decode().split()
            require(len(header) == 3 and header[1] == 'blob', 'Git blob read failure')
            raw = process.stdout.read(int(header[2]))
            require(process.stdout.read(1) == b'\n', 'Git framing failure')
            a = assets[path]
            require(a['git_blob'] == blob and a['sha256'] == hashlib.sha256(raw).hexdigest()
                    and a['bytes'] == len(raw), 'source mismatch: ' + path)
            if path not in docs:
                continue
            text = raw.decode('utf-8-sig')
            # Source may already contain sensitive captures. Never duplicate those values.
            for match in re.finditer(r'(?:session_id|auth_token|EXTERNAL_API_TOKEN)\s*[=:]\s*[`"\']?([A-Za-z0-9_.-]{24,})', text):
                source_secrets.add(match.group(1))
            lines = text.splitlines(keepends=True)
            last = 0
            for s in docs[path]['sections']:
                require(s['id'] not in sections, 'duplicate source section')
                require(s['start_line'] == last + 1 and s['end_line'] >= s['start_line'], 'non-contiguous source lines')
                body = ''.join(lines[s['start_line']-1:s['end_line']])
                require(hashlib.sha256(body.encode()).hexdigest() == s['text_sha256'], 'section content mismatch')
                sections[s['id']] = (path, s)
                last = s['end_line']
            require(last == len(lines), 'unindexed report tail: ' + path)
    finally:
        process.stdin.close()
        process.stdout.close()
        require(process.wait(timeout=30) == 0, 'Git batch failed')
    mappings = [m for f in MAPPING_FILES for m in read(f)]
    require(len(mappings) == len({m['section_id'] for m in mappings}) == len(sections), 'mapping count/duplicate')
    require({m['section_id'] for m in mappings} == set(sections), 'missing section decisions')
    tasks = {t['id']: t for t in plan['tasks']}
    require(set(tasks) == {f'T{i:02}' for i in range(39)} | {'N01','N02'}, 'original task scope lost')
    for original in read('task-contracts.json')['tasks']:
        require(all(tasks[original['id']].get(k) == v for k,v in original.items() if k != 'owner_role'),
                'original task contract changed: '+original['id'])
    legacy = read('legacy-requirement-links.json')
    require(len(legacy) == len({l['requirement_id'] for l in legacy}) == c['legacy_requirement_count'] == 748,
            'legacy requirement ID missing or duplicated')
    require(len({l['source'] for l in legacy}) == c['legacy_source_count'] == 54, 'legacy source scope lost')
    for l in legacy:
        require(re.fullmatch(r'[0-9A-Fa-f]{64}', l['source_sha256']) and set(l['candidate_task_ids']) <= set(tasks),
                'legacy source hash or task mapping invalid')
    for report in c['reports']:
        exact = [l['requirement_id'] for l in legacy if l['source'] == Path(report['path']).name
                 and l['source_sha256'].lower() == report['sha256']]
        require(report['legacy_requirement_ids'] == exact, 'legacy exact source association changed')
    items = {w['id']: w for w in plan['work_items']}
    links = read('section-task-links.json')
    require(len(links) == len(sections) and {l['section_id'] for l in links} == set(sections), 'compiled links incomplete')
    link_by_id = {l['section_id']: l for l in links}
    for m in mappings:
        require(m['task_ids'] and set(m['task_ids']) <= set(tasks), 'invalid task reference')
        require(m['disposition'] in {'implement','verification','correction','reference'}, 'invalid decision')
        require(isinstance(m['action'], str) and len(m['action']) >= 8, 'missing concrete action')
        require(isinstance(m['acceptance'], list) and bool(m['acceptance']) and
                all(isinstance(a,str) and a.strip() for a in m['acceptance']), 'missing acceptance')
        require(bool(m['evidence_required']), 'missing evidence contract')
        require(m['implementation_status'] == 'not_adjudicated', 'unsupported completion claim')
        compiled = items.get(link_by_id[m['section_id']]['work_item_id'])
        require(compiled is not None and all(compiled[k] == m[k] for k in
                ('task_ids','disposition','action','acceptance','evidence_required')), 'compiled decision differs from reviewed mapping')
    for link in links:
        require(link['work_item_id'] in items, 'dangling work item')
        w = items[link['work_item_id']]
        require(link['section_id'] in w['section_ids'], 'work item missing section')
        path, s = sections[link['section_id']]
        require(link['source_path'] == path and link['start_line'] == s['start_line']
                and link['end_line'] == s['end_line'], 'invalid source link')
    for task in tasks.values():
        require(set(task.get('depends_on', [])) <= set(tasks), 'dangling task dependency')
        require(all(w in items and task['id'] in items[w]['task_ids'] for w in task['work_item_ids']), 'invalid task work list')
        require(set(task['effective_depends_on']) == set(task.get('depends_on', [])) |
                set(task['additional_release_dependencies']), 'effective dependencies changed')
    order = [t for wave in plan['execution_order'] for t in wave['tasks']]
    require(len(order) == len(set(order)) == len(tasks) and set(order) == set(tasks), 'wave task missing/duplicate')
    wave_by_task = {t:i for i,wave in enumerate(plan['execution_order']) for t in wave['tasks']}
    for t in tasks.values():
        require(all(d in tasks and wave_by_task[d] < wave_by_task[t['id']] for d in t['effective_depends_on']),
                'cyclic dependency or prerequisite scheduled too late: '+t['id'])
    attachment_links = read('asset-task-links.json')
    require(len(attachment_links) == len(assets) and {a['path'] for a in attachment_links} == set(assets), 'unassigned asset')
    for a in attachment_links:
        require(a['task_ids'] and set(a['task_ids']) <= set(tasks) and a['action'] and a['acceptance'], 'asset missing assignment')
        require(a['sha256'] == assets[a['path']]['sha256'] and a['git_blob'] == assets[a['path']]['git_blob'], 'asset assignment source mismatch')
        require(set(a['work_item_ids']) <= set(items), 'asset assignment dangling work item')
    # Check only files owned by this plan, not unrelated concurrent work.
    owned = ['README.md', 'task-contracts.json', 'legacy-requirement-links.json',
             'research-coverage.json', 'supplemental-coverage.json', 'execution-backlog.json',
             'asset-task-links.json', 'section-task-links.json', 'planning-input-lock.json',
             'frozen-acceptance-contracts.json', 'source-resolution-90.json'] + MAPPING_FILES
    for name in owned:
        body = (BASE/name).read_text('utf-8-sig')
        require(not any(secret in body for secret in source_secrets), 'captured credential copied into new plan: ' + name)
    result = {'status': 'pass', 'baseline_revision': c['revision'],
              'assets': len(assets), 'markdown_documents': len(docs), 'sections': len(sections),
              'mapped_sections': len(mappings), 'tasks': len(tasks), 'work_items': len(items),
              'checks': ['exact Git tree asset inventory', 'all source SHA-256 and blob identities',
                         'all Markdown lines covered contiguously', 'section hashes',
                         'one task/acceptance decision per section', 'all T00-T38/N01/N02 retained',
                         'original A01-A17/gates/admin/resource contracts retained',
                         '748 legacy IDs/hashes and exact report associations', 'acyclic prerequisite-ordered waves',
                         'compiled task/section/asset referential integrity', 'no copied captured credentials'],
              'not_validated': ['application behavior', 'scientific correctness', 'production readiness']}
    (BASE/'validation-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
