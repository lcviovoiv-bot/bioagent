"""Validate plan structure and retained frozen scope; never a product acceptance test."""
from __future__ import annotations
import json
import re
from pathlib import Path, PurePosixPath

ROOT=Path(__file__).resolve().parent
def read(name): return json.loads((ROOT/name).read_text(encoding='utf-8-sig'))
def require(condition, message):
    if not condition: raise ValueError(message)

def normalized(path):
    value=PurePosixPath(path.replace('\\','/'))
    require(not value.is_absolute() and '..' not in value.parts and str(value)!='.','invalid owned path')
    return str(value).rstrip('/').casefold()

def overlaps(a,b):
    a,b=normalized(a),normalized(b)
    return a==b or a.startswith(b+'/') or b.startswith(a+'/')
def dag(items,key,dependency_key):
    mapping={x[key]:x for x in items}; seen=set(); active=set()
    def visit(i):
        require(i in mapping,f'unknown dependency {i}')
        require(i not in active,f'cycle at {i}')
        if i in seen:return
        active.add(i)
        for p in mapping[i][dependency_key]: visit(p)
        active.remove(i);seen.add(i)
    for i in mapping:visit(i)

plan=read('09_任务状态与执行清单.json')
old=read('../02_任务清单.json')
tasks=plan['tasks']; mapping={t['id']:t for t in tasks}; original={t['id']:t for t in old['tasks']}
require(len(tasks)==39 and len(mapping)==39 and set(mapping)=={f'T{i:02d}' for i in range(39)},'T00-T38 coverage')
for i,t in mapping.items():
    for field in ['title','phase','depends_on','affected_areas','acceptance']:
        require(t[field]==original[i][field],f'{i} frozen {field} changed')
    require(t['next_actions'] and t['owner_role'] and t['entry_paths'],f'{i} not executable')
    require(t['evidence_level'] in plan['levels'],f'{i} invalid level')
dag(tasks,'id','depends_on')
require('T38' in mapping['T29']['depends_on'],'T29 cannot bypass backend/resource acceptance')
gates={g['id'] for g in plan['gates']}
for t in tasks:
    require(set(t['exit_gates'])<=gates,f"unknown gate {t['id']}")

accepted=read('10_验收与证据.json')['acceptance_groups']
frozen={i:text for i,text in re.findall(r'^- (A\d{2}) (.+)$',(ROOT.parent/'01_全面改造计划.md').read_text(encoding='utf-8-sig'),re.M)}
require(len(accepted)==17 and {a['id'] for a in accepted}=={f'A{i:02d}' for i in range(1,18)},'A01-A17 coverage')
for a in accepted:
    require(a['frozen_criterion']==frozen[a['id']],f"altered acceptance {a['id']}")
    require(a['required_next_evidence'] and a['record_fields'],f"missing evidence recipe {a['id']}")
for t in tasks:require(set(t['acceptance_groups'])<=set(frozen),f"invalid A map {t['id']}")
scope=read('13_能力后台参考库范围.json')
require(len(scope['capabilities'])==24,'24 capability domains')
require(len(scope['admin_entries'])==28 and len({r['id'] for r in scope['admin_entries']})==28,'28 distinct admin entries')
required_resources={'alphafold2','boltz','boltzgen','esmc','rfantibody','star','annotations','checkm2','sniffles','bakta'}
require({r['resource_id'] for r in scope['resources']}==required_resources and len(scope['resources'])==10,'ten reference families')
for c in scope['capabilities']:require(c['task'] in mapping and c['acceptance'] in frozen,f"invalid C map {c['id']}")
require(scope['source_corrections']['capability_schema_keys']==15,'R51 schema field correction lost')

prs=read('12_PR与审查快照.json'); pmap={p['number']:p for p in prs['pull_requests']}
require(set(range(164,202))<=set(pmap),'original PR164-201 snapshot coverage')
for t in tasks:require(set(t['pull_requests'])<=set(pmap),f"unknown PR {t['id']}")
require(prs['implementation_baseline']['sha']==pmap[187]['headRefOid'],'implementation baseline head mismatch')
for p in pmap.values():require(re.fullmatch('[a-f0-9]{40}',p['headRefOid']) is not None,f"invalid SHA {p['number']}")
work=plan['work_packages']; wmap={w['id']:w for w in work}
require(len(wmap)==len(work)==18,'18 work packages')
for w in work:
    require('claim_state' not in w and w['claim_registry']=='14_执行锁.json','claim state must have one authoritative registry')
dag(work,'id','depends_on_packages')
require({t for w in work for t in w['tasks']}==set(mapping),'work packages must cover all original tasks')
locks=read('14_执行锁.json')
require(locks['coordinator_only'] is True,'claim ownership missing')
require({c['package_id'] for c in locks['claims']}==set(wmap),'claim registry coverage')
owned={}
for claim in locks['claims']:
    require(claim['state'] in ['unclaimed','claimed','running','awaiting_review','completed','blocked','released'],f"invalid claim state {claim['package_id']}")
    if claim['state'] in ['claimed','running','awaiting_review']:
        require(claim['owner'] and claim['branch'] and re.fullmatch('[a-f0-9]{40}',claim['base_sha'] or '') and claim['owned_files'],f"incomplete active claim {claim['package_id']}")
        for path in claim['owned_files']:
            require(path not in owned,f"overlapping file claim {path}")
            owned[path]=claim['package_id']
for i in plan['open_review_findings']:require(i['task'] in mapping and (i['pr'] is None or i['pr'] in pmap),'finding references')

control=read('15_主控审查与派工.json')
roster={f'WorkBuddy-{i}' for i in range(1,7)}|{f'Qclaw-{i}' for i in range(1,4)}
require(set(control.get('executor_roster',[]))==roster,'six WorkBuddy and three Qclaw identities required')
require(len(control['dispatches'])==9 and {d['owner'] for d in control['dispatches']}==roster,'nine uniquely assigned executor tasks required')
require(len({d['id'] for d in control['dispatches']})==len(control['dispatches']),'duplicate dispatch IDs')
configuration=read(control['active_configuration'])
configured={d['owner']:d for d in configuration['owners']}
require(set(configured)==roster and configuration['max_writing_jobs_per_executor']==1,'executor configuration mismatch')
require(re.fullmatch('[a-f0-9]{40}',configuration['common_code_base']) is not None,'common base must be exact SHA')
assigned_paths={}
for d in control['dispatches']:
    require(d['owner'] in roster,'unknown named owner')
    require(d['state'] in ['assigned_awaiting_ack','claimed','running','awaiting_review','completed','blocked','released'],'invalid named dispatch state')
    if d['state'] in ['claimed','running','awaiting_review','completed']:
        require(d.get('ack_evidence') and d.get('branch') and d.get('exclusive_roots') and re.fullmatch('[a-f0-9]{40}',d.get('base_sha','')),'active dispatch requires real acknowledgment, branch, base and owned files')
    require(set(d['canonical_tasks'])<=set(mapping) and set(d['canonical_packages'])<=set(wmap),'named dispatch references')
    require(set(d['canonical_tasks']) <= {t for package in d['canonical_packages'] for t in wmap[package]['tasks']}, 'named dispatch package does not cover its tasks')
    require(d['canonical_tasks']==configured[d['owner']]['tasks'] and d['canonical_packages']==configured[d['owner']]['packages'], 'configured task/package mapping differs from authority')
    require((ROOT/d['document']).exists(),'missing named handoff')
    require(d['document']==configured[d['owner']]['document'] and d['exclusive_roots']==configured[d['owner']]['files'],'configuration file locks differ from authority')
    require(d['base_sha']==configured[d['owner']]['base_sha'],'configured base differs from authority')
    for path in d['exclusive_roots']:
        require(not any(overlaps(path,other) for other in assigned_paths),f'overlapping named dispatch {path}')
        require(not any(overlaps(path,other) for other in control['coordinator_exclusive']),'shared file assigned to external lane')
        assigned_paths[path]=d['owner']
require(control['open_findings']==plan['open_review_findings'],'generated current findings disagree with coordinator')
require(len({f['id'] for f in control['open_findings']})==len(control['open_findings']),'duplicate current finding IDs')
for name in ['README.md','08_最新执行总计划.md','11_AGENT派工与交接.md','17_主控盘点与推进顺序.md','18_WorkBuddy任务书.md','19_Qclaw任务书.md','21_WB02启动令.md','22_Qclaw分支裁定.md','23_Hermes任务书.md','24_WB02b与WB03启动令.md','27_三线下一包启动令.md','31_WB03R2与QC01R3启动令.md']:
    text=(ROOT/name).read_text(encoding='utf-8')
    for target in re.findall(r'\]\(([^)]+)\)',text):
        if target.startswith(('https://','http://','#')):continue
        require((ROOT/target.split('#',1)[0]).exists(),f'{name}: missing link {target}')
    require(not re.search(r'\b(?:TODO|TBD)\b',text),f'{name}: placeholder remains')
cards=(ROOT/'08_最新执行总计划.md').read_text(encoding='utf-8')
require(set(re.findall(r'^### (T\d{2}) ',cards,re.M))==set(mapping),'task cards coverage')
require('0.0.0' not in cards,'placeholder version')
summary={'plan_structure':'validated','task_count':39,'phases':sorted({t['phase'] for t in tasks},key=lambda x:int(x[1:])),'acceptance_count':17,'capability_domains':24,'admin_entries':28,'resource_families':10,'work_packages':18,'review_findings':len(plan['open_review_findings']),'business_code_changed_by_plan':False,'product_acceptance_proven_by_this_validator':False,'note':'Structure/links/dependencies checked. Does not execute scientific/HPC/billing or authorize production.'}
(ROOT/'validation.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(summary,ensure_ascii=True))
