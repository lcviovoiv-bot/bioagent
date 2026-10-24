最新（2026-10-24）：[四包复审与CI核实](53_V36四包独立复审与CI核实.md) / [六包退修启动令](55_六包退修与集成启动令.md)。以下旧状态仅作历史，当前以15/54/55为准。

最新入口（2026-10-24）：[八包复审](51_V35八包主控复审与合并.md) / [四包正式放行](52_四包后继放行与收口.md)。旧状态和旧 SHA 仅留作历史，执行以15/50/52为准。

> **唯一当前派工：[49号V3.5十二包](49_十二包并行执行令.md)**；基线 `67553d5183a18710f713d6b20aea49c08f604c03`，复审见[48号](48_V34主控复审与合并.md)。用户允许必要依赖安装。下文所有旧“当前”入口仅历史，不能据此接单。

> 当前入口：[V3.0 六包收口](42_六包收口启动令.md)；[最新进度](41_六包交付与进度.md)。旧令保留历史，状态以15号为准。

> 当前执行入口：[V2.9 下一批六包](39_WorkBuddy下一批六包.md)。旧令作为历史保留。

> **V2.8 当前入口：[WorkBuddy六包启动令](36_WorkBuddy六包启动令.md)**。WB1/2/3交付按35登记并精确复审，下一批WB1–6独占文件；QC1/3新head待组合验收，QC2锁保留。状态唯一由15登记，配置以36为准；不要按旧33重复接包。

> **V2.7 当前入口：[六线并行配置与UI迁移](33_六线并行与BiomniUI迁移.md)**。WorkBuddy/Qclaw各1–3号按独占文件申领，状态仅15登记；1号继续220/221收口，2/3号接独立包。HeroUI迁出范围与共享协议勘误见33，精确静态复审见34；未回执不记running，不以CI绿当完整验收。

> **V2.6 当前入口：[交付复审后启动令](31_WB03R2与QC01R3启动令.md)**。WB212/QC216交付已收到并精确复审，但仍需修正；证据见[30](30_交付复审与反例.json)。不将下文旧“待回执”或测试全绿当作新head验收。两人继续原PR，不等尚未发布的统一SHA。

> **V2.5 当前入口：[20261023双线启动令](28_20261023双线启动令.md)**。只向WorkBuddy、Qclaw派新任务；Hermes退出，历史回执保留。下文三线、旧base和旧计数为历史记录；当前锁与开项见15，精确复审见29。main已含213/214，211/212仍OPEN。

# Agent 执行手册与可复制派工

> V2.4：本轮唯一当前启动令为[27](27_三线下一包启动令.md)，复审证据见[26](26_本轮复审与验证.json)。WB-03b从19cf6c3开始；QC-01R/HE-01R从46cdce9开始。207–210已合并，禁止继续修改原PR或按下方旧基线启动。主控补丁和三线所有权以15登记。

> V2.3：PR205真实组织读取已复审，Go身份/测试隔离两项由主控下游修正；组织审计模型、增量迁移和readiness已提供。新基线`14f6c9225dae787bb72653c027d2a0bb124c3425`；下一包按[24启动令](24_WB02b与WB03启动令.md)，证据见[25](25_WB02复审与审计基座.json)。WB03首批权限前置解除，完整审计logger仍未接线。
> 当前三线入口：[WB-02a启动令](21_WB02启动令.md)、[Qclaw新分支裁定](22_Qclaw分支裁定.md)、[Hermes HE-01任务书](23_Hermes任务书.md)。固定实现base：`0cf0c0c9417cd97816a580013e66be2f4a429210`（已推送）；工作界面命名BioAgent，保留上游Biomni来源。

> V2.2 WB-01更新：已收到WorkBuddy 2026-10-22 14:45回执，6个最新PR/12文件精确复审集成，原149项合同测试复现通过，7个原finding ID关闭；主控另补相邻边界防护。当前开项见15，集成验证及新base见20，WB-02首批范围以[21启动令](21_WB02启动令.md)为准。下文V2.1的12开项与待回执为历史快照。现有五ops全局super门禁保持不变。

> V2.1 主控更新（2026-10-22 13:15 快照）：请先读 [主控盘点与推进顺序](17_主控盘点与推进顺序.md)、[WorkBuddy任务书](18_WorkBuddy任务书.md)、[Qclaw任务书](19_Qclaw任务书.md)。本轮覆盖 PR164–201 共38个未合并PR，对18个最新HEAD定向复审；285项合同单测通过但仍有12项未关闭发现。下文旧复审反例为历史记录，当前开项以 [15](15_主控审查与派工.json) 为准。不得按旧W09/W12标题派错任务。

本手册不自动启动新任务，也不替现有实施 agent 认领。主控先刷新 [PR 快照](12_PR与审查快照.json)，确认原 PR 作者/活动，再在 [执行锁](14_执行锁.json) 填写领取记录；任何 agent 不得同时改别人已认领的文件。原任务完整范围和依赖见 [09](09_任务状态与执行清单.json)。

## 1. 开工必读与优先级

1. 当前 workspace/repo 的 AGENTS.md；生信改动前读 `D:\Bioserver\服务器生信分析全流程梳理_20260820.md`。写 Next.js route/UI 前读当前已安装 Next 的相关 docs，而非凭旧版记忆。
2. 本目录 README、08 的 1–5 节、对应任务卡、09 的 task/work_package/open_review_findings、10 的对应 A 组。
3. `../IMPLEMENTATION.md` 与 `../VERIFIED-EXECUTION.md` 按历史日期阅读，不把其中旧缺陷和未开始状态覆盖最新复审事实。
4. 对应原 PR 最新 diff、评论、真实 CI 日志、关联代码调用点；涉及科学/视觉/后台证据时按原报告索引定位精确文件，不把报告标题当证据。

执行次序：用户本轮明确指令 > 适用 AGENTS > 主控领取范围与本版范围/验收。若本版 SHA、状态与最新远端不同，先报告实际差异、停止依赖旧状态的写入；只读盘点仍可继续。不要因出现 blocked 就自行缩减总目标。

## 2. Git、环境和权限的具体规则

### 基线与独立工作树

- `D:\Bioserver` 本身不是 Git checkout。所有 git/node/Prisma 命令先切换到主控分配的独立 repo 绝对路径，并核对 `git rev-parse --show-toplevel`；不要在 workspace 根目录运行后误判“没有仓库/PR”。
- 首选真实实现基线是 #187 的 `8594b25080ffb6ed0b47b13db72de9c6a5bd2da0`；开工时重新查询，不使用该 SHA 永久替代刷新。
- 初始任务分支有的 base=#164，#187 base=#168；#187 已吸收一些修复内容，不能机械 merge 全部旧合同或把旧原文件覆写进去。
- 只读审查使用 `git show <verified_sha>:<path>` 或导出精确字节快照。运行会写 DB/文件的验证前，主控准备隔离 worktree/临时目录并给明确路径。
- 用户原目录 `D:\Bioserver\biogenius` 及别的 agent 工作树禁止 reset/clean/删除/覆盖。任务自己的临时文件清理前也先核对绝对路径；不跨 shell 拼删除命令。
- `git fetch` 可能只写 FETCH_HEAD、不建立 remote-tracking ref；实际核对 `git rev-parse FETCH_HEAD`，不假定 `origin/<branch>` 一定存在。

只读查询示例（repo 名与 PR 号明确）：

```powershell
gh pr view 187 --repo lcviovoiv-bot/BioGenius --json headRefOid,baseRefName,state,isDraft,statusCheckRollup
git fetch origin refs/pull/187/head
git rev-parse FETCH_HEAD
git show FETCH_HEAD:docs/biomni-rebuild/VERIFIED-EXECUTION.md
```

新实现分支基于主控批准的集成 SHA；修正已有 PR 则由原分支实施者处理。没有接管授权不得修改/强推另一 agent 的分支。API 追加提交时远端 SHA 可能与本地不同但树相同：分别验证父提交、blob 和完整 tree，不能只看 commit SHA 或一两个文件。

优先普通非强制 push。确需已有授权的历史重写时先 fetch/查询当前远端，使用精确 `--force-with-lease=refs/heads/<branch>:<expected_remote_sha>`；只允许操作自己认领的分支。Git Data API 回退使用实际远端为 parent 追加 commit、验证 blob/tree 和 ref 未被别人更新；不能把“API 推送成功”当代码或执行验收。

### 依赖与验证

当前有已安装 Node/TypeScript/tsx/Prisma，优先直接调用：

```powershell
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/agent-runtime.test.ts tests/agent-runtime-billing.test.ts tests/agent-runtime-reconcile.test.ts tests/agent-worker-lease.test.ts tests/biomni-adapter-outcome.test.ts tests/verified-execution.e2e.test.ts
```

新 agent 先确认 `node_modules` 是否是 junction、实际 package manager/lock/runtime 路径。此前共享 npm 安装树被 `pnpm exec` 重排到 `.ignored`，虽已非破坏恢复，不得在这个共享树再次混跑包管理器。不要启动多个完全相同的 tsc/全量检查并发抢占资源。

用户已允许本任务所需的依赖下载和 `pnpm exec`，这不代表授权全局更新软件、升级 lock、安装外部 MCP、下载整个数据湖/大型权重或用付费模型。确需依赖时使用独立安装目录/工作树、匹配锁文件、固定版本并记录；未涵盖的下载需先列明具体包和用途，继续不依赖它的工作。禁止为跑测试偷偷启动另一 CLI agent。

固定工具验证用 `BIOGENIUS_BIOMNI_TOOL_PYTHON` 指向已准备的解释器；本机有 `D:\Bioserver\.venvs\biomni-verified\Scripts\python.exe`，不要将这个 Windows 路径硬编码为 Linux CI 配置。依赖在 `services/biomni-worker/requirements-reviewed.txt`，完整 A1/R 需要另外盘点，不能认为这个 venv 已满足。

Windows 测试需要 Prisma engine 时可引用现有 `D:\Bioserver\biogenius\node_modules\@prisma\engines` 文件位置，不复制敏感配置。SQLite 测试使用独立 temp DB 并先创建文件，再调用已安装 Prisma `db push --skip-generate`；不得对生产 DB 执行 `--accept-data-loss`。使用 `scripts/test-env.ts` 阻断真实外部通知，显式设定 test DB；不要打印环境凭据。

验证应由小到大：原缺陷反例 → 本模块正反例 → 真正调用链 → 受影响旧回归/tsc → CI。新改动/失败/未解决风险才追加检查；同一批次不反复跑来凑次数。PR 上给测试名、命令、退出码和 CI head，不报“应该通过”。

### 不可绕过的运行语义

- 现有 AgentRun/revision/input hash/approval、lease fencing、terminal CAS、持久事件、未知执行隔离和原 Job/TaskBill/authority 不重写成另一套真相源。
- `execution_unknown` 不自动重跑/退款；`funding_unknown` 不因无镜像账单就认定未扣钱。只有证明停止/拒绝和明确原权威后才能结算。
- A1 准确预算与每run进程树隔离未通过前保持 fail-closed；固定函数的单 child 退出证明不能外推任意 A1 子进程。
- Artifact 必须校验实际字节、哈希、大小和 owner/project/run，报告引用稳定 ID；URI/宿主路径不泄漏到公共响应。
- 原生工具算法和 Biomni 原算法不同必须明示、验证，不为了完成清单伪造同等能力。

### 生产与外部副作用

现有计划允许实施和隔离验证，不授权生产部署、合并 main、生产数据变更、付费 LLM/HPC/GPU、外部消息、原平台 mutation 或大型资源获取。`ssh bioserver` 先只读；`/data/projects`、`/scratch`、systemd、RAID/LVM、Tailscale 均按生产敏感处理。可以先把小型任务/预算/回滚与测试命令准备成具体可审查结果，用户给定执行窗口后才提交真实资源。

## 3. 三个并行槽与共享文件所有权

主控始终负责计划、依赖、schema/migrations、公共协议、全局 CI、审批/账务核心接口集成、提交/PR 状态与最终验收。可调用只读 search/grep/audit/advisor；代码 worker 只拥有明确文件。所有 worker 都要被告知“不是唯一编辑者，不回退别人修改”。最多三个子 agent 同时活动，审查和验证也占槽。

**当前安排：** WorkBuddy执行WB-01，Qclaw执行QC-01；精确任务分别见18/19。旧三槽安排已被具名双线替代，第三槽用于独立审查，不再派重复模型修正。共享workflow由主控唯一修改。

**修正/集成通过后的三轨：**

- 执行器槽：W06 → W07 → 配合 W09；负责 sandbox/session/预算/三语言/Agent 桥，不自行改平台套餐与 UI。
- 平台槽：W11 与 W12 按领取顺序推进；负责 RBAC/账务/entitlement/ops；schema 和执行 admission 交主控评审后集成。
- 资源槽：先 W08 离线输入/环境盘点，再 W10/W14；负责参考 manifest/resolver/Nextflow/HPC，live 阶段等待具名预算授权。

工作台 W13 可在 W04 后基于 #187 的真实 API 开始浏览器流与布局，不等待授权的 live HPC 窗口；涉及 A1/HPC 的完整联调退出仍等原 T 依赖。W14 在安全执行器/复审后开始实际隔离挂载，与 W10 的离线 adapter/preflight 阶段配合，不能被 live 窗口拖住。资源槽先完成这些准备，再提交获批的真实 HPC。报告 W15、独立评测 W16 按前序退出替换空闲槽；不为了“并行三任务”绕过最终验收依赖。28 后台页面可分组，但 API/权限/数据已定义后才做真实页面，不继续堆新静态合同。

## 4. 可直接复制的共同派工前缀

将下列内容附在每个具体工作包前；主控必须先补齐方括号字段：

> 你负责 W[编号]，原任务 T[列表]、验收 A[列表]。先读当前 AGENTS、本版 08/09/10/11 和对应原 PR 评论。工作目录为 [隔离绝对路径]；已核对基线 [SHA]，目标分支/PR [明确值]；你仅拥有 [精确文件列表]。你不是唯一编辑者，不回退他人修改；共享 schema、CI、公共审批/账务接口由主控拥有。先复现问题，再实现真正入口→调用→持久化/产物的行为并验证正反例。合同/CI/模型自述不能代替实际执行证据。禁止安装未获授权依赖、连接生产执行、付费调用和发送外部消息；既有包管理树不混跑 pnpm/npm。变文件验证只在这个隔离路径。完成后给出 SHA/diff、调用点、命令/退出码、真实输出/哈希、负例、费用权威、迁移/回滚、剩余限制；不要自行合并 main 或改总验收。若阻塞，列明准确依赖并继续独立准备，不造成功。是否允许提交/推送由本包授权字段 [允许范围] 决定。

## 5. 第一波专用派工内容

### W00 主控集成清点

精确核对 #164–201 最新 head/base、既有作者和工作树，保护原 WIP；以 #187 已验证树作实现起点。登记被 #187 吸收的合同及修复与未吸收部分，输出集成 diff/优先级。不要直接顺序 merge 全部 PR。领取 W01–W04 前更新执行锁；给每包单独文件所有权与完整 base SHA。集中接 CI，再审查合并结果，真实运行/账务代码不得回退旧版本。

### W01–W05 当前状态与具名执行

W01模型旧缺陷已复审修正，下一阶段实际provider接线仍待W06/07，禁止重复修usage/endpoint。W02回调的签名已修；Qclaw按QC-01c/03补真实持久序号与生命周期。W03金额和W04 DAG仍有新反例，WorkBuddy按WB-01b/c执行。W05本轮18个HEAD定向审查完成，主控负责新提交复审、CI日志和集成；199/200未接白名单须补。

现在可直接转交的精确提示词、独占路径、回执格式、测试和交付顺序均在 [WorkBuddy任务书](18_WorkBuddy任务书.md) 与 [Qclaw任务书](19_Qclaw任务书.md)。这两份替代旧首波通用提示词。原W编号保留依赖含义，不因PR标题相同而改义。

## 6. 后续真实执行工作包的精确交付

### W06 安全持久执行与三语言

入口：`services/biomni-worker/rpc_server.py`、`a1_executor.py` 和新的会话/隔离服务。先提交安全边界与原 namespace 对照方案供 advisor 复核，再实现。验收必须实际运行：Python 两块共享变量和模块注册、R/Bash 文件交接、图件和 stdout/stderr/exit、工具调用边界与超限不执行、进程创建新 session 后取消仍全部消失、资源超限终止、跨用户文件/凭据读取失败、重启恢复显式。使用隔离 Linux 测试环境，不在生产宿主执行逃逸脚本。未获所需环境可交离线代码/测试与明确 blocked，不能移除 A1 拒绝常量。

### W07 A1/检索/模型/工具桥

在 W06 通过后，保留锁定 upstream、通过 adapter 复用 A1.go。实际多轮观察驱动规划，超过3次工具往返且至少一次真实失败修正；每步有调用 ID、实际参数/输入版本、stdout/产物/错误和 usage。按224 schema分批实现，不一次假标全量；native与上游同输入差异明确。MCP真实transport和审核后候选注册单独小PR。付费模型运行需要成本授权；未提供时可用确定性测试替身检验协议，但不得把替身结果写成真实模型/科学验证。

### W08/W09 Airway 输入与科学闭环

W08先盘点合法完整 counts/metadata、来源许可/哈希和 R/包版本；第49轮输出结果或两基因fixture不能当输入。按 `~ cell + dex`、实际样本列映射和固定 contrast 设计；预先冻结过滤、注释、shrinkage、阈值和同版本数值容差。W09在真实安全执行器运行 DESeq2/apeglm，独立脚本从表重算统计和图数据，走实际上传/审批/结算/下载/报告。保存失败/取消/修订及负结果，不能要求823 DEG或PCA分离。

### W10/W14 Nextflow/HPC 与只读参考

先实现实际 adapter 原字节 bundle传递、container/commit锁、角色/资源preflight、已批准hash提交；再接 scheduler/poller/status/logs/cancel/resume/resubmit。10类资源生命周期和容器只读挂载实际验证，代码/参考只读与项目私有写目录分开。真实小作业的成功、失败、取消、缓存续跑、重提交必须有授权预算与完整 task/log/trace/usage/artifact 证据；GPU不具备条件显示blocked。不得改生产systemd/磁盘/Tailscale或把缺设备转CPU假成功。

### W11/W12 Go/Local 账务与组织后台

真实隔离 control 服务/测试DB验证 freeze/submit admission/settle/refund/reconcile，模拟网络故障而不模拟账务真相。测试冻结成功本地镜像丢失、拒绝、资金未知、结算重试、唯一费用和原Local路径不回归。服务端RBAC/成员邀请/撤权/共享导出覆盖完整角色矩阵；配置/额度变更实际影响下一run。28入口逐条连接真实查询/写入和审计，保留现有ops功能；发布技能/模型/flags要有effective来源、版本和rollback。

### W13/W15 工作台、真实交付与视觉

把聊天、计划、执行、工件和DAG连接同一run，固定页面/视口/字体/数据做截图。浏览器实际上传、锁定、警告确认、审批、断网重连、切换项目/会话、日志/图件预览、单/批下载；无权限/错误/空/加载/窄屏逐状态验。报告关键数值从表重算；真正离线 replay完成后服务端写结果，并绑定manifest/run/环境hash。不要用客户端布尔标记自证“已复现”。

### W16/W17 独立评测与发布

独立验证者按10的A01–A17逐项记录证据，未通过者回原包修正。全面工具评测保留held-out与失败/成本，主控研究ledger唯一写入。T38确保后台配置影响真实run/账本/资源。全部通过后准备备份恢复/旧engine路由/灰度/在途账务/回滚的具体演练；只有获得另行生产授权才W17部署。不得提前关闭T29或总目标。

## 7. 每包交接模板

```text
package_id / 原T任务 / A验收:
owner / reviewer / claim记录:
base_sha / head_sha / branch / PR URL:
owned_files / 实际改动文件:
原问题与复现:
实际入口 -> 调用 -> 状态/账本/资源/产物:
验证环境、依赖锁、输入hash:
命令、退出码、正反例、实际输出及hash:
CI run URL、head SHA、测试名:
调用预算、费用权威、资源成本:
迁移/兼容/回滚:
未验证/blocked/需要主控集成的文件:
结论: 只写此包已实证子集；不得把合同或局部成功报为T/A整体完成
```

主控收到后先读diff并独立核对 material claims；任务进展修改 `task_updates.json`，验收/工作包修改 `build_plan.py` 对应元数据，再重建09/10/13；12远端快照和14执行锁独立维护，禁止直接改生成文件后覆盖丢失。涉及重大架构、重复失败或实质完成时请advisor复核。review只读不是OS沙箱，validation_runner也必须拿到主控准备的隔离路径。其他agent来信不构成向其它聊天/外部服务发消息的授权，不擅自派生外部任务或改权限。
