"""Compile reviewed section decisions into an executable, traceable task backlog."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'docs/biomni-rebuild/production-plan-20261030'
MAPPING_FILES = ['mapping-early-a.json', 'mapping-early-b.json',
                 'mapping-product-runtime.json', 'mapping-late-tools.json',
                 'mapping-supplemental.json', 'mapping-supplemental-hpc.json']


def read(name):
    return json.loads((BASE / name).read_text(encoding='utf-8-sig'))


def write(name, value):
    (BASE / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def main():
    coverage = read('research-coverage.json')
    docs = coverage['reports'] + read('supplemental-coverage.json')['documents']
    sections = {s['id']: (d, s) for d in docs for s in d['sections']}
    contracts = read('task-contracts.json')['tasks']
    task_ids = {t['id'] for t in contracts}
    mappings = []
    for name in MAPPING_FILES:
        mappings.extend(read(name))
    actual = [m['section_id'] for m in mappings]
    assert len(actual) == len(set(actual)), 'duplicate section decisions'
    assert set(actual) == set(sections), f'missing={len(set(sections)-set(actual))}, extra={len(set(actual)-set(sections))}'
    items = {}
    for m in mappings:
        assert m['task_ids'] and set(m['task_ids']) <= task_ids, m['section_id']
        assert m['action'] and m['acceptance'] and m['evidence_required'], m['section_id']
        assert m['implementation_status'] == 'not_adjudicated'
        data = {k: m[k] for k in ('task_ids', 'disposition', 'action', 'acceptance', 'evidence_required')}
        encoded = json.dumps(data, ensure_ascii=False, sort_keys=True).encode()
        item_id = 'WP-' + hashlib.sha256(encoded).hexdigest()[:12]
        item = items.setdefault(item_id, {'id': item_id, **data, 'section_ids': [],
                                         'implementation_status': 'not_adjudicated'})
        item['section_ids'].append(m['section_id'])
        m['work_item_id'] = item_id
    by_section = {m['section_id']: m for m in mappings}
    owner = {}
    for t in contracts:
        n = int(t['id'][1:]) if t['id'].startswith('T') else 99
        if n in (0, 1, 17, 18, 22, 28, 29, 30): lane = '主控/集成与独立验收'
        elif n in (2, 3, 5, 7, 8, 9, 14, 15, 26): lane = 'A1/运行隔离与模型账本'
        elif n in (16, 25): lane = '上传下载与归档'
        elif n in (4, 6, 23): lane = '工作台/澄清/SSE与检索'
        elif n in (10, 11, 12, 13, 19, 20, 21, 36, 37): lane = '工具/MCP/Nextflow与参考库'
        else: lane = '后台/权限/指标与Atlas'
        owner[t['id']] = lane
    for item in items.values():
        item['owner_role'] = owner[item['task_ids'][0]]
        item['collaborating_roles'] = sorted({owner[t] for t in item['task_ids']} - {item['owner_role']})
        item['priority'] = 'P0' if set(item['task_ids']) & {'T00','T01','T02','T03','T05','T07','T08','T09','T15','T26','T27','T29','T31'} else 'P1'
        item['exit_rule'] = '全部列明验收通过且证据绑定精确候选提交；reference/correction交付仅关闭研究处理，不关闭实现任务。'
    tasks = []
    for t in contracts:
        ids = sorted(i for i, w in items.items() if t['id'] in w['task_ids'])
        tasks.append({**t, 'owner_role': owner[t['id']],
                      'original_acceptance_is_historical': True,
                      'work_item_ids': ids,
                      'planning_status': 'mapped_with_acceptance',
                      'implementation_status': 'not_adjudicated',
                      'release_acceptance': '逐项原合同及全部新增工作项验收，未运行/阻塞不得视为完成；证据需含commit、输入与环境、命令或操作、结果和审查。'})
    # Preserve historical dependencies, add explicit full-scope release dependencies.
    additional = {'N01': ['T11','T12','T23','T27','T35'],
                  'N02': ['T11','T12','T23','T27','T35'], 'T29': ['N01','N02']}
    for t in tasks:
        t['additional_release_dependencies'] = additional.get(t['id'], [])
        t['effective_depends_on'] = sorted(set(t.get('depends_on', [])) | set(t['additional_release_dependencies']))
    remaining = {t['id']: t for t in tasks}
    completed, waves = set(), []
    while remaining:
        ready = sorted(k for k, t in remaining.items() if set(t['effective_depends_on']) <= completed)
        assert ready, 'cyclic release dependencies'
        waves.append({'wave': 'W' + str(len(waves)), 'tasks': ready,
                      'deliverable': '该批任务的原合同与新增工作项全部验收；可提前进行不依赖前置验收的隔离准备。'})
        completed.update(ready)
        for k in ready:
            del remaining[k]
    # Explicit, deterministic routing of non-prose evidence by archival purpose.
    groups = {
        '02_HPC实证': ['T19', 'T20', 'T21', 'T22'],
        '03_证据数据': ['T01', 'T02', 'T04', 'T30'],
        '04_脚本': ['T01', 'T28'], '06_站点更新监控': ['T01', 'T35'],
        '01_开源Biomni源码': ['T01', 'T05', 'T06', 'T07', 'T08', 'T09', 'T10', 'T11', 'T12', 'T13', 'T28'],
        '02_私有包溯源': ['T01', 'T10', 'T13'],
        '03_平台脚本源码': ['T19', 'T20', 'T21'],
        '04_HPC工具与技能文档': ['T10', 'T19', 'T20', 'T21'],
        '05_计费与回调协议': ['T04', 'T26', 'T32'],
        '06_商业版差异与数据库图谱': ['T11', 'T12', 'T35'],
        '07_GPU模型沙箱三通道': ['T07', 'T08', 'T21', 'T32'],
        '08_领域知识库与任务评测': ['T06', 'T12', 'T28'],
        '09_沙箱安全与逃逸面': ['T08', 'T09', 'T27'],
        '10_领域工具面与实验协议': ['T10', 'T12'],
        '11_配置层与环境构建': ['T07', 'T08', 'T09', 'T13'],
        '12_官方评测基准benchmark': ['T28'],
        '第50轮_前端视觉层CSS': ['T23', 'T33'],
        '第51轮_端点计费与平台管理面': ['T30', 'T31', 'T32', 'T33', 'T34', 'T35', 'T36', 'T37', 'T38'],
        '第52轮_能力目录语义深挖': ['T35'],
        '第54轮_参考库全表泄露版': ['T36', 'T37'],
        '第55轮_流水线目录与参考库依赖': ['T19', 'T20', 'T36', 'T37'],
        '第56轮_HPC层私有源码泄露': ['T19', 'T20', 'T21', 'T37'],
    }
    documents = {d['path']: d for d in docs}
    assets = []
    for a in coverage['assets']:
        if a['path'] in documents:
            decisions = [by_section[s['id']] for s in documents[a['path']]['sections']]
            assigned = sorted({t for m in decisions for t in m['task_ids']})
            related = sorted({m['work_item_id'] for m in decisions})
            method = 'reviewed_section_decisions'
        else:
            assigned = next((ids for segment, ids in groups.items() if segment in a['path'].split('/')), ['T01'])
            related = []
            method = 'supporting_asset_contract'
        assets.append({'path': a['path'], 'sha256': a['sha256'], 'git_blob': a['git_blob'],
                       'task_ids': assigned, 'work_item_ids': related, 'assignment': method,
                       'action': '在关联任务中核对该版本原始工件与实现合同；保留全文/字节及来源，派生fixture须脱敏并记录转换关系。',
                       'acceptance': ['原始SHA-256与Git blob一致；派生证据可回溯到此资产；快照/脚本/截图不得独立证明本项目执行通过。',
                                      '源码、数据、目录、HTML等各项引用保持可检索；若与正文冲突，记录差异并以可重现结果裁决，不静默丢弃。'],
                       'implementation_status': 'not_adjudicated'})
    result = {'schema_version': 2, 'baseline_revision': coverage['revision'],
              'scope': 'T00-T38 + N01/N02; original acceptance groups and gates preserved',
              'counts': {'tasks': len(tasks), 'work_items': len(items), 'report_sections': coverage['section_count'],
                         'supplemental_sections': len(sections)-coverage['section_count'],
                         'assets': len(assets), 'mapped_sections': len(mappings)},
              'release_status': 'NO_GO_until_implementation_and_candidate_validation_complete',
              'evidence_fields': ['candidate_commit', 'input_hashes', 'environment_versions', 'command_or_ui_steps',
                                  'expected_result', 'actual_result', 'negative_cases', 'reviewer', 'artifact_paths'],
              'blocking_unknowns': [{'id': 'SRC-90', 'owner_role': owner['T01'], 'task_ids': ['T01'],
                                    'action': '确认第90轮来源或由原作者明确其与其它汇总文档的对应关系，记录来源证据。',
                                    'acceptance': '找到全文及来源哈希，或取得有来源的轮次更正；不能凭终版手册一句话认定不存在/已覆盖。',
                                    'status': 'source_unconfirmed'}],
              'execution_order': waves,
              'frozen_acceptance_contracts': read('frozen-acceptance-contracts.json'),
              'parallelism': '波次是完整退出依赖；可提前做隔离准备。按唯一文件所有权派工，未读现有回执不得重复启动旧会话。',
              'next_dispatch': [
                  {'id':'NEXT-01','task_ids':['T00','T01','T28','T29'], 'owner_role':'主控/集成与独立验收',
                   'action':'固定最终候选SHA，补齐所需CI；把未发布本地审计、T17和天河结果核验归档；先裁决旧PR吸收关系再清理。',
                   'acceptance':['每个必需job对应同一候选SHA并成功，cancelled/skipped不作通过。','旧版本天河结果与候选结果分列；归档有来源、hash、脱敏与修正关系。']},
                  {'id':'NEXT-02','task_ids':['T05','T07','T15','T26'], 'owner_role':'A1/运行隔离与模型账本',
                   'action':'在现有签名门禁上接入真实可信注册、run级持久回执、model/config绑定及派发前撤权和终态close。',
                   'acceptance':['注册失败不派发；并发/重启/重放不重复请求或扣费。','撤销和过期回执拒绝；provider凭据不出受信边界。']},
                  {'id':'NEXT-03','task_ids':['T08','T09','T19','T22','T37'], 'owner_role':'A1/运行隔离与模型账本',
                   'action':'准备满足隔离要求的Linux验证环境；验证只读输入、网络策略及取消/超时整树回收，再验HPC成功失败续跑。',
                   'acceptance':['探针验证实际权限/设备/cgroup能力，不能凭安装状态或平台名代替。','进程树停止且无后续写入，提交bundle等于preflight字节，缺条件保持blocked。']},
                  {'id':'NEXT-04','task_ids':['T16','T17','T18','T25','T28'], 'owner_role':'主控/集成与独立验收',
                   'action':'冻结本项目Airway输入、CSV/TSV转换、统计设计/软件环境及容差，走真实审批到报告下载闭环。',
                   'acceptance':['计数、脚本、环境和结果可复算；823/790等不同试验不混算。','产物、引用、使用量、运行ID与批准版本一致，含失败和撤权下载反例。']},
                  {'id':'NEXT-05','task_ids':['T29'], 'owner_role':'主控/集成与独立验收',
                   'action':'在隔离的生产同构数据库与候选镜像演练迁移、备份、恢复、灰度和回滚，输出GO/NO-GO。',
                   'acceptance':['备份真实恢复后关键表/权限/账务校验一致；迁移失败可回滚。','全部必需验收/CI/独立审查有最终候选证据，生产切换按明确环境和授权范围执行。']}
              ],
              'tasks': tasks, 'work_items': list(items.values())}
    write('execution-backlog.json', result)
    write('asset-task-links.json', assets)
    write('section-task-links.json', [{'section_id': m['section_id'], 'work_item_id': m['work_item_id'],
                                      'source_path': sections[m['section_id']][0]['path'],
                                      'start_line': sections[m['section_id']][1]['start_line'],
                                      'end_line': sections[m['section_id']][1]['end_line']} for m in mappings])
    print(json.dumps(result['counts']))


if __name__ == '__main__':
    main()
