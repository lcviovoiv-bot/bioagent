import subprocess,json,pathlib
r=pathlib.Path('D:/Bioserver/biogenius'); o=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105'); rev='614f223784f3dc48daa777192fe4237ca8aca1b7'
def g(*a):return subprocess.check_output(['git','-C',str(r),*a]).decode('utf8')
tasks=json.loads(g('show',rev+':docs/biomni-rebuild/production-plan-20261030/task-contracts.json'))['tasks']
paths=set(g('-c','core.quotepath=false','ls-tree','-r','--name-only',rev).splitlines())
base='https://github.com/lcviovoiv-bot/BioGenius/blob/'+rev+'/'
lines=['# Biomni 还原执行合同：固定源码与原始验收','',f'审查基线：`{rev}`。生成日期：2026-11-05（Asia/Shanghai）。','', '本文件逐项保留原41项任务合同，不将历史planned、mapping或full标记直接升级为本轮验收。下列步骤是执行方法，当前实现裁决须与独立审读记录配合。未存在的旧入口明确标记，实施时不得照旧路径盲目新增平行实现。','', '## 通用执行规则','', '1. 建立固定SHA的独立checkout，记录工作树状态、环境和来源许可。禁止覆盖存在冲突的工作树。','2. 每项先读列出的入口与对应上游实现，追踪调用者和持久化数据；对照现有运行证据确认还需要修改还是只需补验收。','3. 每项在新分支做最小改动，保留负面结果；不得以简化算法输出替代原工具同名结果。','4. 用已安装运行时在私有临时数据库/目录验证；缺包列入依赖申请，不自动安装。','5. 记录输入/源码/环境/输出hash、命令、退出码、原始日志、证据范围；组件单测不能升级为真实端到端验收。','6. 经独立审查后才整合。同一候选提交完成CI、迁移恢复与灰度回滚才申请生产切换。','', '## 逐任务步骤与源码入口','']
for t in tasks:
 lines += ['### '+t['id']+' '+t['title'],'','依赖：'+(', '.join(t.get('depends_on',[])) or '无')+'。责任：'+t.get('owner_role','待分配')+'。','', '源码/入口：','']
 for p in t.get('entry_paths',[])+t.get('affected_areas',[]):
  if p in paths: lines.append('- ['+p+']('+base+p+')（固定提交存在）')
  elif any(x.startswith(p.rstrip('/')+'/') for x in paths):lines.append('- `'+p+'`（固定提交存在此目录）')
  else:lines.append('- `'+p+'`（历史合同入口，当前精确路径需重定位；不可作为已存在源码）')
 lines+=['','实施顺序：','', '1. 在固定提交追踪上述入口的实际调用链，标记已存在实现与未接线实现。','2. 按下面每条验收逐条构造成功、拒绝与故障用例，先保存当前结果。']
 for n,a in enumerate(t.get('acceptance',[]),3):lines.append(str(n)+'. 实现或核验：'+a+'；保存对应源码diff与独立证据。')
 lines+=['', '退出条件：上述验收逐条有证据；证据必须绑定实际候选SHA。验收组：'+', '.join(t.get('acceptance_groups',[]))+'。','']
(o/'41-task-execution-contracts.md').write_text('\n'.join(lines),encoding='utf8')
(o/'research.md').write_text('# 本轮审查台账\n\n基线 '+rev+'；用户授权全量资料与源码审查和执行计划，未授权本轮付费实验、安装或生产改动。\n\n接受条件：逐报告语义阅读记录；来源hash与固定SHA；源码调用链；真实运行证据按验证范围与时间记录；每模块实施步骤与验收；未知项不得计为完成。\n\n本轮不运行科学试验。已有正负结果均保留。来源目录清单和任务合同已提取，全文审读进行中。\n',encoding='utf8')
print('written',len(tasks),'contracts')
