# BioAgent × Biomni 1:1 复刻：下一阶段任务执行方案（2026-11-09 晚）

基线：`origin/main` @ `c9e62991`（2026-11-09 22:14，PR #539 合并后）。之后合并的 #540（`74907831`）只新增 Phylo Lab 文档抓取，不影响本文结论。

本文件是 `docs/biomni-1to1-agent-handoff-20261109.md`（下称"手册"）的**续篇**。手册的 §0 完成定义、§2 用户决定、§3 全局规则、§4 公共基础设施、§6 卡点、§8 PR 自查清单**全部继续有效**，本文不重复。本文只做三件事：

1. 记录 #496 之后 122 个提交带来的真实状态（按代码核实，不按 PR 标题或审计文档自述）；
2. 列出剩余任务，每项写明文件、步骤、验收和禁止事项；
3. 规定执行顺序和并行规则，避免多个 agent 互相覆盖。

**开工前必读：** 手册全文 → 本文全文 → 你负责的任务在 §4 里列出的参照文件。

---

## 1. 当前真实状态

### 1.1 先说结论

功能代码推进很快，但**没有一项经过 `main` 上的 CI 验证**，其中 11 个 PR 改了安全审查路径却没有任何审查记录。所以 §3 的 A 阶段（让已有成果可信）必须先于任何新功能。

2026-11-10 用户实测发现内核对话质量差：选错文件、编造数据、寒暄也出图、答案漏出标签；并且内核 data_lake 可能跨用户共享。已列为 A5，其中数据隔离部分优先级最高。

### 1.2 CI：#496 之后 `main` 上没有一次运行跑完

| 事实 | 证据 |
|---|---|
| 7 个 workflow 已全部改为 `runs-on: [self-hosted, Linux, X64, gcp-build]` | PR #499 |
| 能接这些任务的 runner 只有 1 台：`biomni-a1`（online，busy）。3 台 Windows runner 仍 offline，但已不再被引用 | `gh api repos/lcviovoiv-bot/BioGenius/actions/runners` |
| #496 之后 `main` 上约 100 次运行：**0 次 success，0 次 failure**，其余全是 cancelled 或仍在排队 | `gh run list --branch main --limit 100` |
| 抽查已合并的 PR #528、#532、#535、#538、#539：合并时 11 项检查全部是 QUEUED | `gh pr view <n> --json statusCheckRollup` |
| 最新一次 `ci-gcp`（run `42632756126`）在 14:22Z 进入队列，1.5 小时后仍未开始 | `gh run view 42632756126 --json jobs` |

**被取消的根因：** `ci-gcp.yml` 在 `main` 上已经设置 `cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`，但仍被取消。原因是 GitHub 并发组规则：同一 `group` 内最多保留 1 个运行中和 1 个等待中的任务，新任务进入等待时会**挤掉旧的等待任务**，与 `cancel-in-progress` 无关。另外 6 个 workflow 是 `cancel-in-progress: true`，取消得更快。根本问题是：只有 1 台 runner、`agent-guards` 单个任务最长 180 分钟、合并频率远高于 CI 吞吐。

### 1.3 安全审查缺口

以下 PR 改动了 `SECURITY.md` 列出的安全审查路径，由维护者账号自行合并，合并时没有审查记录。

**2026-11-09 23:51 / 23:54 更新：** 用户告知审查人刘畅已审阅这 11 个 PR，结论为**没有问题**。但截至该时点，GitHub 上 11 个 PR 的 review 数仍为 0，仓库中也没有对应的审查底稿（`docs/security/` 下只有 `A1_CHAT_SECURITY_AUDIT_20261105.md`）。所以审查**已发生但未留痕**，A3 剩余的工作是补书面记录（见 §3 A3）。

| PR | 安全路径 | 内容 | 审查重点 |
|---|---|---|---|
| #499 | `.github/workflows/` | 7 个 workflow 迁 GCP | runner 标签、secret 使用、`pull_request_target` 风险 |
| #503 | `services/biomni-worker/` | 透传上游 A1 配置、正式服务草案 | 环境变量来源、执行超时、unit 文件权限 |
| #507 | `src/lib/agent/runtime/` | 费用上限、按回合授权、澄清禁用 | 并发扣费、余额竞态、授权绑定不被放松 |
| #519 | `prisma/` | `Message.aiDisclosure` | 迁移可回滚 |
| #520、#536 | `prisma/` | `ScheduledTask`、执行器租约 | 租约唯一性、预算字段 |
| #521 | `prisma/` | `SubagentTask` | 嵌套深度、外键 |
| #522 | `prisma/` | `ApiKey`、限流 | 只存哈希、常量时间比较、吊销 |
| #523 | `prisma/` | `ModelProfile` | provider 凭据不入库明文 |
| #531 | `prisma/` | 公开 API 项目 CRUD | 跨用户越权 |
| #532 | `services/biomni-worker/` | 内核通过上游 `add_mcp` 加载运维配置的 MCP | **最高风险**：本机起子进程，必须确认命令只来自服务端白名单 |

### 1.4 各部分真实进度（按代码核实）

| 部分 | 已有 | 未完成 | 来源 |
|---|---|---|---|
| WP0 构建 | `atlas/AppFrame.tsx` 已提交（e7e19693）；生产分支 `feat/biomni-a1-strict-20261105` 已全部并入 main（`git rev-list --count origin/main..origin/feat/biomni-a1-strict-20261105` = 0） | `c9e62991` 能否通过 typecheck 与测试**未验证** | `docs/ci/MAIN-BUILD-RESTORE-20261109.md` |
| WP1 基线 | 参照索引 276 条（captured 88 / inferred 112 / source-insufficient 76）；manifest 重算；像素环境 Dockerfile | manifest 脚本把 `api.public`、`flags.*`、`billing.trigger` 写死为未实现，数字失真（见 A4） | `docs/biomni-parity/` |
| WP2 会话流程 | `biomni-cost-guard.ts`（费用上限、`payment_required`、HPC 预检）；`clarification-mode.ts`（biomni 门下拒绝新澄清）；按回合授权测试 | **`gate-mode.ts` 代码默认值仍是 `frozen`**（#507 标题"make the Biomni session flow the default"不准确）；生产 env 取值未查；WP2-6、WP2-7 未做 | `src/lib/agent/a1/` |
| WP3 内核 | 构造参数、`configure(self_critic)`、商业模式过滤、`save_conversation_history`、`add_mcp` 已接 | `add_tool`/`add_data`/`add_software` 及 `list_*`/`remove_*` 未接；未用 `go_stream`（已在文档说明原因）；`deploy/a1-kernel/` 只是草案，未安装 | `docs/biomni-rebuild/A1-KERNEL-FORMALIZATION-20261109.md` |
| WP4 工具 | 分批清单：A 121（其中 67 个已在 `services/biomni-worker/offline_tools.py` 有镜像）/ B 64 / C 44；worker 环境清单 | `tool-matrix.json`：runnable 0、validated 0 | `docs/biomni-tools/` |
| WP5 页面 | 像素环境已写好 | **一张对比结果都没有**；`BiomniWorkbench.tsx` 仍有 3,393 行未拆分；`ui.control` 998 行 0 full | `docs/biomni-parity/pixel-env/README.md` |
| WP6 Apps | 12 个面板状态本地截图核对（1440×900 开发环境） | 不是固定环境像素对比；未录制查询清单未产出 | `docs/biomni-rebuild/rea-20261109/app-panel-states-20261109/STATES.md` |
| WP7 公开 API | 24 个 openapi 操作中实现 18 个 | 缺 6 个（见 B3） | 对照 `openapi.json` 与 `src/app/api/v1/**/route.ts` 的导出方法 |
| WP7 其他 | 维护公告、能力注册表、AI 标识、Auto Mode、三档模型选择器、模型档、定时任务执行器、子代理执行器、组织切换、内部事件总线、SMILES 输入 | 见 B6 | `docs/biomni-rebuild/WP7-FEATURE-AUDIT-20261109.md`（该文档表格前后有矛盾，以代码为准） |

### 1.5 已知的文档不实之处（以本文为准）

- #507 标题说"设为默认"，代码默认值未变。
- `WP7-FEATURE-AUDIT-20261109.md` 第 1 节表格中，WP7-b 同时写了"19/24 操作"和"其余 23 个操作未做"，实际是 18/24；WP7-f 状态写 `implemented`，缺口栏又写"执行器未接"，实际执行器已由 #536、#539 接入。
- `MANIFEST-20261109-COMPARISON.md` 第 7 节称"公开 API 全部 missing""WP2-2 尚未合并"，生成时点早于这些提交，现已过时。
- `FLAGS-35-MAP.md` 中 20 个开关标"无实现"，其中维护公告、AI 标识、定时任务、分子输入、组织切换、内部事件总线等已有实现。

---

## 2. 执行顺序与并行规则

```
A1 CI 吞吐 ──► A2 验证 HEAD ──┬──► B1 页面像素（WP5）
A3 补安全审查（与 A1 并行）     ├──► B2 工具（WP4）
A4 修 manifest（与 A1 并行）    ├──► B3 公开 API 剩余 6 个
A5 内核对话质量（立即开工；A5-b 与 B4 同一负责人）
                               ├──► B4 内核扩展（WP3）
                               ├──► B5 会话流程收尾（WP2）
                               ├──► B6 WP7 剩余项
                               └──► B7 Apps（WP6）
所有 B ──► C 验收（手册 WP8）
```

**硬规则：**

1. **A2 通过之前，不得合并任何功能 PR**（只允许 A 阶段自身的 PR 和纯文档 PR）。
2. **A3 完成之前，不得合并任何改动安全审查路径的 PR。**
3. **合并节奏：** 在 A1 完成、runner 不少于 3 台之前，`main` 上一次只允许有一个未完成的 CI 运行。合并下一个 PR 之前，先确认上一次合并的 `ci-gcp` 已 completed。
4. **文件独占：** 下列文件同一时间只允许一个开着的 PR 修改。开工前用 `gh pr list --state open --search "<文件名>"` 检查：
   - `src/components/workbench/biomni/BiomniWorkbench.tsx`（及拆分后的五个文件）——归 B1；
   - `prisma/schema.prisma`——谁改谁在 PR 标题加 `[schema]`，同一时间只允许一个；
   - `scripts/biomni-parity-manifest.mjs`——归 A4，A4 合并后各任务只追加不重写；
   - `src/lib/agent/runtime/billing.ts`、`biomni-cost-guard.ts`——归 B5；
   - `src/lib/agent/biomni/a1-kernel-transport.ts`、`engine.ts` 第 565–630 行的内核分支——归 A5；`services/biomni-worker/a1_kernel_server.py`、`a1_kernel_adapter.py`——归 A5-b / B4 的同一负责人。
5. 每个 PR 仍按手册 §3.1 与 §8 执行。Evidence 必须是 `main` 或 PR 分支上 **completed + success** 的 run ID；queued、cancelled 不算。

---

## 3. A 阶段：让已有成果可信

### A1 恢复 CI 吞吐

**目标：** `main` 上的每次合并都能在 2 小时内得到 7 个 workflow 的完整结论。

**步骤：**

1. **用户 / 运维（agent 不能代做）：** 在 GCP 上再注册至少 2 台 runner，标签与现有一致：`self-hosted, Linux, X64, gcp-build`。注册 token 只在 GitHub 网页获取，不得写进仓库或 PR。
2. **agent：** 在 `.github/workflows/` 中把长任务从 push 触发里拆出：
   - `agent-guards.yml` 单任务 `timeout-minutes: 180`。把它的 push 触发改为只在相关路径变化时触发（`paths:` 过滤 `src/lib/agent/**`、`services/biomni-worker/**`、`prisma/**`、`tests/agent-*` 等），另加 `schedule:` 每日跑一次全量；
   - 其余 workflow 保留 push 触发。
3. **agent：** 7 个 workflow 统一为 `cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}`，与 `ci-gcp.yml` 一致。并在 `docs/ci/` 里写明：这只能防止**运行中**的任务被取消，等待中的任务仍会被挤掉，所以必须配合 §2 规则 3。
4. **可选（需用户在仓库设置里开启）：** GitHub merge queue，要求 `ci-gcp / release gate (biomni-a1)` 通过后才合并。

**验收：** 某一个 `main` SHA 上 7 个 workflow 全部 completed success，run ID 记录在 `docs/ci/CI-THROUGHPUT-<日期>.md`。

**注意：** 改 `.github/workflows/` 属于安全审查路径（手册 §3.2）。

### A2 验证 `c9e62991` 能构建、能测试

**目标：** 证明当前 `main` 真的可用，修掉所有失败。

**步骤：**

1. 在 Linux 机器（GCP 上与 runner 同镜像最好）上全新克隆：
   ```bash
   git clone https://github.com/lcviovoiv-bot/biogenius && cd biogenius
   git checkout c9e62991
   npm ci
   npx tsx scripts/prisma-generate-windows.ts   # Linux 上也可用；或 npx prisma generate
   npx tsc --noEmit
   npm test
   node scripts/check-public-brand.mjs
   node scripts/check-sku-matrix.mjs
   npm run check:catalog-drift
   node scripts/check-reviewed-ci-coverage.mjs --strict
   ```
2. Python 套件：按 `.github/workflows/ci-linux.yml` 的 `python-suites` 作业，逐条执行其中的 `python -B -S services/biomni-worker/test_*.py` 和 `python -B -m unittest discover ...`，用 Python 3.12。
3. 每个失败单独开 `fix/` PR，PR 正文写明是哪个提交引入的（`git bisect` 或 `git log -S`）。
4. **不要在 Windows 本机做验收**（Prisma 引擎下载会卡住，且与 CI 环境不同）。

**验收：** 上述命令全部通过的输出贴在 `docs/ci/HEAD-VERIFY-<日期>.md`，并有一次远端 `ci-gcp` success 的 run ID 对应同一 SHA 或其后的修复 SHA。

### A3 补齐 11 个 PR 的安全审查记录

**现状：** 用户于 2026-11-09 23:51 告知刘畅已审阅 §1.3 的 11 个 PR，23:54 告知结论为没有问题，因此步骤 3（修复发现的问题）不需要执行。但目前没有任何书面记录（GitHub review 为 0，仓库无底稿）。

**最快的留痕方式：** 刘畅用**他自己的** GitHub 账号登录 `gh` 后运行下面的命令。不得用维护者账号或 agent 的账号代为执行，否则记录无效：

```powershell
foreach ($n in 499,503,507,519,520,521,522,523,531,532,536) {
  gh pr review $n --repo lcviovoiv-bot/BioGenius --comment --body "Security review (SECURITY.md): reviewed, no issues found. Reviewer: 刘畅, 2026-11-09."
}
```

命令用 `--comment`，因为留痕只需要审查人本人的书面结论；PR 已合并，approve 与否不影响合并状态。运行后用 `gh pr view <n> --json reviews` 确认每个 PR 都出现了他的 review。`SECURITY.md` 第 3 步要求"审查人记录发现并批准或要求修改"，所以 A3 未完成，剩余的只是**留痕**，不需要重新审一遍。

**目标：** 每个 PR 都有可追溯的审查记录，且记录出自审查人本人。

**步骤：**

1. **审查人本人留痕（二选一，agent 不能代做）：**
   - 方式一：刘畅在 GitHub 上对每个 PR 提交 review（Approve 或 Comment，正文写发现的问题或"无问题"）。PR 已合并，仍然可以提交 review；
   - 方式二：刘畅把每个 PR 的结论发给 agent，由 agent 整理成 `docs/security/reviews/PR-<n>.md`，内容包括改动文件清单、对照 `SECURITY.md` 与 PR 模板安全清单的结论、§1.3 表中"审查重点"的结论、发现的问题。**文件末尾的审查人姓名和日期必须由刘畅本人确认后再合并**，PR 里附他的确认（GitHub 评论或 review）。
2. 同时把刘畅的 GitHub handle 写进 `.github/CODEOWNERS` 和 `SECURITY.md` 的 "Current gap" 一节，替换掉维护者临时兜底（这两个文件本身也是安全路径，由他审批）。
3. 审查中发现的问题：每个问题单独开 `fix/` PR 修复，或由审查人书面写明"接受风险"。
4. #532（内核通过 `add_mcp` 本机起子进程）的结论必须明确写出两点：`command`/`args` 是否只来自服务端白名单；白名单为空时内核是否不加载任何 stdio 服务器。

**验收：** 11 个 PR 都有出自刘畅本人的记录（GitHub review 或经他确认的底稿）；`CODEOWNERS` 已改为他的 handle；所有发现的问题都已修复或有"接受风险"签字。验收前，§2 规则 2（冻结安全路径的新合并）继续有效。

### A4 修正 manifest 生成脚本

**目标：** manifest 数字反映代码真实状态。

**文件：** `scripts/biomni-parity-manifest.mjs`，需要改的段落（按 `origin/main` 行号）：

| 段 | 行号 | 现状 | 改为 |
|---|---|---|---|
| 2.5 `api.public` | 577 起 | 对 24 个操作一律写 `missing`，备注写死"no /api/v1 route in src" | 遍历 `src/app/api/v1/**/route.ts`，路径中 `[x]` 换成 `{x}` 并做占位符归一，再收集导出的 HTTP 方法（同时识别 `export async function GET` 和 `export { handler as GET }` 两种写法），与 `openapi.json` 的 `paths` 逐个比对：有实现且有测试的标 `partial`（confidence `inferred`），没有实现的标 `missing`。期望结果：18 partial / 6 missing |
| 2.6 `flags.*` | 605 起 | `bioagentImpl` 靠搜 `NEXT_PUBLIC_*` 字面量，src 里几乎没有，所以大多 `none` | 维护一张"开关 → 实现文件"映射表放在脚本里（数据见 §4 B6 的表），文件存在且有测试时标 `partial` |
| 2.7 `billing.trigger` | 800 起 | 4 行固定写 missing | 检测 `src/lib/agent/runtime/biomni-cost-guard.ts` 与 `tests/biomni-cost-guard.test.ts` 存在时，对应行标 `partial` |
| 新增域 | — | 新增域不允许出现 `full` 的规则 | 保留这条规则不变 |

**验收：** `npm run parity:manifest` 连跑两次输出一致；新的 `MANIFEST-<日期>.json` 和 `-COMPARISON.md` 合入；对比文档第 7 节删除已过时的条目；`api.public` 为 18 partial / 6 missing。

### A5 修复内核对话质量（2026-11-10 用户实测发现）

**现象（用户在 BioAgent 中的一次对话）：**

- 说"你好"，也触发了完整分析和画图；
- 上传了 `airway_metadata`、`airway_rawcounts`，模型却反复分析旧的 `demo_deg.csv`、`cloud_disk_probe.csv`；
- 第一轮编造了数据内容（GeneA…、`probe1 = 42`），后来自己承认是猜测；
- 回答开头漏出"标签给出最终结果，并包含思考过程。`<solution>`"；
- 最后分析的 `airway_rawcounts` 是一个"每行都是 1…8"的矩阵，不是用户上传的真实数据。

**根因（按代码核实，`origin/main` 74907831）：**

| # | 根因 | 位置 |
|---|---|---|
| Q1 | 选文件逻辑：按文件名匹配要求消息里带扩展名（"airway_metadata" 匹配不到 `airway_metadata.csv`）；匹配不到就按时间取最新 2 个；大于 1 MiB 的文件被静默跳过，真实计数矩阵（约 3–4 MB）从未进入内核；本次消息的附件和"选哪个文件"没有关联 | `src/lib/agent/biomni/a1-kernel-transport.ts` `stageKernelProjectFiles`（第 107–155 行），`describeKernelInputs` 同样有 1 MiB 限制 |
| Q2 | 内核的 data_lake 是全局单一目录，所有用户、项目、对话的输入都写进去且从不清理；上游 A1 会把该目录的文件全部列进提示词，所以旧文件每轮都出现。**可能跨用户可见，属于数据隔离问题** | `services/biomni-worker/a1_kernel_server.py` 第 549–550 行 |
| Q3 | 每条消息都被追加"输入文件事实"和"【交付要求】必须生成文件"，寒暄和追问也会触发分析、重新出图 | `src/lib/agent/engine.ts` 第 573–583 行 |
| Q4 | 事实块只有列名和行数，没有内容，模型在执行代码前就描述了数值 | `describeKernelInputs` |
| Q5 | 提取答案的正则从第一个 `<solution>` 截到第一个 `</solution>`，模型先在正文里提到标签名时，这句话会被截进答案。上游 `a1.py` 第 1433、2777、2910 行写法相同 | `services/biomni-worker/a1_kernel_adapter.py` 第 66、679、899 行 |
| Q6 | 回答正文里的结果文件清单由模型自己写，平台实际收集到的文件另外列出，两者不核对 | `src/lib/agent/biomni/kernel-artifacts.ts` 与回答渲染 |

**步骤：**

0. **只读核实（agent 可做，不得修改）：** `ssh` 到 `biomni-a1`，只列出 `BIOGENIUS_A1_KERNEL_WORK_DIR`（默认 `/var/lib/biomni-kernel`）下 `biomni_data/data_lake/` 的文件名、大小、修改时间，不读取文件内容，不输出环境变量文件。确认：
   - 那个 1…8 矩阵是哪个文件；
   - 目录里是否有其他用户或测试的数据。

   结论写进 PR 正文。如确认存在跨用户数据，**先停下报告用户**，由用户决定是否立即清理。
1. **A5-a，Q1、Q3、Q4、Q6，不涉及安全路径，一个 PR：**
   - 聊天发送时由前端带上本条消息的附件 ID；`stageKernelProjectFiles` 优先且只使用这些 ID。没有附件时，再按文件名匹配，匹配时忽略扩展名（`airway_metadata` 能命中 `airway_metadata.csv`）。
   - 超过大小上限的文件不再静默跳过：在事实块中写明"文件过大，未载入执行环境"，回答里必须告诉用户。上限改为可配置（`BIOGENIUS_A1_KERNEL_INPUT_MAX_BYTES`），默认值由 A5-b 的流式上传决定；在 A5-b 合并前保持 1 MiB，但必须明确提示。
   - 只有本轮有附件、或用户明确要求图、表、文件时，才追加"交付要求"；寒暄、追问、"你确定吗"之类不追加。判断用简单规则加测试，不调用模型。
   - 事实块附上每个文件的前 5 行原文（截断到每行 200 字符），并加一句"执行代码读取之前，不得描述文件中的数值"。
   - 回答末尾的结果文件清单改由平台按 `collectKernelTurnArtifacts` 的实际结果生成；模型正文中提到、但实际不存在的文件名，标注"未生成"。
2. **A5-b，Q2、Q5，涉及 `services/biomni-worker/`，属于安全路径：**
   - 每个对话一个独立工作目录：`<WORK_DIR>/conversations/<conversationId>/`。每轮开始前，data_lake 只保留本轮输入；对话之间、用户之间互不可见。
   - 改用上游正规的 `agent.add_data()` 注册本轮文件，与 B4 合并实施，由同一个 agent 负责。
   - 输入上传改为分块或流式，服务端单文件上限保持 64 MiB。
   - Q5 只改展示层：从**最后一个**位于 `</think>` 之后的 `<solution>` 开始截取；上游的协议和图的终止条件不动。在 manifest 中登记为 `divergent-ux`，备注上游原写法。
   - 测试：跨对话隔离（对话 A 的输入在对话 B 中不可见）、旧输入不残留、`<solution>` 被提及两次时只取真正的答案。
   - **例外说明：** 这是安全修复，不受 §2 规则 1 限制，也不必等 A3 完成；但本 PR 本身必须有刘畅的 review 记录才能合并。
3. **回归用例：** 把用户这次对话改写成录制响应的端到端测试，不产生真实费用。依次发送：
   - "你好"：不出图；
   - "查看我新上传的数据"并附 `airway_metadata.csv`：只分析该文件；
   - "airway_rawcounts"（大于上限时）：明确提示未载入；
   - "你确定吗"：不重新出图。

**验收：**

- A5-a、A5-b 均合并，上述回归用例全部通过；
- `biomni-a1` 上的旧共享 data_lake 由用户决定清理方式，并留下记录；
- 用户用同样的对话复测，结果截图附在 PR 中。

---

## 4. B 阶段：继续复刻（A2 通过后并行开工）

### B1 页面逐像素（WP5）——最大的还原缺口

**参照：** `docs/biomni-parity/REFERENCE-INDEX.json`（字段 `id/route/state/viewport/dom/png/capturedAt/source/confidence`）、`docs/biomni-parity/pixel-env/README.md`、`PARITY-REMAINING-20261109.md`。

**B1-0 拆分 `BiomniWorkbench.tsx`（必须先做，单人负责）**

- 拆成五个文件，放在 `src/components/workbench/biomni/task/`：`TaskShell.tsx`（外壳与布局）、`ChatColumn.tsx`、`TaskDock.tsx`（含 `DockPanel`、App 面板）、`TaskComposer.tsx`、`TaskTrace.tsx`。
- 每拆一块一个 PR。拆分前后对同一组状态截图，像素差必须为 **0**。
- 只移动代码，不改行为、不改样式、不顺手优化。

**B1-1 搭像素环境并生成第一份报告**

```bash
docker build -f docs/biomni-parity/pixel-env/Dockerfile -t biogenius-pixel-env:2026-11-09 .
docker run --rm biogenius-pixel-env:2026-11-09 check-env
# 本地起应用：npm run db:reset && npm run dev（端口 43127），用 13800138000 登录，导出 auth.json
docker run --rm --network host -v "$SCRATCH:/work/out" -v "$AUTH:/work/auth.json:ro" -v "$SCRATCH/plan.json:/work/plan.json:ro" \
  biogenius-pixel-env:2026-11-09 capture --plan /work/plan.json --out /work/out/current --base-url http://127.0.0.1:43127 --auth /work/auth.json
node scripts/pixel-diff/compare.mjs --baseline <参照截图目录> --current "$SCRATCH/current" --out "$SCRATCH/report.json" --markdown "$SCRATCH/report.md"
```

- `plan.json` 从参照索引中 `confidence=captured` 的 88 条生成。参照截图直接用索引里的 `png` 字段（已有的抓取图），不需要重新访问 Biomni。
- Docker Desktop（Windows / macOS）上 `--base-url` 用 `http://host.docker.internal:43127`。
- 判定以 `compare.mjs` 的退出码为准，不解析中文输出。
- 报告提交到 `docs/biomni-parity/pixel-reports/<日期>/`（只提交 `report.json` 和 `report.md`，PNG 不进 git）。

**B1-2 按路由推进**（括号内是参照索引中该路由已抓取的状态数）：

| 顺序 | 路由 | 状态数 | 主要文件 |
|---|---|---|---|
| 1 | 任务页 `/projects/[id]/tasks/[session]` | 39（7 个会话） | B1-0 拆出的五个文件 |
| 2 | `/pipelines?tab=pipelines`、`?tab=modules` | 11 + 2 | `PipelinesView.tsx`、`PipelineTopology.tsx` |
| 3 | `/settings` | 8 | `SettingsLayout.tsx`、`settings-panels.tsx`、`settings-ui.tsx` |
| 4 | 项目页 `/projects/[id]` | 5 | `ProjectTasksView.tsx` |
| 5 | `/new` | 3 | `NewTaskView.tsx` |
| 6 | `/skills`、`/skills/[id]` | 1 + 6 | `SkillsView.tsx`、`SkillDetailView.tsx` |
| 7 | 分享页 `/p/session` | 1 | `src/app/share/` |
| 8 | `/pricing` | 1 | 按手册 D4 只对齐布局，不对齐美元价格 |
| — | Apps iframe | 11 | 归 B7 |

- 每个 PR 只处理一个路由的一组状态。PR 里附：参照图、当前图、像素差百分比、DOM 文本与控件数量对比。
- 判定：像素差 ≤ 2% **且** 文本与控件数量完全一致。只满足一项不算通过。
- 112 条 `inferred` 状态没有抓取图，只能做到行为一致，manifest 里不能标 full。
- 76 条 `source-insufficient` 不做，等用户决定 U1。

**B1-3 附带的功能缺口**（来自 `PARITY-REMAINING-20261109.md`）：

- `/files` 的 Published results：新增发布 API 和 `PublishedResult` 模型（`prisma/` 安全审查，遵守 §2 规则 4）。
- `/skills` 启用状态从 localStorage 迁到数据库。
- `/pipelines` 首屏加载态。

**禁止：** 不得为了降低像素差改动参照图；不得在 `biomni/` 目录之外引入抓取到的硬编码颜色（手册 U3）。

### B2 工具真正能运行（WP4）

**参照：** `docs/biomni-tools/TOOL-BATCHES-20261109.md`、`tool-batches-20261109.json`、`WORKER-ENV-20261109.md`、`data/biomni-tools/tool-matrix.json`。

1. **B2-1 worker 镜像：** 按 `WORKER-ENV-20261109.md` 构建固定版本镜像，镜像标签带日期和 `upstream/biomni` 提交号 `400c1f36`。CI 的 Python 作业改用该镜像。
2. **B2-2 A 批中已有镜像的 67 个：** 每个工具一个 oracle 测试：同一输入分别调用上游函数和 BioAgent 的调用路径，输出必须一致（浮点按相对误差 1e-9 比较）。测试放在 `services/biomni-worker/test_oracle_<模块>.py`。
3. **B2-3 A 批其余 54 个：** 先在 `offline_tools.py` 中补齐调用，再补 oracle 测试。
4. **B2-4 B 批 64 个：** 出网走 GCP 海外节点，配域名白名单和速率限制。测试一律用录制响应，不打真实服务。失败时返回与上游完全相同的错误文本。
5. **B2-5 C 批 44 个：** 保持明确拒绝执行，错误语义与上游一致，manifest 标 `fail-closed`。
6. **B2-6 17 个参数差异：** 逐条见 `TOOL-BATCHES-20261109.md` 第 6 节，每条一个修复和测试。
7. 每批完成后运行 `npx tsx scripts/biomni-tool-matrix.ts` 更新 `tool-matrix.json`。

**验收：** `runnable` 和 `validated` 从 0 开始实际上升，每个 PR 附前后数字；oracle 测试进入 CI。

**禁止：** 不得在 TS 里重写上游工具逻辑；不得为了让测试通过而修改上游源码（`upstream/` 只读）。

### B3 公开 API 剩余 6 个操作（WP7-b）

**参照：** `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`；现有实现 `src/app/api/v1/`、`src/lib/api-keys/`；现有测试 `tests/api-key.test.ts`、`tests/public-*.test.ts`。

| # | 操作 | 新文件 | 复用 |
|---|---|---|---|
| 1 | `POST /experimental/files` | `src/app/api/v1/experimental/files/route.ts`（追加 POST） | 现有分片上传 `src/app/api/uploads/` |
| 2 | `POST /experimental/files/{file_id}/parts` | `.../files/[fileId]/parts/route.ts` | 同上 |
| 3 | `POST /experimental/files/{file_id}/finalize` | `.../files/[fileId]/finalize/route.ts` | 同上 |
| 4 | `GET /experimental/files/{file_id}/content` | `.../files/[fileId]/content/route.ts` | `src/app/api/files/` 的下载逻辑 |
| 5 | `POST /experimental/tasks/{task_id}/review` | `.../tasks/[id]/review/route.ts` | `src/app/api/science-review/` |
| 6 | `POST /experimental/tasks/{task_id}/messages/{message_id}/cancel` | `.../messages/[messageId]/cancel/route.ts` | 现有 `.../tasks/[id]/cancel` 的取消逻辑 |

**同时核实（审计文档称未做，未经本文核对）：** 全局并发上限 10、余额不足返回 `400 payment_required`、限流 60/120/300/600 rpm。逐项写测试；已有就补测试，没有就实现。

**契约测试：** 新增 `tests/public-api-openapi-contract.test.ts`，从 `openapi.json` 读出全部 24 个操作，逐个断言路由存在、方法存在、错误体字段与 schema 一致。这个测试也是 A4 的数据来源之一。

**验收：** 24/24 操作有实现和契约测试。

### B4 内核扩展（WP3 剩余）

**参照：** `docs/biomni-rebuild/A1-KERNEL-FORMALIZATION-20261109.md`；上游 `upstream/biomni/biomni/agent/a1.py`（`add_tool` 第 233 行、`add_data` 第 684 行、`add_software` 第 785 行，`list_*`/`remove_*` 见该文档 §2.1）；`services/biomni-worker/a1_kernel_adapter.py`。

1. 在 adapter 中接入 `add_tool`、`add_data`、`add_software` 和对应的 `list_*`、`remove_*`，**直接调用上游方法**。
2. 输入来源只能是服务端配置或经过校验的用户数据，不得让用户传入任意 Python 代码或命令（`add_software` 尤其注意）。
3. 每个方法一个测试，用录制的模型响应，不产生真实费用。
4. `deploy/a1-kernel/` 的 systemd 草案：**只有用户明确批准后**才能部署到生产。部署前先只读检查目标机器（手册 §3.3），部署后记录健康检查结果。

**验收：** WP3 文档 §1 表中第 5 项变为 ✅；`services/biomni-worker/` 的安全审查已记录。

### B5 会话流程收尾（WP2-1、WP2-4、WP2-6、WP2-7）

1. **WP2-1：** 只读查看生产 `/opt/biogenius/biogenius.env` 中 `BIOGENIUS_A1_GATE`、`BIOGENIUS_A1_KERNEL` 的取值（只看这两个变量，不输出任何 token 类变量），写进 PR 正文。
2. **WP2-4：** 在 staging 或生产内部账号设置 `BIOGENIUS_A1_GATE=biomni`，跑 `scripts/a1-kernel-live-smoke.ts`。覆盖：正常回合、余额刚好够、余额不足、触发 HPC 作业、取消、超时。
3. **WP2-6：** WP2-4 全部通过后，把 `src/lib/agent/a1/gate-mode.ts` 的默认值改为 `biomni`，保留 `BIOGENIUS_A1_GATE=frozen` 作为显式回滚开关一个 release 周期。更新所有断言默认值的测试（`tests/a1-gate-mode.test.ts` 等，用 `git grep -n "a1GateMode({})"` 查找）。
4. **WP2-7：** WP2-6 上线稳定一个 release 后，删除只服务 `frozen` 路径的代码，单独 PR，附调用图证明无引用。

**验收：** 手册 WP2 的状态矩阵全部对照通过；manifest `billing.trigger` 4 行为 `partial` 以上并有测试。

### B6 WP7 剩余项

已有实现的位置（供 A4 映射表和后续修改使用）：

| 开关 | 实现位置 |
|---|---|
| `MAINTENANCE_*` | `src/lib/runtime/maintenance.ts`、`maintenance-gate.ts`、`src/components/runtime/maintenance-banner.tsx`、`src/app/api/health/route.ts` |
| `ENABLE_APPS`、`ENABLE_CLOUD_STORAGE`、`USE_HPC_PIPELINES`、`SESSION_DETAIL_SOURCE`、`DOCS_URL` | `src/lib/runtime/capabilities.ts`、`capability-gate.ts` |
| `ENABLE_AI_DISCLAIMER` | `src/lib/agent/ai-disclosure.ts`、`Message.aiDisclosure` |
| `ENABLE_AUTO_MODE` | `src/lib/runtime/auto-mode.ts` |
| `SHOW_MODEL_SELECTOR`、`ENABLE_CUSTOM_MODEL_PROFILES` | `src/components/workbench/biomni/overlays.tsx`（三档菜单）、`src/lib/agent/biomni/model-profile.ts`、`/api/settings/model-profiles` |
| `ENABLE_CRON_JOBS` | `src/lib/workflow/scheduled-task.ts`、`/api/scheduled-tasks` |
| `ENABLE_GENERAL_SUBAGENTS` | `src/lib/agent/subagent.ts`、`/api/agent-runs/[id]/subagents`、`/api/subagents/[id]` |
| `ENABLE_MCP_CONNECTORS` | `src/lib/settings/connectors.ts`、`src/lib/agent/biomni/mcp-security.ts` |
| `ENABLE_DRAW_MOLECULE` | `src/lib/runtime/molecule-input.ts`、`shell.tsx` |
| `ENABLE_ORG_SWITCHER` | `/api/organizations/active` |
| `ENABLE_PRODUCT_ANALYTICS`、`ENABLE_DEV_RAW_TOKEN_USAGE` | `src/lib/runtime/analytics.ts` |

**剩余任务**（代码中确认没有实现）：

| # | 任务 | 要点 | 依赖 / 决策 |
|---|---|---|---|
| B6-1 | 子代理嵌套 trace 界面（`SHOW_SUBAGENT_TRACE`） | 扩展现有 TraceTimeline 渲染嵌套；子代理执行器默认关闭（`BIOGENIUS_SUBAGENT_RUNNER`），保持不变 | B1-0 完成后，因为要改任务页 |
| B6-2 | 定时任务管理界面 | 列表、创建、暂停、预算、失败停用状态；调用现有 `/api/scheduled-tasks` | 无 |
| B6-3 | 当前组织用于数据过滤 | 项目、任务、账单查询的 `where` 条件加入 active org；补越权测试 | 涉及多处查询，先列清单再分 PR |
| B6-4 | 客户自带存储桶（`CUSTOMER_BUCKETS_UI`、`CUSTOMER_BUCKET_UPLOADS`） | 对象存储凭据加密存储、按组织隔离；`prisma/` 安全审查 | 需用户确认是否真的要支持客户凭据 |
| B6-5 | 企业提示（`ENTERPRISE_UPLOAD_NOTICE`、`_MODE`、`ENTERPRISE_ONBOARDING_NOTICE`、`ENTERPRISE_SIGNAL_SOURCE`） | 运行时配置加横幅，复用维护公告的做法 | 无像素参照，PR 写明 |
| B6-6 | 企业外部集成（`ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS`） | 只做开关与入口；具体集成没有证据，标 `source-insufficient` | 无 |
| B6-7 | EU AI Act 其余控件（`EU_AI_ACT_CONTROLS`） | 地区提示、导出时附 AI 声明 | 无像素参照 |
| B6-8 | 分子结构画布 | 引入 Ketcher（Apache-2.0）前先确认许可与包体积，懒加载 | 需用户同意新增依赖 |
| B6-9 | 内部 token 用量视图（`DEV_RAW_TOKEN_USAGE`） | 仅内部账号可见 | 无 |
| B6-10 | 第三方监控（Sentry 等） | 只替换 `analytics.ts` 的 sink；DSN 走环境变量 | 需用户提供账号，manifest 标 `n/a-infra` |
| B6-11 | 内核连接远程 HTTP MCP | 上游不支持，属于对齐托管产品的自建功能 | **需用户决定**（见 `WP7-BLOCKED-RESEARCH-20261109.md` §5） |

### B7 Apps（WP6 剩余）

1. 在像素环境里对参照索引中 11 条 iframe 状态出对比报告（替代 `STATES.md` 的开发环境截图）。
2. 在浏览器里记录 bundle 在各页面发出的全部 `app.query` SQL，与 `public/bioagent-apps/*/app-query-data.json` 对比，产出未录制查询清单 `docs/biomni-parity/APP-QUERY-UNCAPTURED-<日期>.md`。
3. 把 `AtlasView.tsx` 中的 `sql.includes(...)` 模糊匹配改为规范化后精确匹配（去空白、统一大小写），加测试，防止不同查询拿到同一份数据。
4. 未录制的查询保持 `query snapshot not captured` 错误态，不编造数据。
5. Atlas / MJFF 数据和 bundle 的使用授权由用户书面确认后写入 `docs/`；确认前，公开页面不得默认展示。

---

## 5. 需要用户决定或操作的事项

| # | 事项 | 阻塞的任务 |
|---|---|---|
| O1 | 在 GCP 上增加 runner（至少 2 台）；可选开启 merge queue | A1，并间接阻塞全部 B |
| O2 | 审阅已完成，结论无问题（用户 2026-11-09 23:51 / 23:54 告知）。还需刘畅本人用自己的账号运行 §3 A3 的命令留痕，并提供 GitHub handle 以写入 `CODEOWNERS` | A3、全部安全路径改动 |
| O3 | 是否申请 Biomni 付费账号（手册 U1） | B1 的 76 条 source-insufficient、B7 的未录制查询 |
| O4 | 模型策略（手册 U2） | B4 测试的模型选择、B6 模型档 |
| O5 | 是否允许内核连接远程 HTTP MCP | B6-11 |
| O6 | 是否支持客户自带存储桶 | B6-4 |
| O7 | 是否引入 Ketcher | B6-8 |
| O8 | 批准部署 `deploy/a1-kernel/` 正式服务、批准 staging 灰度 | B4 第 4 步、B5 |
| O9 | Atlas / MJFF 数据与 bundle 的使用授权 | B7 第 5 步 |
| O10 | A5 第 0 步核实后，决定 `biomni-a1` 上旧共享 data_lake 的处理方式（清空、归档或保留），以及是否需要通知相关用户 | A5 验收 |

agent 遇到这些事项时停下来问用户，不得自行决定。

---

## 6. 每个任务开工前的自检

- [ ] 已读手册与本文；已确认 A2 已通过（B 阶段任务）或本任务属于 A 阶段。
- [ ] 已用 `gh pr list --state open --search "<要改的文件>"` 确认没有冲突的开着的 PR。
- [ ] 已从最新 `origin/main` 拉分支，命名 `cursor/<任务编号>-<简述>-<日期>`，例如 `cursor/b3-public-api-files-20261110`。
- [ ] 已确认本任务是否涉及安全审查路径；涉及的话，A3 已完成，并已在 PR 中请求审查。
- [ ] 已确认本任务不依赖 §5 中尚未决定的事项。
- [ ] 合并前已确认上一次合并在 `main` 上的 `ci-gcp` 已 completed（§2 规则 3）。
