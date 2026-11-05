# Biomni 还原实施计划（源码级，2026-11-05）

固定基线：BioGenius `614f223784f3dc48daa777192fe4237ca8aca1b7`。目标站点档案截至2026-11-05 07:46（北京时间）。这是本轮静态审查和历史运行证据核对，不是本轮重新执行验收。配套41项原合同见 `41-task-execution-contracts.md`，资产hash见 `fixed-source-inventory.json`。

## 目标与判断

公开A1及工具实现可按锁定源码复现。托管版UI、API、事件和工作流可依据观察合同重新实现；不存在仅凭前端抓包证明私有后端完全相同的方法。GPU、权重、参考库、外部API是逐项可补的依赖，不能因当前缺资源断言永久不可实现。真正不可保证的是未公开内部实现、不可获得的授权数据、未暴露的服务策略，以及模型更新后逐token相同的行为。

矩阵264行的full16/partial72/fail-closed50/missing126是仓库历史自评，分母混合工具和11/3平台功能，不能算成完整还原百分比。full仍须参数、输出、错误语义和独立结果对照。2,204模块引用是目录展示集合，不是2,204个经验证可执行模块。第三方Phylo成功作业和BioGenius成功作业分别记账。

## 第一批：基线与证据治理（先完成）

### P01 固定三类版本
1. 在独立checkout固定本仓SHA，保存git status、工作树清单；保留原冲突工作树。
2. 读取 `services/biomni-worker/SOURCE.lock.json`、`data/biomni-runtime/official-source.json`，核对 `upstream/biomni` 每文件规范化hash。
3. 将10/20、10/28、11/2–11/5托管站点观察分别版本化，不能混作同一天的参数/数量。
4. 核对 `scripts/sync-official-biomni-source.py` 的同步与来源合同；本轮不自动拉取替换依赖。
5. 产物：source-lock、environment-lock、source-provenance、report-reading-index；每份报告记录原文hash、页/行、结论、订正与所引用附件是否实际存在。
验收：所有需要移植的工具能指回确切上游函数；证据缺失明确列出，不以索引代替正文阅读。

### P02 重建能力状态
源码：`data/biomni-tools/{inventory.json,tool-matrix.json}`、`docs/biomni-parity/matrix.csv`、`src/lib/agent/biomni/{registry.ts,tool-readiness.ts}`、`src/lib/pipelines/upstream-map.ts`。
1. 按schema正式工具ID重新统计，内部helper、SKU、模块引用、工具函数分别设分母。
2. 对每个工具记录描述signature、真实implementation signature、参数默认、返回结构、异常、依赖和许可。
3. 定位实际调用链：API/agent→registry→runner/RPC→实际程序；未接线实现独立标记。
4. 修正映射到简化runner却标shipped/full的条目，例如基因组liftover、精细定位、DDR等需逐项核真。
5. 状态统一为registered/discoverable/runnable/validated，并附提交及运行证据。
验收：任何“可运行”声明都有真实执行入口；任何“等价”声明都有独立对照。

## 第二批：可信的A1纵向闭环

### P03 Agent推理、检索与配置
上游：`upstream/biomni/biomni/agent/{a1.py,react.py}`、`model/retriever.py`、`config.py`、`llm.py`。
本仓：`src/lib/agent/{engine.ts,orchestrator.ts,loop-budget.ts}`、`src/lib/agent/biomni/{resource-retriever.ts,model-route.ts}`、`services/biomni-worker/a1_executor.py`。
1. 逐函数核对A1 generate→execute→observation→solution状态转换及解析失败重试。
2. 保留公开A1为基线；ReAct作为独立可选引擎，不推断托管版内核。
3. 将检索选中的工具、数据、软件、know-how实际注入prompt，并保存可脱敏的选择快照。
4. 锁定模型ID、provider、配置优先级、温度、输出上限、上下文策略、fallback权限；配置改变生成新revision。
5. 上下文压缩保留输入约束、工具来源、未完成任务、artifact引用；断线续接不可重复执行工具。
验收：固定轨迹覆盖正常、解析失败、超预算、检索空集及上下文压缩后继续执行。伪模型只验协议，另列真实模型验收。

### P04 持久Python/R/Bash执行
源码：`services/biomni-worker/{a1_sandbox_session.py,a1_sandbox_payload.py,a1_control_runner.py,a1_executor.py}`及`a1_docker_*`、`a1_guardian_*`。
1. 从现有可验证后端选择一个正式支持实现，列出Docker与cgroup/bwrap各自真实门禁，避免同时维护无证据的默认路径。
2. Python同run持久namespace；R/Bash明确进程、工作目录、文件和环境继承语义。
3. 将资源限制在payload开始前生效；实际读回CPU/memory/pids、网络和只读输入约束。
4. 超时、取消、控制器死亡、子孙setsid逃逸测试均验证整树清理；无清理证明保留unknown。
5. 容器模式增加真实daemon、受限socket、host守护死亡、late bytes、remove ACK及重启reconcile验证；wire-v2的6例fake daemon测试只作为协议测试。
6. 仅允许已批准输入/环境挂载；模型密钥和broker capability不得进入生成代码环境。
验收：持久状态、三语言、限额压力、文件/网络探针、全树终止、重启恢复均在目标Linux运行环境得到原始记录。

### P05 模型授权与账务闭环
源码：`services/biomni-worker/{model_ledger.py,ledgered_model_broker.py,ledgered_broker_http.py,a1_model_registration.py,a1_guardian_model_session.py}`；`src/lib/agent/a1/{gate-mode.ts,tenant-runtime.ts}`、`src/lib/agent/model-http.ts`、`src/lib/control/wallet-authority.ts`、`control/`、`src/lib/agent/runtime/billing.ts`。
1. 追踪应用→可信注册→broker→模型HTTP→持久usage→关闭→Go钱包结算每个实际调用点。
2. 将owner/org/project/run/revision/inputHash/模型配置/额度/失效时间绑定为一个不可变授权。
3. 注册、派发前撤权、重复请求、模型发送中崩溃、缺usage、取消并发分别建立故障用例。
4. 不确定发送保留unknown，不凭HTTP失败退款；同requestId同body返回已存结果，异body冲突。
5. 关闭后拒绝新消费；回执和钱包结算各自幂等；产物丢失不能导致重复模型调用。
6. 迁移仍断言Prisma写钱包的测试至Go账本；补wallet历史投影与权威数据一致性核对。
验收：真实应用HTTP+私有Go账本+实际broker全链，冻结/消费/返还守恒且重启后无二次消费。R-008 synthetic-provider 41例不能独立完成此验收。

### P06 对话、审批与逐步事件
源码：`src/lib/agent/{chat-autostart.ts,plan-utterance.ts,plan-intent.ts,run-event-format.ts,run-event-projection.ts}`；`src/components/workbench/ChatPane.tsx`、运行events route及worker。
1. 按11/4已选产品行为核对起草自动提交，确保已存在路径复用；余额/科学告警/输入变化按实际结果回复。
2. worker逐execute产生tool_call、code、observation、artifact和终态；附run/step/seq与数据脱敏。
3. SSE持久化后发送，Last-Event-ID续传；回放和实时按同一事件ID去重。
4. 同run多次查看、线程切换、跨用户读取、客户端中断均不得重复调用工具。
5. 模型只从受控历史获得必要观察；UI投影事件不能未经处理重新进入模型历史。
验收：真实两步以上A1任务在对话中逐步显示代码/输出，断线恢复序列完整，重启后正确回放。

## 第三批：工具与数据的完整性

### P07 逐工具迁移
源码：上游`biomni/tool`及`tool_description`、本仓`registry.ts`、`pipelines/tianhe/biomni_invoke.py`、`src/lib/pipelines/real/runners/`。
1. 先迁移已有运行时支持的公开原函数，保持参数/默认/返回语义；确需重写的实现单独命名并证明等价。
2. 第一组：PCR、酶切、引物、比对、协议模板；补边界如反向互补、多位点、模糊碱基、环状序列与异常输入。
3. 第二组：公开数据库/文献API；补通用参数、分页、限流、重试、超时、结构化返回与来源时间。
4. 第三组：统计/系统生物学/图像/组学：按真实算法及依赖逐个验收，禁用以kmeans替代FCS门控等同名近似。
5. 第四组：具名CLI、GPU模型和授权服务；逐项检查已安装工具/权重、版本、资源、许可和输出，再开放。
6. 为每一个工具生成独立工单：上游函数→本仓落点→参数差异→资源→动作→测试→证据。264行历史矩阵全量继承，但重做状态裁决。
验收：不能用同一组单测证明所有领域；每项具名程序有实际调用与版本回执。

### P08 统一数据、参考库与环境
源码：`src/lib/data-service/{core.ts,io.ts}`、`src/lib/agent/biomni/{data-lake.ts,data-lake-manifest.ts}`、`src/lib/references/{registry.ts,reference-governance.ts,mount-preflight.ts}`、`src/lib/genomes/reference.ts`。
1. 统一`TIANHE_REF_ROOT`与`BIOMNI_REFERENCE_REGISTRY_ROOT`的权威布局；明确迁移映射及兼容期限。
2. 数据湖逐文件记录来源、版本、许可、长度、sha256、获得时间和允许用途。
3. 注册资源必须验证实际bytes和依赖索引；目录存在不算数据可用。
4. 只读绑定且拒绝symlink逃逸；数据湖列表同样走统一数据服务约束。
5. 按任务建立独立Python/R/CLI环境锁，避免为1088包清单堆一个环境；体系兼容性按实际运行验证。
6. 缺失数据/权重生成具体依赖申请（来源/大小/许可/目标环境），遵守不自动下载安装。
验收：被agent选中的每个资源可读取且hash正确；商业过滤与资源授权按逐项许可决定，不能只照搬commercial_mode。

### P09 Skills、文献引用与工具生成
源码：`src/lib/biomni/skills-index.ts`、`src/lib/agent/knowhow.ts`、上游`know_how/loader.py`与`agent/function_generator.py`；11/5参考正文在`docs/biomni-rebuild/rea-20261102/07_源码/20261105/`。
1. 技能正文、entrypoint、版本和许可分别锁定；只迁移有使用依据的内容。
2. skill metadata可见不等于已被agent执行，补选择→加载→prompt→实际调用证据。
3. 新建本产品引用格式器（拟新增`src/lib/literature/citations.ts`），读取run内references.jsonl，按首次出现将`[@N]`映射为`[N]`。
4. 拒绝不存在、跨run和无来源的引用；重复引用稳定；编辑后重建编号；正文和References与PDF共用同一输入。
5. 保留draft、编号版、参考记录与生成日志；不能假定`phylo-cite`私有程序已获得。
6. FunctionGenerator产出进入候选区，经历schema/依赖/安全/科研验证后再注册，不自动上线生成代码。
验收：乱序、多次引用、缺文献、跨会话引用、编辑重排和PDF编号一致性全部有用例；系统skill版本更新可回滚。

## 第四批：HPC、模块与结果

### P10 Nextflow与调度
源码：`src/lib/references/nextflow/{preflight.ts,submit-bundle.ts,nf-core.ts}`、`src/lib/hpc/{lifecycle-contract.ts,tianhe.ts,status-poller.ts}`、`deploy/hpc-agent/biogenius_hpc_agent.py`、`src/lib/agent/exec-dispatch.ts`。
1. 固定pipeline完整commit、参数schema、Nextflow和容器摘要；镜像镜像站映射不等同上游tag。
2. 复用归档preflight/compose语义，校验保留键、输入bundle白名单、portable配置和实际资源。
3. 提交返回真实调度ID；以签名完整回调或可信poller更新，鉴权覆盖状态/body/seq/execution identity。
4. 先fetchngs，再小型多process rnaseq；保存tasks、trace、日志、报告和结果manifest。
5. 单独验证失败、取消、超时、resume、resubmit，新run保留lineage且不重复收费。
6. 报告是否存在直接查manifest；completed不能推出报告齐全，空返回不能推出接口不支持。
7. GPU单独验证实际设备/驱动/CUDA/模型权重/显存与进程清理；CPU rnaseq不能代证。
验收：本产品实际作业完成与产物完整下载；第三方Phylo的80task/59containers/472files只作为行为参考，不计本产品通过。

### P11 模块目录、DAG与下载
源码：`src/lib/biomni/module-references.json`、`src/components/workbench/biomni/PipelinesView.tsx`、`src/lib/workbench/dag-machine.ts`、`src/lib/agent/runtime/{artifact.ts,artifact-storage.ts}`及artifact routes。
1. 保留2,204条站点顺序基线；模块和子工作流、平台实际调用集、上游新增集分别版本化。
2. 单条详情读取真实meta.yml的input/output/pattern/容器；字段有记录不代表此run实际用了该容器。
3. DAG分静态pipeline图与实际执行图，关联process/task与container/资源/trace。
4. 结果树、分页、多文件下载和大文件Range绑定用户/org/project/run与不可变hash；预签名链接不写公开日志。
5. 以实际bytes和长度判断完成，失败续传不得覆盖正确文件；离线包保存manifest、脚本、环境锁与来源。
验收：小文件+大文件+多层目录+中断续传+跨项目拒绝；报告包与执行DAG同run可追溯。

## 第五批：产品与发布

### P12 工作台、Deck与高级应用
源码：`src/components/workbench/biomni/`、`src/app/workbench/`、`src/lib/atlas/{catalog.ts,evidence-contract.ts,local-inventory.ts}`与Atlas API。
1. 按页面列状态/加载/错误/无权限/交互及截图，不仅比静态外观。
2. 文件上传、session状态SSE、review、分组/搜索、skills fork/edit和机器选择逐路由对应。
3. Deck选定本产品HTML演示格式；官方player无包时记录渲染能力差异，不能用PPTX上传代替Deck验收。
4. Atlas/T2T先定义数据许可/版本/实体映射/评分算法/证据等级，再做排序、引用、权限和导出。当前Atlas状态查询UI不等于分析应用。
5. 第三方品牌、合作关系和私有数据不可登记为自己的产品事实。
验收：逐页浏览器操作、网络请求和状态一致；Atlas有实际计算及可复现排序，Deck有真实播放与资源安全验证。

### P13 后台、组织与治理
源码：`src/app/api/ops/biomni/`、`src/lib/ops/biomni/`、`src/lib/organizations/`、`control/`。
1. 原28入口与最新站点增量建立对应关系；旧405/403只作观察，不推断后台实现。
2. RBAC、组织额度、机器授权、flags/capabilities双开关、skills/模型配置发布都从服务端执行。
3. 指标来自真实RunEvent/ToolInvocation/usage，禁止以静态示例充运行监控。
4. 读写、跨组织、撤权和审计导出分别验证；账务唯一权威保持Go control。
验收：管理员/成员/平台管理等角色真实隔离，配置版本可追溯及回滚。

### P14 科研等价与最终发布
源码：`scripts/biomni-audit/airway-scientific-acceptance.py`、`src/lib/agent/airway-freeze.ts`、`docs/biomni-rebuild/research.md`及现有验收组。
1. 保存x86锁定环境A1与独立R脚本相同结果的既有证据，同时保留ARM比较失败，不调宽阈值掩盖差异。
2. 为目标领域选择固定真实任务、合法输入与独立baseline，执行前冻结方法、阈值、环境及验收容差。
3. 逐领域覆盖工具正确性、任务成功率、产物可复现和用户行为；选择独立任务，避免把重复题算新样本。
4. 科学任务、模型授权/账务、隔离、HPC、UI、后台分别通过后，在同一候选SHA进行组合验证。
5. 用已安装依赖执行仓库现有`npm test`、`npm run lint`、`npm run build`、`npm run check:catalog-drift`；Python只运行经审查的目标suite，环境不足标blocked，不隐式安装。
6. 演练迁移、备份、恢复、灰度、取消和回滚；将构建SHA、服务运行SHA与验证SHA对应，源码在磁盘不等于进程已加载。
退出条件：每项能力声明有对应证据；差异与未获授权资源公开列明；无证据的能力保持关闭。生产切换作为最后独立操作，依据现行授权与实际验收决定。

## 本轮尚待完成

159 篇主要报告已关联审读记录，早期 46 篇见 `early-review.json`，其余见 `report-reading-index.json` 与 `incremental-review.md`。当前 A1、HPC、产物和产品入口见 `A1-REGISTRATION-RECOVERY.md` 与 `product-source-review.md`。其余工具函数的语义等价和完整运行证据仍待逐项裁决。

### P12补充：采用11/4最新Deck观察合同
11/4后续报告已经记录官方packed HTML可下载并再次上传预览，目标观察合同升级为：任务viewer与文件preview各自支持3页缩略图、翻页、下载、PPTX导出。先定位报告所引用392767字节packed文件，核验hash及授权，再决定可复用资源还是重建player；不得继续写“目标始终缺player”。编辑、评论、全屏、PDF和SVG修改保存是各自独立待验证项。Changelog截图不能代替写入成功证据。

### P02补充：能力状态为独立轴
分别记录登记/发现、实现覆盖、运行可用、等价验证、生产启用。fail-closed是拒绝策略，不是实现完成状态。TOOL-001历史“GPU强依赖不可复刻”已订正：cell_biology.py:1–159的细胞周期量化采用CPU的numpy/pandas/skimage分割与规则分类；科学适用性仍需验证。

### P15 MCP / SMCP / ToolUniverse 显式工作包
现有入口：`src/lib/agent/biomni/mcp-pipeline.ts`、`services/biomni-worker/mcp_stdio_adapter.py`；参考第81–95轮，尤其#93订正#92。
1. 锁定所迁移的ToolUniverse版本；分别登记归档0.2.0、对比1.5.7，禁止混用schema与服务器接口。
2. 跟踪discover→schema normalization→tool registry→授权→真实调用完整链；stdio与远程SMCP各设测试。
3. 参数类型、required/default、嵌套对象、返回错误、流式/普通结果按版本建立fixture。
4. MCP连接凭据由受信进程持有；未配置connector不能注册为runnable；外部HTTP需独立网络策略。
5. 超时/取消/断线/服务器死亡/恶意输出/重复请求保存原始回执与artifact，纳入run审计和预算。
6. AgenticTools、remote模型工具和普通REST工具分别验收；方法和参数相同不推导模型效果等价。
7. 特殊工具宿主处理与通用工具执行分开；工具生成产物只进入候选区。
验收：真实测试服务上的发现、成功/失败、取消和重启；可信真实工具调用至少一条。历史FastMCP不兼容与SMCP演进须保留版本化结论。

## 首批应立刻拆出的源码修复工单

以下为静态确认或独立复核发现，未执行科学试验。不得直接修改vendor破坏来源锁；在受审适配层实现版本化修复，记录原函数hash和补丁hash。拟建回归文件统一 `tests/biomni-parity/`（当前未实施，不声称测试已存在）。

### FIX01 系统发生默认方法与伪结果
来源：`upstream/biomni/biomni/tool/genetics.py:1445` `analyze_protein_phylogeny`。
现状：签名默认fasttree但实现仅iqtree，其他值直接Unsupported；iqtree和解析失败分支写固定protein1..4树。主控已读取完整函数确认。
步骤：新增适配函数明确允许方法；调用真实已安装工具；命令使用参数数组避免shell路径解释；失败返回结构化error且不发布树；NJ降级必须由用户显式选择并标方法；产物树叶集合应等于输入ID集合。
测试：固定3条已对齐序列；默认方法路径、缺工具、坏alignment、含空格/特殊字符路径；模拟外部失败不得出现protein1等输入外叶节点。
期望：无真实计算则无成功树；正常路径有method/version/inputHash/treeHash。

### FIX02 显微细胞周期依赖误判
来源：`cell_biology.py:1` `quantify_cell_cycle_phases_from_microscopy`。
步骤：将TOOL-001依赖改为CPU+numpy/pandas/skimage；固定Gaussian/Otsu/形态学参数；保留简化规则说明；对已知掩膜和标注图建立独立计数对照，不以能生成CSV视为分类科学正确。
测试：空图、单细胞、接触细胞、低对比图与已知类别标注；记录分割及分类误差并预先固定容差。

### FIX03 精细定位算法与资源声明
来源：`genetics.py:80` `bayesian_finemapping_with_deep_vi`。
步骤：删除必须GPU/预训练权重声明；审查离散torch.bernoulli梯度估计；明确可训练参数及loss梯度；credible set累积概率包含越过阈值的首项；若无法证明算法正确，保持实验性能力而非精细定位validated。
测试：预设PIP向量的credible-set边界、固定seed梯度非零与优化变化、小型可解析后验/独立算法对照。

### FIX04 人口史模拟分支
来源：`genetics.py:646` `simulate_demographic_history`。
步骤：population唯一注册；循环时间变量改名；分别审查constant/bottleneck/growth/sawtooth及coalescent参数；模拟与真实观测结果明确区分。
测试：每分支固定seed最小样本、VCF可解析、样本数/序列范围/metadata正确；坏模型参数显式失败。

### FIX05 酶切与组装坐标
来源：`molecular_biology.py:602` `digest_sequence`、`:1699` `design_golden_gate_oligos`、`:1849` `golden_gate_assembly`。
步骤：给Biopython cut与0-based切片建立显式转换合同；区分线性/环状与双链黏端；SapI与BsaI等按真实酶切偏移计算overhang，禁用固定4nt替代全部酶。
测试：单切/双切/无切/环跨原点及已知片段序列手算；片段拼回原序列并核对总长度；3nt/4nt黏端分别验证。

### FIX06 PCR方向和引物约束
来源：`molecular_biology.py:496` `pcr_simple`、`:1277` `design_primer`、`:1353` `design_verification_primers`。
步骤：保存alignment strand与坐标；forward/reverse互补方向条件显式校验；无可行引物返回具名失败，不能静默None被上层视为成功；圆形模板分支单独处理。
测试：正反向、双反、无结合、环原点、多个结合位点、所有约束不满足；预期扩增片段独立计算。

### FIX07 禁止把模拟占位结果当科研输出
来源：`genomics.py:1424` `analyze_comparative_genomics_and_haplotypes`、`:1091` `analyze_chromatin_interactions`。
现状（advisor全文审查）：前者BWA步骤后有模拟variant，按样本索引取模分haplotype及random.randint变异数/分歧年数；后者失败生成10×10零矩阵且用fold>2称significant。
步骤：在真实工具入口移除模拟成功路径，模拟模式单独命名；采用真实variant/haplotype/interaction算法；统计显著性必须有明确假设、检验与多重校正；工具失败不生成替代的科学结果。
测试：缺外部工具、空接触矩阵、真实小样本oracle、重复运行seed/provenance；验证任何失败都不发布伪造variant或固定零结果作为成功。

### FIX08 剥离上游自动下载/安装副作用
来源：genomics的panhumanpy、State、Transcriptformer等包装器，具体函数见upstream-functions.json。
步骤：审查每个工具初始化及所有子进程分支；把conda/pip、git clone、uv隐式获取、模型download改为只检查已存在依赖；缺失时返回依赖清单并等待用户对具体获取的授权。环境准备独立于agent执行，路径/版本/hash预先批准。
测试：在空依赖根下执行preflight必须只报缺失，不调用任何包管理器、网络下载或git clone；在冻结运行时下使用只读权重，记录真实设备及CPU fallback。ESM支持CPU，SCVI现场训练，均不得按名称一律记为必须GPU/预训练权重。

## 运行失败优先项

先执行 `A1-REGISTRATION-RECOVERY.md`。固定 SHA 上的 worker 注册门禁可拒绝一个合法的 v2 回执，因为五个期望路由字段未接入。8 个离线绑定用例已通过，其中用例明确重现缺字段拒绝。分开落实受信签发入库、按协议完整绑定、原因脱敏诊断与安全关闭，再进入 P05 的完整账务/执行联调。
