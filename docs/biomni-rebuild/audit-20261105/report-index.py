import json,pathlib,re
p=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105'); inv=json.loads((p/'fixed-source-inventory.json').read_text(encoding='utf8'))
rounds={57:'141镜像替换是索引快照；授权归属不能从镜像名推断',58:'API/DAG/profile快照；404不证明端点不存在，私有化范围被60订正',59:'DAG→module→镜像静态映射；仅rnaseq私有化被60订正',60:'samtools跨流程共享，feedback schema；fast具体路由仍推测',61:'索引未命中不证明Hartwig无私有化；地区路由因果未知',62:'归档与egress/模型变体；开关层级后续65澄清',63:'egress400与模型禁用清单；部署级说法后续订正',64:'前端fallback与GPU双通道；服务端路由仍待验证',65:'部署flags与用户feature_flags分离；账户快照不可外推',66:'能力卡skillId及prompt入口；审批门禁需真实运行',67:'10条DAG及Hartwig链；静态catalog不证明依赖可用',68:'25张能力卡；prompt要求不证明产物和数据可用',69:'422错误提取确认schema；假session盲探路由不可靠',70:'强启schema；端点名不证明实际绕过门禁',71:'CDP纠正执行入口与消息结构；不证明每条路径已跑',72:'140消息历史与823DE结果；未独立重跑',73:'真实session创建和1088包；问候不证明科研，敏感token不复制',74:'ToolUniverse源码与私有pyc探查；符号表不等于完整私有源码',75:'OpenTargets成功调用；marshal符号不足还原实现',76:'ADMET单例与HPC客户端；网关失败后被78修正',77:'PCR/ORF实测；Gibson占位、GoldenGate部分placeholder、引物可静默None',78:'项目文件/MCP relay/HPC search；权限推断被79修正',79:'GPU仅pending后取消；TP53基因组记录非声明转录本',81:'ToolUniverse0.2源码与215定义；运行错误处理需验证',82:'主类与FDA层级；特殊工具宿主处理待实证',83:'MCP生成器旧版不兼容；不外推新版SMCP',84:'PEP420和分发版本；非Stanford同一发行包',85:'私有包目录与Addgene代理；未测Adaptyv不外推',86:'Monarch样例；100%还原结论过强',87:'HPC层次与PyPI时点版本；pin动机未知',88:'0.2与1.5.7包对照；MCP推断须结合93',89:'三工具族注册差异；不等于Phylo启用',91:'23agentic定义；不能证明平台启用或科研效能',92:'FastAPI及prompts；MCP废弃结论被93纠正',93:'SMCP仍核心；静态安全设计不等于配置安全',94:'SMCP方法/schema；transport集成仍须实测',95:'remote/Boltz参数；参数相同不证明模型结果等价'}
rows=[]
for a in inv['assets']:
 name=a['path'];base=name.split('/')[-1]
 isreport=('/01_报告/' in name or '/reverse-20261028/' in name) and name.endswith('.md')
 if not isreport:continue
 note='';status='pending_semantic_record'
 if '/reverse-20261028/' in name:
  m=re.search(r'第(\d+)轮',base)
  note=rounds.get(int(m.group(1)),'') if m else ('汇总产品/UI/技能/价格快照，规模与功能限定观察账号时间。' if '产品还原' in base else '白皮书/终版自汇总并非独立验收；pyc与提交pending不能支持100%实现级还原。')
  status='full_text_read_by_librarian'
 if '20261104' in base:
  note='同日订正链：Deck从无产物升级为3页viewer/PPTX/packed下载并上传预览；编辑/评论/PDF未验。SSE从connected升级两次完整快照；404/SPA shell不证明后台不存在或可读。具体证据按该篇时点保留。';status='full_text_read_by_main'
 if '20261105' in base:note='两个literature技能改[@N]草稿→格式器编号→PDF；旧version API未返回旧正文，diff依赖已存快照。未见格式器私有源码。';status='full_text_read_by_main'
 if '/rea-20261102/' in name and '20261104' not in base and '20261105' not in base:
  note='全文由source角色读取；具体逐主题记录见incremental-review.md。静态模块/文档不是执行证据，HPC空报告/仅3容器/新run不可行已被11/3订正。';status='full_text_read_by_source'
 if '/rea-20261103/' in name and any(x in base for x in ['全链路执行','报告链数据','全量结果下载','失败run','增量索引']):
  note='目标Phylo平台run/API观察，非BioGenius实现验收；reports空体不等于接口缺失，rnaseq80task59容器；下载鉴权与续传，resubmit不是resume。';status='full_text_read_by_source'
 rows.append(dict(**a,readingStatus=status,judgment=note))
(p/'report-reading-index.json').write_text(json.dumps({'revision':inv['revision'],'note':'阅读状态与源码/执行验收是独立维度；pending不可计已完成。','reports':rows},ensure_ascii=False,indent=2),encoding='utf8')
print('reports',len(rows),'pending',sum(x['readingStatus'].startswith('pending') for x in rows))
