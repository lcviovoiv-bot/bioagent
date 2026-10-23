"""Print one pinned task/package handoff without claiming or executing it."""
import argparse
import json
import sys
from pathlib import Path

ROOT=Path(__file__).resolve().parent
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('id',help='T00-T38, W00-W17, or current WB1A-WB6B')
args=parser.parse_args()
def read(name):return json.loads((ROOT/name).read_text(encoding='utf-8-sig'))
control=read('15_主控审查与派工.json')
queued={x['id']:x for x in control.get('dispatch_queue',[])}
if args.id in queued:
    cfg=read(control['active_configuration'])
    spec=next(x for x in cfg['task_packages'] if x['id']==args.id)
    sys.stdout.reconfigure(encoding='utf-8')
    print(json.dumps({'authority':queued[args.id],'configuration':spec,'brief':(ROOT/spec['document']).read_text(encoding='utf-8'),'warning':'Brief retrieval does not claim/start a package. Dependencies and explicit integrated base release remain mandatory.'},ensure_ascii=False,indent=2))
    raise SystemExit(0)
plan=read('09_任务状态与执行清单.json')
tasks={t['id']:t for t in plan['tasks']}
packages={w['id']:w for w in plan['work_packages']}
claims={c['package_id']:c for c in read('14_执行锁.json')['claims']}
if args.id in tasks:
    selected=[tasks[args.id]]
    work=[w for w in packages.values() if args.id in w['tasks']]
elif args.id in packages:
    work=[packages[args.id]]
    selected=[tasks[i] for i in work[0]['tasks']]
else:parser.error('Unknown task/package ID')
ids={t['id'] for t in selected}
pr_ids={n for t in selected for n in t['pull_requests']}
payload={
 'snapshot_at':plan['snapshot_at'],
 'execution_baseline':plan['execution_baseline'],
 'read_first':['README.md','08_最新执行总计划.md sections 1-5','11_AGENT派工与交接.md','applicable AGENTS.md'],
 'tasks':selected,'work_packages':work,
 'claims':[claims[w['id']] for w in work],
 'open_findings':[f for f in plan['open_review_findings'] if f['task'] in ids],
 'pull_requests':[p for p in read('12_PR与审查快照.json')['pull_requests'] if p['number'] in pr_ids],
 'warning':'A brief is not an assignment or production approval. Refresh remote heads and obtain coordinator ownership before edits.'
}
sys.stdout.reconfigure(encoding='utf-8')
print(json.dumps(payload,ensure_ascii=False,indent=2))
