from pathlib import Path
import json,hashlib,re
src=Path(r'E:\ResDomain\outputs\new-report-intake-20261103')
manifest=json.loads((src/'source-manifest.json').read_text(encoding='utf-8'))
tasks=[
 {'id':'DELTA45-RNASEQ','owner':'HPC/Nextflow implementation owner','related':['W3.3','R-40060962c617c7f8','R-53459d4c44764fb8'],'acceptance':['在 BioAgent 自有入口对冻结版本/输入运行复杂 rnaseq，保留提交、终态、exit、任务/process/容器digest、资源和逐文件清单回执；外部80 tasks/38 process/59容器/16C32G12h仅是来源样本，不是所有版本强制常数。','逐文件核对size与可用hash，关联DAG节点→模块/子工作流→实际镜像/任务，不能用静态目录替代真实执行。','重型验证仅在已授权天河；不因外部样本成功标记本系统已验收。']},
 {'id':'DELTA46-REPORTS','owner':'HPC reports/API owner','related':['R-d7b5a86471f30da8','R-53459d4c44764fb8'],'acceptance':['来源证据分别保留7 run × info/reports/logs/tasks的状态码和返回体；本系统另以真实合法资源成功、未认证、跨租户、无效ID和错误method复验。','空body/空数组、404、未授权、未采集与有报告必须区分；报告可用性读取实际reports，不从completed/failed状态推断。','从实际dag.dot提取并校验DAG；独立JSON DAG端点缺失不等于无DAG。runner代际假设保持未证实。']},
 {'id':'DELTA46-CORRECTIONS','owner':'coordination','related':['W3.3'],'acceptance':['保留旧矩阵及本轮原文，显式记录三处更正：reports/logs空≠404；fetchngs三容器≠平台上限；新run已执行、日限是排期约束。','更正fetchngs文件树规模不能代表rnaseq；来源472文件存在不等于字节完整。所有依赖旧结论的任务必须重新裁定，不能继承旧完成标签。']},
 {'id':'DELTA47-DOWNLOAD','owner':'file-transfer owner to be reassigned','related':['R-53459d4c44764fb8'],'acceptance':['外部批量zip页面Cookie与单文件JSON预签名URL两步链路作为参考；BioAgent实现必须独立验证用户/租户/资源权限、URL过期及不得泄露凭据。','以result_id而非显示folder识别结果，覆盖双folder前缀、嵌套目录、同名文件、遍历与命名碰撞。','以472项来源清单为规模参考；逐文件size/hash核验、截断报错且不得标记完整。明确来源2.50GB清单/1.98GB落盘与BAM缺515MB。','报告五件套路径与下载结果对应；失败/中断可追踪到具体文件，不以HTTP200或文件存在认定成功。']},
 {'id':'DELTA47-TRANSFER-BOUNDARIES','owner':'file-transfer owner to be reassigned','related':['R-53459d4c44764fb8'],'acceptance':['独立验证Range/206/Content-Range与偏移、服务端忽略Range、ETag变化、断点拼接和最终长度/hash；来源BAM尾段仍未补，不能记为通过。','验证批量体积限制、并发/限流重试与超过200MB的真实multipart完成及中断清理；未执行则明确未验证。','大体积验证安排已授权天河，不新增付费计算或对外平台付费实验。']},
 {'id':'DELTA48-RESUBMIT','owner':'HPC lifecycle owner','related':['T21','R-53459d4c44764fb8'],'acceptance':['resubmit创建新run并保留原始配置快照、来源parent、幂等与权限证据；不能将外部Nextflow name/session复用强制套作本系统约定。','resubmitted_from与resume_count分开；重提交不假定缓存/已完成产物继承。真正-resume需可验证缓存命中及对应任务结果。','验证失效profile/输入变化/重复提交/原run状态的拒绝或明确转换；现有外部空提交failed样本不能替代绑定pipeline后的失败/恢复测试。']},
 {'id':'DELTA48-DIAGNOSTICS','owner':'HPC lifecycle and observability owners','related':['T21','R-53459d4c44764fb8'],'acceptance':['区分未绑定pipeline的空提交与已绑定pipeline后失败；200但缺诊断字段显示不可得，不能编造失败原因。','本系统失败应关联run、任务、exit、可用日志、配置快照及会话消息时间线；未能还原因果保持未知。','为真正计算失败、输入无效、提交失败、权限拒绝和诊断不可用分别保留实际证据。']},
 {'id':'DELTA-OPEN-COVERAGE','owner':'coordination and relevant feature owners','related':['W3.3','T21'],'acceptance':['开放项分别保留：GPU真实run、cancelled中途取消且停止/无新写入、resume_count>0与真实缓存、额度满队列策略、runner代际、模块静态目录与真实运行对照。','保留索引中会话settings合法schema、billing、admin/分享、外部vendor/MCP、上传/下载限额等未验证项；与既有计划逐项交叉裁定，不能因调研覆盖表打勾而验收实现。','需要外部付费/权限/未授权云资源的实验记录前置条件；不自动购买、提额或访问未授权服务。']}
]
for t in tasks:t.update(implementation_status='not_adjudicated',production_acceptance=False)
assign={
 '深挖增量索引_20261103.md':['DELTA46-CORRECTIONS','DELTA-OPEN-COVERAGE'],
 '深挖报告_rnaseq全链路执行_20261103.md':['DELTA45-RNASEQ'],
 '深挖报告_报告链数据面订正_20261103.md':['DELTA46-REPORTS','DELTA46-CORRECTIONS'],
 '深挖报告_全量结果下载链路_20261103.md':['DELTA47-DOWNLOAD','DELTA47-TRANSFER-BOUNDARIES'],
 '深挖报告_失败run与resubmit语义_20261103.md':['DELTA48-RESUBMIT','DELTA48-DIAGNOSTICS']}
segments=[]
for r in manifest:
 name=Path(r['path']).name;b=(src/name).read_bytes();assert hashlib.sha256(b).hexdigest()==r['sha256']
 text=b.decode('utf-8-sig');parts=re.split(r'(\r?\n\s*\r?\n)',text);offset=0
 for part in parts:
  if part.strip():segments.append({'source':r['path'],'sourceBlob':r['blobSha'],'startCharacter':offset,'endCharacter':offset+len(part),'text':part,'sha256':hashlib.sha256(part.encode()).hexdigest(),'taskIds':assign[name],'adjudication':'not_adjudicated'})
  offset+=len(part)
 assert offset==len(text)
out={'schema':1,'sourceCommit':'7662a7ea8125c3dd260118fb13414a4767679274','deltaDocuments':len(manifest),'deltaSegments':len(segments),'deltaTasks':len(tasks),'baselineCountsRecomputed':False,'sourceEvidenceIsImplementationAcceptance':False,'sources':manifest,'corrections':{'preserveOriginals':True,'supersedesClaims':['empty reports/logs means missing endpoint','three fetchngs containers bounds platform','new HPC runs not executed','fetchngs file tree represents rnaseq scale'],'runnerGenerationExplanation':'unverified'},'tasks':tasks,'segments':segments}
(src/'task-intake.json').write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf-8');print(json.dumps({'documents':len(manifest),'segments':len(segments),'tasks':len(tasks)}))
