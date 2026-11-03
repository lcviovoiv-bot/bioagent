"""Rebuild the conservative progress view without changing frozen contracts."""
import collections
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'docs/biomni-rebuild/production-plan-20261030'
OUT = BASE / 'progress-20261030'

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

def write(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()

backlog = read(BASE / 'execution-backlog.json')
contracts = read(BASE / 'task-contracts.json')['tasks']
review = read(OUT / 'task-review-input.json')
assert len(contracts) == len(review['tasks']) == 41
assert {t['id'] for t in contracts} == {t['id'] for t in review['tasks']}
assert len({t['id'] for t in review['tasks']}) == 41
by_id = {t['id']: t for t in review['tasks']}
for contract in contracts:
    task = by_id[contract['id']]
    assert task['status'] in {'accepted', 'partial', 'not_completed', 'blocked'}
    assert task['remaining'] and task['evidence']
    # This audit does not grant complete product-task acceptance.
    assert task['status'] != 'accepted'
    task['title'] = contract['title']
    task['original_acceptance'] = contract['acceptance']
    task['contract_sha256'] = digest(contract)
    task['work_item_ids'] = [w['id'] for w in backlog['work_items'] if task['id'] in w['task_ids']]
    task['assessment_scope'] = 'task_level; implementation evidence is not all-criteria acceptance'
write('task-progress.json', review)
items = []
for item in backlog['work_items']:
    assert all(t in by_id for t in item['task_ids'])
    items.append({
        'id': item['id'], 'task_ids': item['task_ids'],
        'section_ids': item['section_ids'], 'contract_sha256': digest(item),
        'action': item['action'], 'acceptance': item['acceptance'],
        'implementation_status': 'not_adjudicated',
        'review_state': 'pending_item_specific_evidence',
        'product_accepted': False,
        'task_assessments': [{'task_id': t, 'status': by_id[t]['status'],
                              'reference': 'task-progress.json#' + t} for t in item['task_ids']],
        'remaining': '逐条核对所有验收条件与候选提交、输入、实际输出和独立审查；任务级代码引用不自动下推为本项完成。'
    })
assert len(items) == len({w['id'] for w in items}) == 1686
write('work-item-progress.json', {'scope': 'coverage binding, not completed implementation adjudication', 'items': items})
counts = dict(collections.Counter(t['status'] for t in review['tasks']))
counts.setdefault('accepted', 0)
write('validation.json', {
    'task_count': len(contracts), 'task_status_counts': counts,
    'work_item_count': len(items), 'work_items_pending_item_specific_evidence': len(items),
    'backlog_sha256': hashlib.sha256((BASE / 'execution-backlog.json').read_bytes()).hexdigest(),
    'contracts_sha256': hashlib.sha256((BASE / 'task-contracts.json').read_bytes()).hexdigest(),
    'source_counts_preserved': backlog['counts'], 'production_decision': 'NO_GO',
    'limitations': ['尚未完成 1686 项逐条件实现验收；没有以任务级状态代替工作项验收。',
                   '历史运行、本地测试、源码检查、当前 CI 分别记载；不拼接为同候选运行证据。']
})
print(json.dumps({'task_status_counts': counts, 'pending_work_items': len(items)}, ensure_ascii=False))
