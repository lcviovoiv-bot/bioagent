"""Build handoff metadata using stdlib only. Does not modify code, Git refs or services."""
from __future__ import annotations
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OLD = ROOT.parent

def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))

def write(name, value):
    (ROOT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

updates = read(ROOT / "task_updates.json")
source = read(OLD / "02_任务清单.json")
snapshot = read(ROOT / "12_PR与审查快照.json")
levels = {
    "L0": "规划/未实现；不能称有可用执行能力",
    "L1": "静态清单/合同/helper及单测；不证明接入运行时",
    "L2": "真实入口已接线且路径测试；仍须实际环境/端到端证据",
    "L3": "指定有限范围有实际执行/真实字节或账本证据；不能外推全任务",
    "L4": "按冻结A组完成独立验收并记录精确版本、负例与证据",
    "L5": "另获生产授权且部署/灰度/回滚实测完成"
}
gate_text = {
 "G0":"复审修复、CI接线、最新PR审查和集成起点固定",
 "G0-fixes":"177/181/185/186残余反例已修、负例在CI执行、复审最新SHA",
 "G0-ci":"177/181/184/185/186新增测试被实际CI步骤调用",
 "G0-review-new":"188/189/190精确SHA审查完成；无未处置阻断项",
 "G1":"集成线继承187；旧工作树保护；真实固定工具、账务、迁移与旧guard回归通过",
 "G2-sandbox":"每run OS隔离/挂载/资源/网络及逃逸后代终止证明、持久namespace实测",
 "G2-A1":"真实A1多轮工具循环、准确调用预算、失败修正与usage实测",
 "G2-runtime":"独立worker/会话/事件与恢复真实运行通过",
 "G3-tools":"signature桥接及分批真实工具正反例完成，矩阵诚实",
 "G3-airway":"合法完整原始输入hash与科学环境/方案冻结",
 "G3-science":"Airway真实DESeq2与独立重算/失败取消修订通过",
 "G4-preflight":"已批准、已校验与实际提交的bundle字节hash相同",
 "G4-compose":"可执行Nextflow compose及已核验commit/container固定",
 "G4-lifecycle":"同一run生命周期适配器、乱序鉴权/轮询与幂等接线通过",
 "G4-live":"预算授权的真实HPC成功/失败/cancel/resume和产物usage已取证",
 "G5-evidence":"第50/51轮逐项事实与权限集合冻结，15字段等订正纳入",
 "G5-rbac":"真实member/org-admin/platform-admin服务端矩阵、跨scope和撤权通过",
 "G5-billing":"Local/Go各自权威真实冻结结算补偿和周期限额通过",
 "G5-workbench":"真实运行的浏览器跨会话/断线/预览/审批/下载与视觉证据",
 "G5-admin":"28入口均有真实职责、API、权限及逐状态/视觉证据或用户确认差异",
 "G5-config":"版本化配置实际影响新run，区域出口、发布审批与回滚通过",
 "G5-resources":"10类完整登记；上线项hash/兼容/许可/实际工具验证，不伪造available",
 "G5-delivery":"数值从表重算、真实报告/授权ZIP和离线replay通过",
 "G6-admin":"A14–A17完整端到端验证，管理变更影响实际run/账本/挂载",
 "G7-acceptance":"A01–A17全过或用户明确接受差异，全面工具与独立科研评测完结",
 "EXPLICIT_HPC_BUDGET":"具名隔离环境、数据、资源/费用上限与执行窗口已获用户授权",
 "EXPLICIT_PRODUCTION_APPROVAL":"备份/恢复/灰度/回滚方案已审查且用户明确授权生产切换"
}
task_by_id = {}
for original in source["tasks"]:
    t = dict(original)
    u = updates[t["id"]]
    t["original_status"] = t.pop("status")
    t.update({
      "status": u["status"], "evidence_level": u["level"],
      "full_task_accepted": False, "current_evidence": u["done"],
      "pull_requests": u["prs"], "owner_role": u["owner_role"],
      "entry_paths": u["files"], "next_actions": u["next"],
      "exit_gates": u["gates"], "acceptance_groups": u["a"],
      "status_rule": "原depends_on是完整任务退出依赖；可提前做独立准备，但不得据子集实测关闭整个任务"
    })
    task_by_id[t["id"]] = t

historical_issues = [
 {"id":"R177-1","pr":177,"task":"T07","priority":"P2","location":"src/lib/agent/biomni/model-route.ts:338","problem":"安全整数token相加后结果未经校验","repro":"promptTokens=MAX_SAFE_INTEGER, completionTokens=1 => totalTokens=9007199254740992","fix":"派生总量再次normalize/范围校验；记录unknown而不是不安全整数"},
 {"id":"R177-2","pr":177,"task":"T07","priority":"P2","location":"src/lib/agent/biomni/model-route.ts:294","problem":"Custom候选无baseUrl仍被选中，阻挡有效fallback","repro":"unknown-local-model + empty credentials/required => ok:true, source:Custom","fix":"选择前校验endpoint并在ResolvedRoute保留endpoint/来源"},
 {"id":"R181-1","pr":181,"task":"T21","priority":"P2","location":"src/lib/hpc/lifecycle-contract.ts:144","problem":"只去重同序号，旧seq回调可推进状态","repro":"processed含run-42#2，再投正确签名seq1 running => advanced:true","fix":"持久lastSeq/执行身份及终态CAS，旧序号不得回退状态"},
 {"id":"R181-2","pr":181,"task":"T21","priority":"P2","location":"src/lib/hpc/lifecycle-contract.ts:100","problem":"LF连接可变身份字段导致规范正文碰撞","repro":"(runA\\nyhB,jobC)与(runA,yhB\\njobC)相同正文/签名","fix":"JSON数组/长度前缀无歧义编码，或严格拒绝控制字符"},
 {"id":"R185-1","pr":185,"task":"T26","priority":"P2","location":"src/lib/billing/billing-conservation.ts:113","problem":"冻结/退款运算后的余额仍可溢出","repro":"available=MAX_SAFE_INTEGER,frozen=100,refund=100 => ok:true且available非safe integer","fix":"验证结果、总额及cumCharge；必要时统一BigInt或业务上限"},
 {"id":"R185-2","pr":185,"task":"T26","priority":"P2","location":"src/lib/billing/billing-conservation.ts:172","problem":"审计空流水跳过初始钱包校验","repro":"initial.availableFen=NaN,entries=[] => ok:true","fix":"入口先验证initial；克隆bills避免审计修改调用方Map"},
 {"id":"R186-1","pr":186,"task":"T24","priority":"P2","location":"src/lib/workbench/dag-machine.ts:132","problem":"非空虚构产物仍被认作可追溯","repro":"produces=['artifact:does-not-exist']的已实现CPU节点 => audit.ok:true","fix":"可信解析真实artifact并绑定owner/project/run/node；tier必须枚举有效"},
 {"id":"RCI-1","pr":None,"task":"T28","priority":"P2","location":".github/workflows/agent-guards.yml","problem":"177/181/184/185/186新增单测未被各分支CI调用","repro":"各精确SHA的.github和package.json未引用对应新测试","fix":"主控接CI测试矩阵，证明对应测试名出现在该head的成功日志，不只看green badge"}
]
# Review history is retained separately; only freshly reproduced findings stay open.
control_path = ROOT / '15_主控审查与派工.json'
control = read(control_path) if control_path.exists() else {}
issues = control.get('open_findings', historical_issues)
gate_text['G0-fixes'] = '最新远端SHA残余缺陷已修复且原反例进入实际CI；历史已修项不得重复派工'
gate_text['G0-ci'] = '177/181/184/185/186及新增199/200测试在集成head实际CI步骤执行'
gate_text['G0-review-new'] = '188至201本轮重点PR精确SHA复审，未完整审查的旧PR明确标记'
work = [
 ("W00","主控：锁定最新分支、保护WIP、确认集成线",["T00","T01","T02"],[],"主控","各PR快照/旧WIP去向/源码锁/增量迁移"),
 ("W01","模型旧缺陷已修：保留回归并准备真实接线",["T07"],["W00"],"模型实施者/主控复审","model-route.ts及自身测试；不得重复派已修usage/endpoint问题"),
 ("W02","回调签名已修：强制持久序号与真实生命周期接线",["T21"],["W00"],"Qclaw待回执","lifecycle-contract.ts及自身测试"),
 ("W03","修正金额结果与审计初态",["T26"],["W00"],"现有PR185实施者","billing-conservation.ts及自身测试"),
 ("W04","DAG真实artifact证据与tier边界",["T24"],["W00"],"现有PR186实施者","dag-machine.ts及自身测试"),
 ("W05","本轮重点18个HEAD已审：修12开项及集成CI",["T27","T31","T37","T25","T28"],["W00"],"主控审查；WB/QC修复待回执","精确分工见15/18/19；.github由主控唯一修改"),
 ("W06","隔离持久会话、三语言与准确预算/进程树",["T03","T05","T08","T09"],["W01","W02","W03","W04","W05"],"执行器agent","services/biomni-worker及独立sandbox实现"),
 ("W07","真实A1循环与模型/检索/工具桥接",["T05","T06","T07","T10","T12","T13"],["W06"],"Agent/工具agent","A1 adapter、registry及领域/MCP adapters"),
 ("W08","Airway合法输入及科学环境冻结",["T11","T14","T17"],["W00"],"科学/资源agent","输入与环境清单；先只读盘点，不自动大下载"),
 ("W09","真实科研闭环及独立统计核查",["T14","T15","T17","T18"],["W07","W08"],"科学验证agent","Airway实际runner/重算脚本和证据"),
 ("W10","实际Nextflow/HPC preflight→submit→生命周期",["T19","T20","T21","T22"],["W02","W06"],"资源/HPC agent","nextflow/tianhe/poller；live阶段额外预算授权"),
 ("W11","真实Go/Local权威与套餐限额",["T15","T26","T32"],["W03","W05"],"平台/账务agent","原billing/control/org usage；schema主控"),
 ("W12","真实RBAC/审计与后台发布治理",["T27","T30","T31","T33","T34","T35"],["W05"],"平台agent","auth/organizations/ops APIs和UI；schema主控"),
 ("W13","工作台与DAG浏览器视觉验收",["T04","T23","T24"],["W04"],"工作台agent","先基于187实际API做浏览器流；A1/HPC联调退出仍等对应原任务"),
 ("W14","10类资源实际登记、只读挂载与最小调用",["T11","T36","T37"],["W05","W06"],"资源agent","registry/reference resolver/mount adapter；HPC联调退出仍等实际preflight"),
 ("W15","真实报告、授权ZIP和离线重放",["T16","T25"],["W09"],"交付agent","artifact/report/replay；服务端证据"),
 ("W16","全面工具/后台/参考库独立验收",["T28","T38"],["W09","W10","W11","W12","W13","W14","W15"],"独立验证agent","A01–A17 ledger；不自行修改验收阈值"),
 ("W17","最终合并、迁移、灰度与回滚",["T29"],["W16"],"主控/发布","只有获生产授权后进入部署"),
]
packets = [{"id":i,"title":title,"tasks":ts,"depends_on_packages":deps,"owner_role":owner,"scope":scope,"claim_registry":"14_执行锁.json","start_rule":"先刷新现有PR/工作树与主控领取记录；原PR修正由原实施者负责，未授权不得覆写其分支"} for i,title,ts,deps,owner,scope in work]
plan = {"schema_version":2,"snapshot_at":snapshot["captured_at"],"scope":"P0-P11 / T00-T38 / A01-A17 unchanged","supersedes_status_only":["../02_任务清单.json","../05_能力追踪清单.json"],"execution_baseline":{"branch":"main","sha":snapshot["main_sha"],"not_merged":False,"note":"Integrated controller snapshot; unaccepted candidate PRs do not belong to this baseline"},"historical_implementation_baseline":snapshot["implementation_baseline"],"levels":levels,"rules":{"no_completion_percentage":True,"all_original_acceptance_preserved":True,"contracts_are_not_execution_proof":True,"blocked_is_not_complete":True,"no_business_pr_auto_merge":False,"controller_exact_head_review_required":True,"no_production_authorization_implied":True},"gates":[{"id":k,"criterion":v,"met":False} for k,v in gate_text.items()],"tasks":[task_by_id[i] for i in sorted(task_by_id)],"open_review_findings":issues,"work_packages":packets}
write("09_任务状态与执行清单.json",plan)

existing = {
 "A01":("partial",["187真实固定工具审批/冻结/结算；168幂等、lease和恢复回归"],["统一Local/Go实测；并发/旧版本/欠费/原confirm旁路与回调重放不得重复Submit/冻结"]),
 "A02":("not_demonstrated",["固定上游函数真实执行；A1仍fail-closed"],["真实A1固定输入>3轮，实际失败修正与交付；观测、来源和预算停止证据"]),
 "A03":("partial",["166设计矩阵/独立重复/阈值单测；187服务端ack与强制显著拒绝"],["患者级重复、缺样本、列错位与配对实际数据正反例，完整机器计划映射"]),
 "A04":("not_demonstrated",["172/187结构冻结与短fixture拒绝"],["合法64102×8输入hash、R/包/annotation锁及独立DESeq2重算；不能强制823行"]),
 "A05":("not_demonstrated",["单一固定Python子进程；174观测合同"],["持久Python跨块、真实R/Bash文件共享、图/日志、超时进程树和重启恢复"]),
 "A06":("partial",["224 schema静态分母、165矩阵、173检索；1个本轮真实上游工具"],["逐工具实际入口/依赖/许可/同输入差异与成功失败证据；无假validated"]),
 "A07":("not_demonstrated",["preflight/compose/hash与生命周期合同；未live"],["预算授权真实Nextflow成功/失败/cancel/resume/resubmit、bundle/task/trace/log/artifact/usage"]),
 "A08":("partial",["ordered run events与SSE parser/route测试"],["真实worker和浏览器断线重连/乱序重复/重启/跨run/背压；不重复工具与费用"]),
 "A09":("partial",["187真实artifact单文件下载/字节hash/鉴权；无ZIP"],["授权ZIP、预览、解析性、非空、报告数值重算、图→表→脚本→plan追溯"]),
 "A10":("partial",["owner/project/run绑定与文件路径检查；A1未启动"],["OS级跨用户/项目、凭据不可达、出口策略、读写挂载、逃逸后代进程拒绝/终止"]),
 "A11":("partial",["原Local Job/TaskBill真实账本；取消/未知结算outbox回归"],["真实Go权威/跨服务故障/部分计费/超时/重放/限额，唯一账本守恒"]),
 "A12":("partial",["187五CI全绿；增量迁移与旧guards已跑"],["最新main集成/旧WIP回归、备份恢复；登记public catalog跳过项并补足，不删除旧guard"]),
 "A13":("not_demonstrated",["第50轮token与183静态视觉合同；Research入口"],["固定视口/字体/数据真实状态逐页截图与computed style，含后台/窄屏/焦点/错误态"]),
 "A14":("partial",["基础org/admin模型；188/189合同本轮只读审查，仍不等于真实路由验收"],["真实角色完整read/write矩阵、跨组织对象ID、共享/导出/撤权及服务端审计"]),
 "A15":("partial",["org timezone窗口/原子reserve与close测试"],["真实调度前限额、跨日/DST/并发/null余额/coupon/取消重试守恒，无硬编码75"]),
 "A16":("partial",["28入口目录+基础ops查询/配置页面；不是28入口全部完成"],["逐入口真实API/职责/权限/页面状态，发布回滚实际影响run；实际模型工具指标与截图"]),
 "A17":("partial",["190/196挂载合同本轮已审；无真实只读挂载和10类资源本轮可用证据"],["每类登记未知；上线项manifest/hash/兼容/只读实际挂载与最小工具调用；GPU真实验证"])
}
criteria = []
for match in re.finditer(r"^- (A\d{2}) (.+)$",(OLD / "01_全面改造计划.md").read_text(encoding="utf-8-sig"),re.M):
    i,text=match.groups(); status,evidence,required=existing[i]
    criteria.append({"id":i,"frozen_criterion":text,"status":status,"fully_accepted":False,"evidence":evidence,"required_next_evidence":required,"linked_tasks":[t['id'] for t in task_by_id.values() if i in t['acceptance_groups']],"record_fields":["head_sha","environment","input_manifest_hash","commands","exit_codes","actual_outputs_and_sha256","negative_cases","cost_and_authority","independent_reviewer","decision","limitations"]})
write("10_验收与证据.json",{"schema_version":2,"snapshot_at":snapshot['captured_at'],"rule":"子测试通过不等于整个A组通过；blocked不等于完成；差异需用户明确接受","acceptance_groups":criteria,"ci_evidence":{"pr":187,"head_sha":snapshot['implementation_baseline']['sha'],"checks":["agent-guards","catalog-drift","public-brand","settle-and-figures","sku-matrix"],"agent_guard_runtime_batch_passed":51,"agent_guard_verified_batch_passed":135,"real_chain_cases":4,"scope":"51与135为两个不同CI步骤；不把本地重叠批次相加；Go-only用例只mock身份endpoint"}})

admin_ids = ['dashboard','dashboard/legacy','insights','llm-metrics','query-analytics','tool-calls','compactions','queue','reports','users','invitations','enterprise-orgs','organization-plans','shared-drives','skills','capabilities','changelogs','notifications','apps','integrations','credits','coupons','billing-usage','prompt-debug','model-routing','evaluations','enterprise-signal','bms-signal']
existing_routes = {'dashboard':['/api/ops/biomni/overview'],'users':['/api/ops/customers','/api/ops/customers/[id]'],'enterprise-orgs':['/api/ops/biomni/organizations'],'organization-plans':['/api/ops/biomni/organizations'],'credits':['/api/ops/ledgers','/api/ops/customers/[id]/wallet'],'skills':['/api/ops/biomni/catalog'],'capabilities':['/api/ops/biomni/catalog'],'model-routing':['/api/ops/biomni/config']}
admin=[]
for i in admin_ids:
    admin.append({"id":i,"fully_accepted":False,"status":"partial_existing_route" if i in existing_routes else "not_end_to_end_validated","existing_route_hints":existing_routes.get(i,[]),"route_hints_are_not_acceptance_proof":True,"required_record":["page_intent","source_evidence_and_unknowns","effective_role_and_scope","actual_api_and_query_window","writes_and_version_rollback","loading_empty_error_forbidden_states","browser_screenshot","e2e_positive_and_negative"],"unknown_semantics":i in ['dashboard/legacy','enterprise-signal','bms-signal']})
unavailable_admin = {'llm-metrics','compactions','invitations','shared-drives','notifications','apps','coupons','prompt-debug','evaluations','enterprise-signal','bms-signal'}
for entry in admin:
    entry.update({
        'candidate_page': '/admin/' + entry['id'],
        'candidate_api': '/api/ops/biomni/console?section=' + entry['id'],
        'candidate_availability': 'unavailable' if entry['id'] in unavailable_admin else 'available_or_partial',
        'candidate_code_sha': '3972176',
        'candidate_pr': 215,
        'candidate_evidence': '../evidence/admin-console-20261023/',
        'candidate_scope': 'isolated synthetic DB and browser; not deployed or full business acceptance',
    })
resources=read(OLD / '07_参考库资源规划.json')['resources']
for r in resources:
    r['snapshot_assessment']='原始文件版本/hash/数据实体/许可和实际GPU能力未在本轮验证；部分路径不是可用证明'
    r['allowed_next_action']='只读盘点本产品隔离环境、补元数据；获取大型库/权重前明确授权与容量预算'
    r['fully_accepted']=False
caps=read(OLD / '05_能力追踪清单.json')['capabilities']
for c in caps:
    linked=c['task']; c['original_status']=c.pop('status'); c['status']=task_by_id[linked]['status']; c['evidence_level']=task_by_id[linked]['evidence_level']; c['full_capability_accepted']=False
    c['original_gap']=c.pop('gap'); c['current_evidence']=task_by_id[linked]['current_evidence']; c['remaining_gap']=task_by_id[linked]['next_actions']
write('13_能力后台参考库范围.json',{'schema_version':2,'snapshot_at':snapshot['captured_at'],'capabilities':caps,'admin_entries':admin,'resources':resources,'source_corrections':{'capabilities':84,'capability_schema_keys':15,'disciplines':11,'global_flags':27,'endpoint_probe_records':80,'admin_route_entries':28,'note':'旧06补充称16个字段，与脱敏原始summary的15个schema_keys不符，最新执行以15字段精确集合为准；GET405和页面200不能证明mutation或页面内容'}})
lock_path=ROOT/'14_执行锁.json'
old_claims={c['package_id']:c for c in read(lock_path).get('claims',[])} if lock_path.exists() else {}
defaults=[{'package_id':w['id'],'state':'unclaimed','owner':None,'branch':None,'base_sha':None,'owned_files':[],'started_at':None,'reviewer':None,'handoff_evidence':None} for w in packets]
write('14_执行锁.json',{'schema_version':2,'coordinator_only':True,'snapshot_at':snapshot['captured_at'],'rule':'旧W包unclaimed不表示相关PR无人修改。当前WorkBuddy与已撤销Qclaw具名任务及文件锁唯一登记在15，当前配置以15的active_configuration为准；未确认回执不记running。每实例一个写入任务/独占工作树，禁止覆盖原PR。当前具名文件锁以15及active_configuration为准；Qclaw已取消。CI文件按主控显式转交WB6S，package/lock、schema/迁移与台账归主控。旧领取记录保留，不替代当前15精确文件所有权。','named_assignment_registry':'15_主控审查与派工.json','external_pr_owner_confirmation':'pending; GitHub author account cannot identify executor instance; acknowledgments required','claims':[old_claims.get(c['package_id'],c) for c in defaults]})
cards=[]
for t in plan['tasks']:
    prs=', '.join(f"[#{n}](https://github.com/lcviovoiv-bot/BioGenius/pull/{n})" for n in t['pull_requests']) or '尚无对应实施PR'
    cards.extend([f"### {t['id']} {t['title']}\n",f"阶段 {t['phase']}；证据 {t['evidence_level']}；状态 `{t['status']}`；完整验收尚未关闭。\n",f"原依赖：{', '.join(t['depends_on']) or '无'}。负责人角色：{t['owner_role']}。关联验收：{', '.join(t['acceptance_groups'])}。\n",f"已有：{t['current_evidence']} PR：{prs}。\n",'剩余交付：\n'])
    cards.extend(f"- {x}" for x in t['next_actions'])
    cards.extend(['',f"原验收（不删减）：{'；'.join(t['acceptance'])}。\n",f"入口/文件范围：{'；'.join(t['entry_paths'])}。\n"])
md=ROOT/'08_最新执行总计划.md'
if md.exists():
    text=md.read_text(encoding='utf-8')
    start='<!-- TASK_CARDS_START -->'; end='<!-- TASK_CARDS_END -->'
    if text.count(start)!=1 or text.count(end)!=1: raise ValueError('task-card markers missing or ambiguous')
    before,rest=text.split(start,1); _,after=rest.split(end,1)
    md.write_text(before+start+'\n\n'+'\n'.join(cards)+'\n'+end+after,encoding='utf-8')
print(json.dumps({'tasks':len(task_by_id),'acceptance_groups':len(criteria),'capability_domains':len(caps),'admin_entries':len(admin),'resource_families':len(resources),'work_packages':len(packets),'open_findings':len(issues)}))
