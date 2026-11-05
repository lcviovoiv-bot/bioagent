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
configuration=read(control['active_configuration'])
worker_count=8 if configuration.get('schema_version',0)>=6 else 6
roster={f'WorkBuddy-{i}' for i in range(1,worker_count+1)}|{f'Qclaw-{i}' for i in range(1,4)}
require(set(control.get('executor_roster',[]))==roster,'configured WorkBuddy roster plus retired Qclaw identities required')
require(len(control['dispatches'])==worker_count+3 and {d['owner'] for d in control['dispatches']}==roster,'uniquely assigned executor tasks required')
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
if configuration.get('schema_version',0)>=3:
    require('dispatch_queue' in control,'versioned dispatch queue is mandatory')
if configuration.get('schema_version',0)>=4:
    require(configuration.get('queue_kind') == ('eight_source_priority' if configuration.get('schema_version',0)>=6 else 'six_source_execution' if configuration.get('schema_version') == 5 else 'six_review_followups'),'unknown versioned queue kind')
    queue=control['dispatch_queue']; qmap={x['id']:x for x in queue}
    specs=configuration.get('task_packages',[]); smap={x['id']:x for x in specs}
    expected={f'WB{i}{"S" if configuration.get("schema_version",0)>=5 else "R"}' for i in range(1,worker_count+1)}
    require(len(queue)==len(qmap)==len(specs)==len(smap)==worker_count and set(qmap)==set(smap)==expected,'unique current followups required')
    require(control.get('historical_dispatch_queues') and any(len(x['queue'])==12 for x in control['historical_dispatch_queues']),'retain twelve-package historical queue')
    dag(queue,'id','depends_on'); dag(queue,'id','integration_gates')
    paths={}
    for task,item in qmap.items():
        cfg=smap[task]; require(item['owner']==cfg['owner']==f'WorkBuddy-{task[2]}','followup owner mismatch')
        for field,other in [('exclusive_roots','files'),('base_sha','base_sha'),('document','document'),('depends_on','depends_on'),('integration_gates','integration_gates'),('canonical_tasks','tasks'),('canonical_packages','packages'),('branch_proposal','branch'),('requires_resigned_base','requires_resigned_base')]:
            require(item[field]==cfg[other],f'{task} followup/config mismatch {field}')
        require(re.fullmatch('[a-f0-9]{40}',item['base_sha']) is not None,'followup exact base')
        require(item['requires_resigned_base']==bool(item['depends_on']),'followup dependency base resign')
        require(item['state'] in ['assigned_awaiting_ack','claimed','running','awaiting_review','completed','blocked','released'],'followup state')
        require((ROOT/item['document']).exists(),'missing followup brief')
        require(set(item['canonical_tasks']) <= {t for package in item['canonical_packages'] for t in wmap[package]['tasks']},'followup package coverage')
        if item['state'] in ['claimed','running','awaiting_review']:
            require(item.get('ack_evidence') and item.get('branch') and item.get('worktree'),'followup active acknowledgment missing')
        if item['state']=='completed':
            require(item.get('review_evidence') and re.fullmatch('[a-f0-9]{40}',item.get('reviewed_head','')),'completed followup requires exact review')
            require(all(qmap[x]['state']=='completed' for x in item['integration_gates']) and (not item['integration_gates'] or item.get('integration_base_release')),'followup integration gate not released')
        for path in item['exclusive_roots']:
            require(not any(overlaps(path,prior) for prior in paths),'followup ownership overlap')
            require(not any(overlaps(path,prior) for prior in control['coordinator_exclusive']),'followup coordinator path')
            paths[path]=task
        current=next(x for x in control['dispatches'] if x['owner']==item['owner'])
        for key in ['id','owner','state','base_sha','document','exclusive_roots','canonical_tasks','canonical_packages']:
            require(current[key]==item[key],f'current followup mirror {key}')
    if configuration.get('schema_version',0)>=5:
        if configuration.get('schema_version',0)>=6:
            require(set(qmap['WB7S']['integration_gates'])=={'WB1S','WB2S','WB5S'},'science requires actual UI and input execution integration')
        require(set(qmap['WB2S']['integration_gates'])=={'WB1S','WB5S'},'runtime UI needs actual execution integration')
        require(qmap['WB3S']['integration_gates']==['WB4S'],'caller requires real ledger integration')
        require(qmap['WB5S']['integration_gates']==['WB1S'],'Next A1 wiring requires worker integration')
        require(set(qmap['WB6S']['integration_gates'])==expected-{'WB6S'},'CI requires all other integrated lanes')
        require(any(x['revision']=='V3.7' and len(x['queue'])==6 and all(t['state']=='completed' and t.get('reviewed_head') and t.get('review_evidence') for t in x['queue']) for x in control['historical_dispatch_queues']),'retain six exact reviewed corrective packages')
    else:
        require('WB2R' in qmap['WB1R']['integration_gates'],'stacked browser requires UI parent review')
        require('WB4R' in qmap['WB3R']['integration_gates'],'Go caller needs actual Go replay integration')
        require(set(qmap['WB6R']['integration_gates'])==expected-{'WB6R'},'CI integration gates must include five correction lanes')
    for name in ['53_V36四包独立复审与CI核实.md','55_六包退修与集成启动令.md',*[x['document'] for x in queue]]:
        for link in re.findall(r'\]\(([^)]+)\)',(ROOT/name).read_text(encoding='utf-8')):
            if link.startswith(('http://','https://','#')):continue
            require((ROOT/name).parent.joinpath(link.split('#',1)[0]).exists(),f'{name}: missing link {link}')
if 'dispatch_queue' in control and configuration.get('schema_version',0)<4:
    queue=control['dispatch_queue']; qmap={x['id']:x for x in queue}
    specs=configuration.get('task_packages',[]); smap={x['id']:x for x in specs}
    expected={f'WB{i}{phase}' for i in range(1,7) for phase in 'AB'}
    require(len(queue)==len(qmap)==len(specs)==len(smap)==12 and set(qmap)==set(smap)==expected,'twelve unique queued packages required')
    dag(queue,'id','depends_on')
    all_paths={}
    for item in queue:
        task=item['id']; cfg=smap[task]; owner=f'WorkBuddy-{task[2]}'
        require(item['owner']==cfg['owner']==owner,'queue owner mismatch')
        for field,other in [('exclusive_roots','files'),('base_sha','base_sha'),('document','document'),('depends_on','depends_on'),('canonical_tasks','tasks'),('canonical_packages','packages'),('branch_proposal','branch'),('requires_resigned_base','requires_resigned_base')]:
            require(item[field]==cfg[other],f'{task} queue/config mismatch {field}')
        require(re.fullmatch('[a-f0-9]{40}',item['base_sha']) is not None,'queue exact base')
        require(item['state'] in ['assigned_awaiting_ack','claimed','running','awaiting_review','completed','blocked','released'],'queue state')
        require((ROOT/item['document']).exists(),'missing queued brief')
        require(set(item['canonical_tasks']) <= {t for package in item['canonical_packages'] for t in wmap[package]['tasks']},'queue package coverage')
        if item['state'] in ['claimed','running','awaiting_review']:
            require(item.get('ack_evidence') and item.get('branch') and item.get('worktree'),'queued active acknowledgment missing')
        if item['state']=='completed':
            require(item.get('ack_evidence') and item.get('branch') and item.get('review_evidence') and re.fullmatch('[a-f0-9]{40}',item.get('reviewed_head','')), 'completed package requires exact-head review evidence')
        if task.endswith('B'):
            require(task[:-1]+'A' in item['depends_on'],'B must depend on own A')
        require(item['requires_resigned_base']==bool(item['depends_on']),'dependency base must be re-signed')
        if item['depends_on'] and item['state'] not in ['blocked','released']:
            require(all(qmap[x]['state']=='completed' for x in item['depends_on']) and item.get('base_release_evidence'),'dependent package has no explicit integrated base release')
        for path in item['exclusive_roots']:
            require(not any(overlaps(path,prior) for prior in all_paths),f'twelve-package ownership overlap {path}')
            require(not any(overlaps(path,prior) for prior in control['coordinator_exclusive']),f'queued coordinator-owned file {path}')
            all_paths[path]=task
    for owner in [f'WorkBuddy-{i}' for i in range(1,7)]:
        require(sum(x['owner']==owner for x in queue)==2,'two packages per owner')
        require(sum(x['owner']==owner and x['state'] in ['claimed','running','awaiting_review'] for x in queue)<=1,'multiple writing jobs per owner')
        current=next(d for d in control['dispatches'] if d['owner']==owner)
        authoritative=qmap[current['id']]
        for field in ['owner','state','base_sha','document','exclusive_roots','canonical_tasks','canonical_packages']:
            require(current[field]==authoritative[field],f'current dispatch/queue mismatch {owner} {field}')
    require(qmap['WB5A']['id'] in qmap['WB4A']['depends_on'],'event integration dependency')
    require('WB6A' in qmap['WB5B']['depends_on'],'mount/input snapshot dependency')
    for name in ['48_V34主控复审与合并.md','49_十二包并行执行令.md',*[x['document'] for x in queue]]:
        text=(ROOT/name).read_text(encoding='utf-8')
        for target in re.findall(r'\]\(([^)]+)\)',text):
            if target.startswith(('http://','https://','#')):continue
            require((ROOT/name).parent.joinpath(target.split('#',1)[0]).exists(),f'{name}: missing link {target}')
require(len({f['id'] for f in control['open_findings']})==len(control['open_findings']),'duplicate current finding IDs')
<<<<<<< HEAD
for name in ['README.md','08_最新执行总计划.md','11_AGENT派工与交接.md','17_主控盘点与推进顺序.md','18_WorkBuddy任务书.md','19_Qclaw任务书.md','21_WB02启动令.md','22_Qclaw分支裁定.md','23_Hermes任务书.md','24_WB02b与WB03启动令.md','27_三线下一包启动令.md','31_WB03R2与QC01R3启动令.md']:
=======
for name in ['README.md','08_最新执行总计划.md','11_AGENT派工与交接.md','17_主控盘点与推进顺序.md','18_WorkBuddy任务书.md','19_Qclaw任务书.md','21_WB02启动令.md','22_Qclaw分支裁定.md','23_Hermes任务书.md','24_WB02b与WB03启动令.md','27_三线下一包启动令.md']:
>>>>>>> origin/codex/biomni-review-wave207-210-20261022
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
