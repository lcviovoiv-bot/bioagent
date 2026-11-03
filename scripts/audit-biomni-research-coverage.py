"""Index every tracked research asset and report section at an immutable revision.

This inventories scope, not implementation acceptance. Full originals stay at their
Git blobs; no credentials or report bodies are copied into generated planning data.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--git', default='git')
    parser.add_argument('--revision', required=True)
    parser.add_argument('--legacy-requirements', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]

    def git(*parts):
        return subprocess.check_output([args.git, '-C', str(root), *parts])

    revision = git('rev-parse', args.revision + '^{commit}').decode().strip()
    legacy_bytes = args.legacy_requirements.read_bytes()
    legacy = json.loads(legacy_bytes.decode('utf-8-sig'))
    legacy_by_name = {}
    for item in legacy:
        name = item['source'].replace('\\', '/').rsplit('/', 1)[-1]
        legacy_by_name.setdefault(name, []).append(item)
    prefixes = ('docs/biomni-rebuild/rea-20261020/',
                'docs/biomni-rebuild/reverse-20261028/')
    assets, reports, supplemental = [], [], []
    # Enumerate the complete tree, never rely on a truncated console listing.
    for record in git('ls-tree', '-rz', revision).split(b'\0'):
        if not record:
            continue
        meta, raw_path = record.split(b'\t', 1)
        _, kind, blob = meta.decode().split()
        path = raw_path.decode('utf-8')
        if kind != 'blob' or not path.startswith(prefixes):
            continue
        content = git('cat-file', 'blob', blob)
        digest = hashlib.sha256(content).hexdigest()
        assets.append({'path': path, 'git_blob': blob, 'sha256': digest,
                       'bytes': len(content), 'scope_status': 'included_reference',
                       'implementation_status': 'not_adjudicated'})
        is_report = (path.startswith(prefixes[0] + '01_报告/') or
                     path.startswith(prefixes[1])) and path.endswith('.md')
        if not path.endswith('.md'):
            continue
        lines = content.decode('utf-8-sig').splitlines(keepends=True)
        starts = [0] if lines else []
        fence = None
        for i, line in enumerate(lines):
            match = re.match(r'^\s{0,3}(`{3,}|~{3,})', line)
            if match:
                marker = match.group(1)
                if fence is None:
                    fence = marker
                elif marker[0] == fence[0] and len(marker) >= len(fence):
                    fence = None
                continue
            if fence is None and i and re.match(r'^#{1,6}\s', line):
                starts.append(i)
        sections = []
        for n, begin in enumerate(starts):
            end = starts[n + 1] if n + 1 < len(starts) else len(lines)
            sections.append({'id': ('R-' if is_report else 'S-') + hashlib.sha256(
                (path + ':' + str(begin + 1)).encode()).hexdigest()[:16],
                'start_line': begin + 1, 'end_line': end,
                'text_sha256': hashlib.sha256(''.join(lines[begin:end]).encode()).hexdigest(),
                'task_mapping_status': 'see_mapping_files',
                'acceptance_status': 'not_verified'})
        old = legacy_by_name.get(Path(path).name, [])
        exact = [x for x in old if x['source_sha256'].lower() == digest]
        target_documents = reports if is_report else supplemental
        target_documents.append({'path': path, 'sha256': digest, 'git_blob': blob,
                        'legacy_requirement_ids': [x['requirement_id'] for x in exact],
                        'legacy_match': 'exact_bytes' if exact else 'absent_or_changed',
                        'candidate_task_ids': sorted({t for x in exact for t in x['candidate_task_ids']}),
                        'correction_review': 'see_mapping_correction_notes_original_preserved',
                        'sections': sections})
        assert sum(s['end_line'] - s['start_line'] + 1 for s in sections) == len(lines)
    args.output.mkdir(parents=True, exist_ok=True)
    result = {'schema_version': 1, 'revision': revision,
              'scope_prefixes': prefixes,
              'scope_rule': 'Every Git blob in both research archives; every Markdown report line indexed, including preamble and code fences.',
              'legacy_requirements_sha256': hashlib.sha256(legacy_bytes).hexdigest(),
              'legacy_requirement_count': len(legacy),
              'legacy_source_count': len({x['source'] for x in legacy}),
              'asset_count': len(assets), 'report_count': len(reports),
              'section_count': sum(len(r['sections']) for r in reports),
              'reports_without_exact_legacy_match': sum(not r['legacy_requirement_ids'] for r in reports),
              'round80': 'commercial_package_whitepaper_included',
              'round90': 'source_unconfirmed_not_invented',
              'release_gate': 'Inventory is not semantic mapping, implementation, scientific validation, or production acceptance.',
              'assets': assets, 'reports': reports}
    target = args.output / 'research-coverage.json'
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (args.output / 'supplemental-coverage.json').write_text(json.dumps(
        {'revision': revision, 'documents': supplemental}, ensure_ascii=False,
        indent=2) + '\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in result.items() if k not in ('assets', 'reports')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
