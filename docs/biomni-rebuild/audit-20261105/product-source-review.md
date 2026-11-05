# Biomni 产品面源码与运行契约审查

审查基准：Git blob 树 `614f223784f3dc48daa777192fe4237ca8aca1b7`（BioGenius 仓库）。以下路径、行号和结论均按此固定树核对；不以工作区当前混杂/冲突状态推断目标版本。本文对照 2026-11-03 process aliases / report / failed resubmit、11-04 packed Deck，以及 11-05 citation skill 行为报告。未执行测试、HPC 作业、付费接口或生产操作。

## 结论摘要

这个 SHA 已有可审查的产品闭环骨架：用户 run 产物有归属校验、校验后单文件下载和 ZIP；只读报告有 JSON/HTML 两种输出；BioSkills 可检索并绑定到平台 pipeline SKU；HPC 适配器具备天河 yhbatch 提交、轮询、取消，以及经 SHA-256 核验的 stage-in/out；Nextflow 还有提交包预检和审批快照哈希核验；参考库与 Atlas 有 fail-closed 的 manifest / 结构检查。

但它不是对 Biomni/BioAgent 运行面的等价复刻。明确差距包括：生命周期的 `resume` 运行器没有接入，`resubmit` 只是纯函数决策而非端到端动作；生命周期契约未见和 adapter/API/持久化状态形成完整调用链；仅天河 adapter 被定时 poller 自动轮询；十个 nf-core 内容是相关参考而不是可运行实现的保证；公开 Atlas API 明确返回 `unavailable`；本树没有 Deck/packed Deck 的产品路由/解析器/预览组件；skill 索引和大段技能正文是抓取资料，检索索引/SOP 子集也不是远端 Biomni session engine。引用可靠性仅对各技能自行实现的校验负责，不能由“skill 描述要求 citation”推出全局 citation gate 已实现。

## 调用链与证据

### 1. BioAgent HPC 与 11/03 process aliases / reports / failed resubmit

| 层 | 固定 blob 证据 | 当前行为 / 缺口 |
|---|---|---|
| BioGenius-native adapter | `src/lib/hpc/biogenius.ts:11-46`：`biogeniusAdapter.submit/status/cancel`；`submit` 在 `:18-22` 要求 `confirmToken`，然后 `biogeniusExecute`；状态和停止调用 `biogeniusStatus` / `biogeniusStop`。 | 这是本地平台的 BioGenius `/execute` 适配器，不是对 Biomni 远端 `/v2/.../hpc-pipelines` API 的等价客户端。不可把它当 Nextflow 全流程 adapter。 |
| 天河实际提交 | `src/lib/hpc/tianhe.ts:131-218` `buildYhbatchSpec`：要求 user、从 catalog 读取 pipeline/runtime pin、限制队列/GPU 队列、构造 spec；`:368-389` 生成远端命令及 command digest；`:529-560` submit，QOS 拒绝时受预算约束重试；`:563-664` status/cancel。 | 真实调用要通过 HIS gateway，并且必须探测可用；注释明确用户不直接 SSH，由持有凭据的 on-prem agent 代交。此仓库源码本身不证明目标平台 HIS/凭据/调度器配置、实际执行成功或所有目标 queue 可用。 |
| 文件 stage-in / stage-out | `src/lib/hpc/tianhe.ts:63-73` 上传后核对哈希；`:252-263` scratch 生命周期；`:415-429` 本地输出满足检查；`:461-529` 上传前置条件、等待输出、下载、核对 cluster manifest SHA-256、保存 manifest 后回收 scratch。 | 有真实文件完整性设计。`:475-492` 对空远端输出采取有界等待/失败关闭；`:519-526` 仅在验收下载后回收 scratch。目标机报告仍需证明部署 gateway 的 upload/download 语义与 remote manifest 实际匹配。 |
| 状态轮询 | `src/lib/hpc/status-poller.ts:10-22,30-70`：`HPC_STATUS_POLL_ADAPTERS = ["tianhe-yh"]`，查询 active job，周期默认 20 秒，逐 job `syncJob`。 | 定时后台轮询只覆盖天河；BioGenius native HPC / 通用 Nextflow 作业没有在该 poller 列表中的证据。还需核实 `syncJob` 状态持久化与目标部署的 worker 启动证据。 |
| lifecycle schema | `src/lib/hpc/lifecycle-contract.ts:24-48,58-75` 定义六操作和状态前置条件；`:229-235` `decideResumeOrResubmit` 明确 resume 因 runner/cache validation 未接入而 fail-closed，resubmit 对已终止作业返回 allowed，但声明实际提交仍须独立验证，且不携带旧 external ID。 | 这解释 11/03 failed resubmit 发现：判定允许不等于重提交已实现。当前逻辑没有从报告/用户按钮一路创建新 execution、重新冻结参数/审批、提交并关联 parent attempt 的证据。不能把 `allowed: true` 计为已支持。 |
| Nextflow 包门禁 | `src/lib/references/nextflow/preflight.ts:70-110,217-269,281-357` 校验 alias、mount、静态 process/container digest、文件集合与哈希；`src/lib/references/nextflow/submit-bundle.ts:217-247,252-296` 冻结与 submit 前复验 runtime/input/mount/hash 漂移；旧 `submit-gate.ts:1-19,68-118` 仅定义 adapter 门禁。 | 这是高价值安全/可复现能力，但需证明实际 Nextflow submit 调用所走的是 `submit-bundle`（完整 binding 版）而非早期 `submit-gate`，并核对文件从批准快照到天河工作目录的不可变性。静态 Groovy lexical parser 不能代替 Nextflow runtime 验证。process aliases 映射在预检和真正 materialize/submit 中必须共用，需通过 integration test 验证。 |
| Pipeline catalog / 报告语义 | `src/lib/biomni/pipeline-hub.ts:3-18` 声明十个 nf-core 项目为 references；`:19+` 的 `RELATED_COPY` 明示 bulk counts、scRNA matrix 等是不处理 FASTQ 的演示分析；`src/lib/biomni/pipeline-hub-status.ts:5-13` 用本地 `PIPELINES` / `USER_RUNNABLE_PIPELINE_IDS` 计算 runnable 状态。 | UI 不应把参考项目误报成当前可运行 pipeline。核对 11/03 “report” 实现时，应要求每个 run report 指明 pipeline SKU、adapter、runtime pin、process alias 映射、输入输出 manifest、状态来源、command digest 和产物哈希；报告内容应从持久化 execution/artifact 事实构建，而不是从 skill 声明拼接。 |

### 2. Sessions、Skills 与 11/05 citation 行为

- 本产品运行对象主要是 `agent-runs` 而非 Biomni 的远端 session 对象。固定树 `src/app/api/agent-runs/[id]/route.ts`、`events/route.ts`、`plans/[revision]/approve/route.ts`、`cancel/route.ts`、`report/route.ts` 暴露用户侧 run/status/events/approval/cancel/report；events 路由先认证和 ownership 校验（`events/route.ts:23-46`）。`report/route.ts:8-45` 由同一个 `buildReport` 输出 JSON 或独立 HTML。它覆盖可见 run 体验，但不能据此声称复刻 Biomni session notebook、会话 fork/恢复、工具调用轨迹语义或原站 session 状态 API。
- 产物链路可落地：列表 `src/app/api/agent-runs/[id]/artifacts/route.ts:7-14` 只列安全元数据/ref；单文件 `artifacts/[artifactId]/route.ts:26-64` 取已验证 bytes，设置 `Content-Disposition`，按 integrity/storage/not found 映射错误；归档 `artifacts/archive/route.ts:40-73` 先解析 ID，再构建用户拥有且通过验证的 ZIP，并有数量/大小/忙碌限制。目标 UI 应只通过这些 owned-run API 下载，不能暴露 storage path 或稳定裸路径。对应专项测试入口见下表。
- `src/lib/biomni/skills-index.ts:1-14,768-773` 明示由抓取页面生成，是 metadata 索引；`skills-content.ts:1-3,29-30` 是抓取到的 Markdown 正文映射，不是本地执行引擎；skill 内容很多会描述其依赖、环境准备和输出方式。当前 API `src/app/api/bioskills/route.ts:10-29` 将 185 BioSkills subset 明示为 `executable:false, role:index`；`src/lib/agent/bioskills-retrieve.ts:14-30,48-51` 搜索 shipped SOP 条目，挑选 pipeline SKU，但没有运行 skill Python 内容的通用 runtime。真正可执行面应以 `pipelines/catalog` 的 SKU、受控 tool routes、HPC adapters 和可审计 artifact 为准。
- 11/05 citation 技能检查需区分“技能正文的行为约束”与“平台保障”。`skills-index.ts` 中文献技能条目描述检索来源/引用报告（示例技能描述在该文件 :383 附近）；`skills-content.ts` 包含具体 skill 提示文本，个别如 cytometry skill 明确要求 citation 从 CrossRef 本地数据文件取得并由 `scripts/verify_citations.py` 核验。这里仅证明被抓取的内容要求该行为；必须继续在其绑定的 skill package 源码、工具执行产物、最终 report renderer 中逐条验证 DOI/标题/venue 对齐、未检索引用拒绝、引用落到 claim 级。当前发现的 run report 通用入口本身没有提供全站 citation-validation gate 证据。

### 3. 11/04 packed Deck 与 Atlas

- 固定树的应用源码文件清单中无 Deck、packed Deck parser、PPTX renderer 或相应 API/component；11/04 的 Deck/packed Deck 捕获报告属于“目标平台运行证据”，不等于 BioGenius 已实现该能力。不能把 artifact ZIP 下载能力当成 packed Deck 上传、校验、预览、编辑和导出功能。
- Atlas 只有受限本地数据合同/可用性边界：`src/lib/atlas/catalog.ts:2-7` catalog 只有 target-atlas / MJFF T2T Parkinson’s Atlas；`src/lib/atlas/evidence-contract.ts` 提供结构校验；`src/lib/atlas/local-inventory.ts:9-18,28-52` 返回 unconfigured/invalid 或 structurally_valid，后者仍写明 `authorization:"unverified"`、`availability:"unavailable"`；`src/app/api/atlas/[appId]/route.ts:8-19` 对有效 app 直接返回 `status:"unavailable", datasets:[]`。`src/app/api/ops/atlas/route.ts` 与 `components/admin/atlas-inventory.tsx` 是库存/管理视图，不代表 user-facing atlas 查询已运行。Atlas 还原应分别实现授权、固定来源版本/校验、可用性和实际查询适配，并将证据可追溯到 dataset snapshot。

### 4. 后台与参考库

- 管理端参考库 API 仅 super-admin 可访问：`src/app/api/ops/references/route.ts:7-11` 返回 inventory；`[resourceId]/route.ts:7-35` 要求 version + `manifestSha256`，验证后通过 public projection 避免泄漏原始 manifest/host path。
- `src/lib/references/registry.ts:8-28` 当前 catalog 的默认条目全是 `status:"unverified"`；`:77-96` 验证 manifest schema/hash；`:143-186` 检查磁盘文件 sha256、license approved、checksum/tool validation 时间和 available 状态；`:193-246` 校验绑定并生成固定 mount `/mnt/fsx/dbs/{resourceId}/{version}`；`:266-280` 去除 owner/URI 等敏感内部字段；`:329-333` inventory 不递归哈希大数据，仅显示配置和诚实的 unverified 状态。故源码定义注册机制不等于服务器参考库已存在/授权/可挂载。还需采集目标平台的资源清单、批准 license、manifest pin、文件 checksum、tool/GPU validation 报告与只读 mount 成功证据；没有这些证据应保持 unavailable。
- `src/lib/agent/runtime/reference-mounts.ts`、`src/lib/references/mount-preflight.ts` 和 `readonly-mount.ts` 是 run 输入批准/挂载的连接点；`src/lib/references/nextflow/hpc-gate.ts` 把参考绑定接到 HPC gate。实施时审查从管理员登记到请求绑定、mount snapshot、Nextflow bundle mountHash、HPC 路径实际只读挂载的同一条链，并禁止让用户参数提供宿主机路径。

## 具体还原实施顺序与验收

1. **冻结可支持范围和报告 schema**：将远端观察到的 Biomni session/skill/Deck/Atlas/HPC 操作映射到当前 `agent-runs`, `pipeline SKU`, `artifact`, `reference binding`；报告至少存 execution ID、用户/项目、adapter、pipeline/version、输入与输出 digest、参数、process alias→workflow identity、外部 job ID、状态事件、重试父子关系、资源/队列、工具版本、引用与来源、下载 artifact refs。测试入口：`tests/agent-run-report.test.ts`、`tests/agent-artifact.test.ts`、`tests/nextflow-execution-manifest.test.ts`；预期报告只陈述已持久化可验证事实，状态历史和文件 refs 可回放。
2. **让 alias mapping 成为唯一版本化事实源**：定义 pipeline alias → process → SKU/runtime/config/container 一致性结构，读取它构建 UI、Nextflow preflight 和实际命令；兼容别名拒绝歧义、重复/未知 alias。测试 `tests/reference-nextflow.test.ts`、`tests/nextflow-engine.test.ts`、`tests/hpc-nextflow-fail-closed.test.ts`；正例映射相同 digest，负例 fail closed，不能只测 parser。
3. **闭合 failed resubmit 与 resume**：新增 parent execution / attempt ID，明确 resume 仅在可验证 work/cache/runner/version 状态下放行；resubmit 创建全新 external ID、重新审查输入与审批快照、保留失败日志和旧 artifact、显式标记新 attempt，并以幂等键避免双提交。打通 lifecycle decision → API authorization → DB transition → adapter submit → poller → report。测试应在 `tests/hpc-smoke.test.ts` / 专门 lifecycle integration tests 中覆盖 completed/failed/cancelled/active、重复请求、失联和 submit timeout；只允许 fake adapter，验收为无活跃态重复提交、错误无法伪装成功、report 可追溯 attempt 链。当前 `lifecycle-contract.ts:229-235` 足以作为拒绝行为的基线，不应把纯函数 allowed 当完成。
4. **核验提交端 Nextflow contract**：将 `freezeSubmitBundle` / `verifySubmitBundle` 与审批和 `tianheAdapter.submit` 实际调用连接，冻结运行时、container、inputs、mounts、aliases、portable config；stage-in 产生 manifest，stage-out 对账预期/必需 outputs 并由 artifact API 发布。测试入口 `tests/nextflow-approval-integration.test.ts`、`tests/nextflow-freeze-runtime-integration.test.ts`、`tests/nextflow-materialize-fixture.test.ts`、`tests/tianhe-empty-artifacts.test.ts`；所有文件漂移、未经批准挂载、非 digest 镜像和空输出必须拒绝，正例 command digest 与执行记录一致。
5. **运行端运行证据**：对目标 BioGenius/HIS agent、Nextflow runner、数据库、存储和 poller 做只读部署核对；取一次预批准、无敏感真实数据的受控代表性 run 的脱敏 job/worker log、调度器状态、manifest、artifact hash、report JSON/HTML 和用户下载响应。预期 job 从 queued→running→terminal 状态完整，阶段输出 hash 一致，status poller 只报告已部署 adapter；没有该组证据时标记“源码可审查、目标平台未验证”。
6. **技能执行和引用校验**：盘点 `skills-index.ts` 每项与 package 文件、可执行 SKU、工具调用映射；把检索正文与执行包分开；引用用 CrossRef/实际数据库结果做 claim–source 映射，生成前运行校验，报告带 DOI、标题、作者/年份和来源链接，失败时不能静默输出。测试从具体 package 自带 `verify_citations.py` 与生物引用报告集成测试进入；目标为引入错配 DOI/标题、未解析引用、仅 skill 文本声称“已引用”的反例均失败。
7. **Deck 和 Atlas 的能力范围决策**：若必须还原 11/04 Deck，需要新增上传/packed 格式识别和解包安全边界、schema/version parser、manifest/hash、预览/编辑模型、导出 artifact API 及对应 UI/tests；当前没有可复用的 Deck 源码组件。Atlas 则先让数据源授权、snapshot/version/checksum、引用许可和实际 query adapter 过验收，再将 `unavailable` 切换为可用。未经验证不得仅改 API status 或 UI 假装上线。
8. **参考库登记和只读挂载**：逐库收集 registry manifest、license、安装目录与 checksum，再执行受控工具验证并绑定 `resourceId/version/manifestSha256`；挂载时校验只读、命名空间和 pipeline compatibility，report 中记住 binding hash。测试 `tests/reference-registry.test.ts`、`tests/reference-governance.test.ts`、`tests/agent-runtime-reference-mounts.test.ts`、`tests/reference-admin-api.test.ts`；预期未批准 license、缺文件/错误 hash、宿主路径注入或不匹配版本都失败关闭。

## 目标平台报告证据需求

源码测试只能证明实现契约。要宣称“已还原/可运行”，每一能力还要附目标端证据：

| 能力 | 必需目标端证据 |
|---|---|
| Process aliases 与 Nextflow | 运行版本/镜像 digest、批准 bundle hash、实际 submission manifest、alias 映射、Nextflow trace/task reports、stdout/stderr/logs、Scheduler job ID/state、outputs manifest 与下载文件的 SHA-256。 |
| 失败重投/续跑 | 原 execution 失败报告及状态事件、操作人确认、resume cache 命中检查或 resubmit 新 execution ID、与原作业不同的调度 ID、旧/新 artifacts、幂等审计记录。 |
| Run report / result download | API JSON/HTML response、ownership 授权结果、artifact storage checksum、content disposition、ZIP listing/file hashes、用户浏览器下载成功记录。 |
| Skills / citations | 实际 skill package commit/hash、工具链版本、原始检索记录、DOI metadata 响应或离线快照、citation validator 输出、最终 report 引用对照表。 |
| Deck packed | 上传的原始文件 SHA、MIME/格式识别结果、包内路径清单与解包拒绝记录、解析版本、预览截图、导出文件 hash 和下载响应。源码当前无此能力，须新建后取证。 |
| Atlas / references | 数据 owner 授权、license、版本固定 manifest/hash、数据/索引 checksum、工具验证结果、只读 mount 信息、实际 query trace 和结果引用；代码当前默认 unverified/unavailable。 |

固定树可用的回归测试入口（未运行）：`tests/hpc-smoke.test.ts`、`hpc-poller.test.ts`、`hpc-nextflow-fail-closed.test.ts`、`nextflow-approval-integration.test.ts`、`nextflow-freeze-runtime-integration.test.ts`、`tianhe-empty-artifacts.test.ts`、`agent-artifact.test.ts`、`agent-artifact-archive.test.ts`、`agent-run-report.test.ts`、`bioskills-role.test.ts`、`atlas-local-inventory.test.ts`、`atlas-access.test.ts`、`reference-registry.test.ts`、`reference-governance.test.ts`。这些是后续验证入口，不是本次运行通过的证据。
