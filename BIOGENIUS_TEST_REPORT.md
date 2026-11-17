# BioGenius 综合测试报告

## 1. 结论

本轮已完成 BioGenius 的架构、Agent 规则树、数据工具、计划生命周期、BioMNI/BioMaster 能力差距和 PDF 文献链路测试。

结论：用户上传 PDF → 服务端抽取正文 → 分析方法学/数据源 → 映射平台流程 → 生成确认门控复现计划，已经可以工作。复现计划只写入草稿，不会在聊天阶段冻结积分、创建作业或声称已提交计算。

最终全量测试通过：

- 535 个测试
- 533 个通过
- 0 个失败
- 2 个跳过
- 149 个测试套件

## 2. 测试范围

### 2.1 Agent 和计划逻辑

- 规则树分支优先级、数据问答和上传文件读取。
- LLM 工具循环及无 LLM key 时的确定性降级。
- draft → locked → confirm/approve → execute 的门控。
- 计划步骤契约、运行状态、验收标准和失败重试。
- 计费冻结、Go 控制面代理和结算闭环。
- Tianhe/local/mock adapter 路由。
- Windows 下本地 Python 分析脚本执行。

### 2.2 BioMNI 能力

- 工具注册表的名称、类型、参数和路由 SKU。
- native 工具的错误降级和网络注入测试。
- `query_pubmed`、`query_arxiv`。
- `extract_url_content`、`extract_pdf_content`。
- malformed JSON、未知工具、网络失败时不抛异常。

### 2.3 BioMaster 能力对照

对照了 BioMaster 的以下设计：

- 多 Agent 的 plan/execute/debug/check 生命周期。
- BioSkill 的步骤化执行和验收契约。
- PDF 附件转文本、`/bioskills/ingest` 的论文导入思路。
- 项目文件、任务恢复和确认门控。

### 2.4 PDF 文献链路

- 合法 PDF 文本抽取。
- 非 PDF、损坏 PDF、长文本和页数限制。
- PDF 上传白名单和直传会话。
- 项目文件权限、路径包含性和文件大小上限。
- `read_uploaded_pdf` 数据工具。
- DOI、GSE、SRP/PRJNA/ERP、软件和方法学段落抽取。
- scRNA-seq、Bulk RNA-seq 和通用流程映射。
- 无 LLM key 时的确定性复现步骤。
- 可选 LLM 结构化步骤。
- 计划溯源、确认门控和无计费副作用。

## 3. 测试结果

### 3.1 基线和最终结果

初始基线为 513 个测试，496 个通过、15 个失败、2 个跳过。

最终加入 22 个文献/安全测试后，全量结果为 535 个测试，533 个通过、0 个失败、2 个跳过。

关键子集：

| 测试命令/范围 | 结果 |
|---|---:|
| PDF/文献专用套件 | 22/22 |
| 受影响既有回归套件 | 60/60 |
| BioMNI + 文献回归 | 45/45 |
| 最终 `npm test` | 533 pass, 0 fail, 2 skipped |
| `npx tsc --noEmit --incremental false` | 通过 |
| `npm run check:catalog-drift` | 通过，69 SKUs |
| `git diff --check` | 通过 |
| 本次改动文件的精确 ESLint | 通过 |

### 3.2 全局 Lint

`npm run lint` 目前不是全仓绿色。一次全局运行报告 3713 个问题，其中 2853 errors、860 warnings，问题分布在既有应用页面、`upstream/`、`vendor/` 和其他历史脚本中。临时 PDF 检查脚本已删除，本次改动涉及的文件单独 ESLint 已通过。

因此本轮不能把全局 Lint 声称为通过；建议后续先收窄 ESLint scope，再分批清理历史问题。

## 4. 已发现并修复的问题

### 4.1 `requiresTianhe: "local"` 错误覆盖显式 adapter

问题：`resolveApproveAdapter` 把所有 local SKU 都强制切到 `local`，导致显式 `mock` 和 `tianhe-stub` 失效，造成 10 个测试失败。

修复：只有真实集群 adapter 才应用 local SKU 的 pin；显式 `mock`、`local`、`tianhe-stub` 保持调用方选择。

位置：`src/lib/hpc/approve-adapter.ts`。

### 4.2 jobs proxy 判断条件错误

问题：代理 GET 只检查本地用户是否存在。Go 用户在本地没有 job 记录时，错误返回空列表，不会请求 Go `/v1/jobs`。

修复：只有本地确实存在 job 记录时才服务本地列表，否则转发到 Go。

位置：`src/app/api/jobs/route.ts`。

### 4.3 HeroUI 迁移测试与 Workbench 设计漂移

问题：测试仍断言旧的 `filteredPlans.length`，而当前侧栏已经使用 `filteredTasks.length` 并默认展开。

修复：测试更新为当前任务侧栏契约。

位置：`tests/heroui-adopt-wave.test.ts`。

### 4.4 Windows 无 `python3` 命令

问题：本地分析脚本硬编码 `spawn("python3")`，Windows 返回 exit code 9009。

修复：按平台探测完整 argv：

- Windows：`python` → `py -3` → `python3`
- POSIX：`python3` → `python`

并正确保留 `py -3` 的参数，不只取命令名。

位置：`src/lib/execution/analysis-script.ts`、`tests/analysis-script.test.ts`。

### 4.5 PDF 版面换行导致方法学抽取为空

问题：PDF 文本层可能把 `Materials and methods` 拆成多行，或与上一段正文连在一起。原始正则依赖行首，导致方法学摘要为空。

修复：标题定位支持版面换行和内联标题，正文按下一节 `Results/References/Data availability` 等标记截断。

位置：`src/lib/literature/reproduce.ts`。

### 4.6 BioMNI registry 类型安全问题

问题：文献工具实现及相邻网络工具大量使用显式 `any`，精确 ESLint 和类型检查会暴露问题。

修复：增加 JSON record 类型守卫，替换 UniProt、PubMed、AlphaFold、InterPro、PDB、ClinVar、dbSNP、ARCHS4 路径中的显式 `any`。

位置：`src/lib/agent/biomni/registry.ts`。

### 4.7 测试环境 npm 包装器故障

问题：PowerShell profile 中 npm/npx 包装器在删除临时变量后仍引用该变量，导致测试无法启动。

修复：修正本机 PowerShell profile，使 npm/npx wrapper 使用已解析的命令路径。该文件位于仓库外，不属于产品代码改动。

### 4.8 URL 文献工具的内网访问边界

问题：URL 文献工具如果不限制目标地址，可能被诱导访问服务端回环地址、私网地址或特殊用途 IP。

修复：`extract_url_content` 和 `extract_pdf_content` 现在拒绝回环、RFC1918 私网、链路本地、保留地址、本地域名和带账号密码的 URL；同时在页面发现 PDF 链接后再次校验目标地址。

位置：`src/lib/agent/biomni/registry.ts`。

## 5. PDF 文献功能实现

### 5.1 上传和抽取

`src/lib/uploads/strategy.ts:91` 将 `.pdf` 加入允许上传扩展名。

`src/lib/literature/pdf.ts:30` 提供服务端抽取：

- 使用 `pdf-parse`，不依赖系统 poppler。
- 默认最多 60 页、40000 字符。
- 复现流可放宽到 120 页、120000 字符。
- 检查 `%PDF-` 文件头。
- 解析失败返回可读错误，不向 Agent 抛出异常。
- 释放 PDF worker，避免 Node 进程句柄泄漏。

### 5.2 Agent 数据工具

`src/lib/agent/data-tools.ts:97` 增加 `read_uploaded_pdf`：

- 只能读取当前项目的 `ProjectFile`。
- 不接受任意文件系统路径。
- 重新检查 `blobs` 根目录包含性。
- 默认/最大页数和字符数均有限制。
- 文件读取上限为 64 MB。
- 扫描型 PDF 会如实提示需要 OCR。

### 5.3 文献复现

`src/lib/literature/reproduce.ts:261` 实现：

1. 从项目 PDF 读取正文。
2. 抽取标题、DOI、GEO、SRA/项目编号、软件和方法学。
3. 依据证据映射到 `scrna-seq-v1`、`bulk-rnaseq-v1` 等现有流程。
4. 有 LLM key 时结构化计算步骤；无 key 或失败时使用确定性步骤骨架。
5. 调用 `createDraftPlan`，把 PDF 名称、sha256、字节数、页数、DOI、数据编号、软件和方法学摘要写入 `paramsJson`。
6. 调用 `attachPlanRun` 写入步骤契约。
7. 不锁定、不冻结、不创建 Job、不提交计算。

### 5.4 引擎入口

`src/lib/agent/engine.ts:238` 增加文献复现分支：

- 用户说“复现这篇文献/论文”且没有 PDF：提示上传。
- 有 PDF：生成确认门控草稿，并明确提示在任务卡确认。
- 用户要求阅读/分析文献：无 LLM 时返回确定性信号摘要。
- 系统提示要求先调用 `read_uploaded_pdf`，禁止凭记忆回答用户 PDF 内容。

## 6. BioMNI/BioMaster 差距结论

### 已补齐

| 能力 | BioMNI | BioMaster | BioGenius 当前状态 |
|---|---|---|---|
| 用户 PDF 上传 | 非完整上传流 | 附件/ingest | 已支持 |
| PDF 正文抽取 | URL PDF | pdftotext | 已支持本地上传和 URL |
| 文献检索 | PubMed 等 | 依赖 Agent/技能 | 已支持 PubMed、arXiv |
| 网页正文抽取 | 有工具 | 有工具链 | 已支持 |
| 方法学步骤 | 无完整复现流 | 转 BioSkill | 已支持确定性/可选 LLM |
| 确认门控 | 由宿主系统决定 | 有硬门控 | 已接入现有草稿/锁定/批准 |
| 溯源 | 工具结果 | Skill/项目记录 | 已记录 PDF sha256 和数据证据 |

### 尚未完全补齐

1. BioMNI 上游工具仍未全部变成 native TypeScript 实现，需继续按 network/pure/routed 分类。
2. BioMNI data lake、ToolRetriever、MCP server/client 和 benchmark 还不是完整产品能力。
3. BioMaster 的完整 BioSkill ingest、Skill authoring、项目 resume 和 checklist UX 尚未全部迁移。
4. PDF 暂不做 OCR，扫描论文无法直接得到方法学文本。
5. 当前 PDF 抽取主要是文本层，表格、图片、图注和版面结构不会被完整保留。
6. 文献复现目前生成“证据绑定的流程草稿”，不是自动保证论文图表数值逐项重现；真实复现仍需用户核对数据、参数、软件版本和图表。
7. URL 文献工具是受控的网络读取入口，尚未提供完整的浏览器渲染、登录论文站点或付费墙处理。

## 7. Agent 设计评价

### 优点

- 计划、锁定、批准、执行边界清晰。
- 聊天路径禁止声称已提交、已扣费或已完成计算。
- 数据工具是只读、按项目隔离、按路径包含性保护。
- 工具失败统一降级为字符串，避免一次网络或解析失败打断整轮对话。
- BioMaster 风格的步骤契约和验收标准已经进入运行状态。
- PDF 复现计划保留来源文件和信号证据，便于后续审计。

### 风险和改进方向

- 规则树中的意图识别仍是正则/关键词优先，复杂自然语言需要继续增加测试。
- 流程映射是证据启发式，低置信度结果应在 UI 中显示“需确认”。
- 方法学抽取应继续增加真实多栏 PDF、表格型 PDF、Unicode、加密 PDF 和扫描 PDF 样本。
- 应把全局 ESLint scope 与 vendor/upstream 隔离，建立产品源码的独立质量门。

## 8. 后续路线图

### P0

- 在 UI 增加 PDF 解析进度、页数/字符截断提示和扫描 PDF OCR 引导。
- 在复现计划卡中增加“证据片段”和“低置信度映射”提示。
- 为 PDF 工具增加真实 fixture：多页、多栏、Unicode、加密和图文混排。

### P1

- 实现 PDF 图注/表格/引用结构化。
- 将 BioMaster 的 `/bioskills/ingest` 转换成 BioGenius 可编辑 Skill 草稿。
- 增加 paper → dataset download → checksum → input manifest 的完整链路。
- 扩展 PubMed/arXiv 外的 Crossref、Europe PMC 和 GEO 元数据工具。

### P2

- 完成 BioMNI 工具目录的分层迁移。
- 增加 MCP client/server 和 ToolRetriever。
- 增加 paper reproduction benchmark，比较步骤、数据集、软件和输出图表证据。
- 建立产品源码独立 ESLint/CI 门禁，逐步清理 `upstream/`、`vendor/` 和历史页面问题。
