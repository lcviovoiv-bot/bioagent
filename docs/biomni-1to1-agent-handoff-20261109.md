# BioAgent × Biomni 1:1 复刻：Agent 交接执行手册（2026-11-09）

基线：`main` @ `0c206564`。本文件交给接手的 agent 直接执行。`docs/biomni-1to1-execution-plan-20261109.md`（PR #493）与本文一并保留作为背景，凡是与本文冲突的地方都以本文为准（见 §1.3）；本文保留 `docs/biomni-1to1-master-plan.md` 的 L1–L5 分层定义。

**开工前必读，按顺序：**

1. 本文件全文。
2. `AGENTS.md`（Next 16 有破坏性变更，写代码前先读 `node_modules/next/dist/docs/` 里对应的指南）。
3. `SECURITY.md` 与 `.github/PULL_REQUEST_TEMPLATE.md`。
4. 涉及服务器或生信流程时：`d:\Bioserver\服务器生信分析全流程梳理_20260820.md`。
5. 你负责的工作包在 §5 里列出的"参照"文件。

---

## 0. 完成定义：能做到什么，不能做到什么

"一比一"按三层分别定义。**不要宣称超出本节的完成度。**

| 层 | 可获得的来源 | 完成标准 |
|---|---|---|
| 开源内核 A1 | `upstream/biomni/`，上游 `snap-stanford/Biomni` @ `400c1f366b96a35ca253e13c9b06c5076af41d65`，Apache-2.0 | **逐行使用上游代码**，不改写、不重新实现。同输入、同工具、同模型下，事件结构（think / execute / observation / solution 的顺序和格式）一致。不要求回答逐字一致。 |
| Biomni Lab 前端 | 页面 DOM、截图、26 个压缩 JS，**没有 sourcemap** | 不能做到逐行一致。对每个已抓取的"路由 + 状态"：文本与控件数量完全一致，像素差 ≤ 2%，唯一允许的差异是页面背景（master plan 规定）。 |
| Biomni Lab 后端 | 没有源码，只有 `openapi.json` 和抓到的请求响应 | 不能做到逐行一致。接口契约（路径、方法、字段、状态码、错误体）一致，用契约测试证明。 |
| 没有证据的部分 | 无 | 在 manifest 里标 `source-insufficient`，**不猜，不编，不算完成。** |

硬性禁止：

- 不得把"路由返回 200"或"页面审计 0 缺口"当作完成。进度只认重算后的 manifest（§4.2）和远端 CI 结果。
- 不得伪造数据、后续问题列表、技能正文、下载文件。上游本身是空态的，就保持空态（例如 19 个技能的 "No markdown preview"）。
- 不得把 Biomni / Phylo 的品牌、商标写回界面。保持现有 BioAgent 品牌替换，`public-brand` 门禁必须通过。
- 不得提交任何密钥、token、私钥、凭据文件内容，也不得在命令行参数里传递它们。

---

## 1. 已核实的现状

### 1.1 构建与 CI（阻塞一切后续工作）

| 问题 | 证据 | 根因 |
|---|---|---|
| `main` typecheck 失败 | ci-gcp run `42577913382`：`BiomniWorkbench.tsx(89,26): error TS2307: Cannot find module '@/components/workbench/biomni/atlas/AppFrame'` | 提交 `1dc11be0`（2026-11-08，"inline app panel"）引入了 import，但 `atlas/AppFrame.tsx` 从未提交，git 全历史里都没有 |
| `ci-linux`、`biomni-integration` 6 秒失败 | run `42577913364` 的 annotation | **GitHub 账号付款失败或超出支出上限**，作业没有启动。不是 runner 配置问题 |
| `ci`、`sku-matrix`、`public-brand`、`agent-guards` 排队 40 分钟以上 | `gh api repos/lcviovoiv-bot/BioGenius/actions/runners` | 这些 workflow 要求 `[self-hosted, Windows, X64]`，3 台 Windows runner（`biogenius-win-runner`、`-7`、`-8`）全部 offline。只有 `biomni-a1`（`[self-hosted, linux, gcp-build]`）在线 |

### 1.2 已有、可直接复用的能力（不要重写）

| 能力 | 位置 | 状态 |
|---|---|---|
| Biomni 执行门开关 | `src/lib/agent/a1/gate-mode.ts`：`BIOGENIUS_A1_GATE=biomni`，默认 `frozen` | 已接入 `runtime/billing.ts`（按用量计费）、`runtime/terminal-billing.ts`、`billing/plan-confirm-freeze.ts`、`api/agent-runs/route.ts`、`chat-autostart.ts`（跳过审批自动启动）、`loop-budget.ts`（工具调用上限 500、对话轮数不限）、`a1/tenant-runtime.ts`。测试：`tests/a1-gate-mode.test.ts`、`agent-runs-biomni-gate.test.ts`、`runtime-biomni-usage-funding.test.ts`、`loop-budget-biomni.test.ts`、`settle-usage.test.ts` |
| 上游内核传输 | `src/lib/agent/biomni/a1-kernel-transport.ts`：`BIOGENIUS_A1_KERNEL` 未设置即为开启（`0`/`false`/`off` 关闭），`BIOGENIUS_A1_KERNEL_URL/TOKEN/TIMEOUT_MS`（默认超时 900000 ms）。`BIOGENIUS_AGENT_PROTOCOL` 未设置即为 `biomni-a1` | Python 侧：`services/biomni-worker/a1_kernel_server.py`、`a1_kernel_adapter.py`；部署脚本 `scripts/a1-kernel-proto-deploy.sh`；冒烟 `scripts/a1-kernel-live-smoke.ts`、`a1-kernel-proto-e2e.ts`。内核回合 `totalTokens=0`（不计费） |
| SSE 与 trace | `src/app/api/chat/stream/route.ts`（`a1` 帧）、`traceVersion=1/traceEvents`、legacy `a1Events` 回退 | 有 task10 守卫测试 |
| Atlas/MJFF 上游 bundle | `public/bioagent-apps/atlas/`、`public/bioagent-apps/mjff/`（压缩 JS、CSS、字体、`app-query-data.json`） | `src/components/workbench/biomni/AtlasView.tsx` 中的 `AtlasAppPage` 用 iframe 加载 bundle，父页实现 `phylo-app-request`（`app.query`、`app.getFileUrl`）与 `phylo-app-command`（`app.setViewState`）。提交 `a495f541`、`9cff006d` |
| 原生 Atlas/MJFF 组件 | `atlas/AtlasSurface.tsx`、`MjffSurface.tsx` 等 | 存在，但 `AtlasView` 当前走 iframe 路径 |
| 页面外壳 | `src/components/workbench/biomni/` 下 50 个文件，`BiomniWorkbench.tsx` 42 行 barrel + `task/` 五文件（#565） | rail 60px、sidebar 320px、task 66%/34%（min 250 / 200）、dock 的 compute/notes 默认折叠；值只在 `layout-spec.ts`，由 `tests/biomni-layout-lock.test.ts` 冻结（#569） |
| 参照证据 | 见 §7 | |

### 1.3 PR #493 与旧文档中的错误（以本文为准）

1. PR #493 称 `ci-linux` 6 秒失败"多半是 runner 或 checkout 配置"——实际是 GitHub 付款或支出上限问题（§1.1）。
2. PR #493 称 bundle 在 `public/biomni-apps/`——该目录不存在，实际路径是 `public/bioagent-apps/`。
3. `docs/biomni-parity/USER-DECISIONS-20261106.md` 写"Atlas/MJFF 保持原生，bundle 已 403 失效"——之后的提交 `a495f541`、`9cff006d` 已把 bundle 和数据桥落库，当前代码走 iframe。数据桥只能回答 `app-query-data.json` 里录制过的查询，其他查询返回 `query snapshot not captured`。
4. manifest 数字（1,616 行：full 121 / partial 851 / missing 513 / fail-closed 131）来自 2026-11-05，之后未重算。
5. 工具矩阵 `data/biomni-tools/tool-matrix.json`：229 个，`nativeCallable` 20，`planDraftable` 209，`runnable` 0，`validated` 0，`executionStatus` 中 223 个为 `static_function_present_not_executed`。

---

## 2. 用户已做的决定（2026-11-09）

| # | 决定 | 对执行的含义 |
|---|---|---|
| D1 | **直接改成 Biomni 流程，取消审批** | 新会话不再出现澄清问卷、计划卡、"确认后扣费"。`biomni` 门成为唯一路径。历史会话中的澄清和计划记录以只读方式继续显示。 |
| D2 | **Biomni 独有功能全部纳入复刻** | §5 WP7 的全部子项都要做，包括 35 个构建期开关背后的功能（`docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`）。 |
| D3 | 11-06 已定：17 个 n/a 按现产品保留 | Stripe/订阅 9 页、connectors OAuth、transfer 空态、results_download 历史别名、compute machines 折叠态、MJFF target profile、104/106/108 运行中瞬时态，不作为 parity 缺口。**例外**：D2 要求复刻的功能与 n/a 冲突时，以 D2 为准，需在 PR 里说明。 |
| D4 | 计费保留人民币积分体系、手机号登录 | 不复刻 Biomni 的美元订阅与 Google 登录作为主路径；计费**触发时机**改为 Biomni 式（按回合 / 用量），**币种和渠道**不变。 |

尚未决定、**接手 agent 不得自行决定**，遇到时停下来问用户：

- U1：是否申请 Biomni Pro 付费账号用于补抓写操作和运行中状态。
- U2：模型策略——继续 DeepSeek，还是增加 Claude 兼容 provider 以对齐上游默认 `claude-sonnet-4-5`。
- U3：Biomni 页面里抓取到的硬编码颜色（如 `#F7F6F2`、`#DCDAD1`）与 `AGENTS.md` 的 UI 规范（只用 `globals.css` 语义 token、绿色是唯一强调色）冲突。现有 `src/components/workbench/biomni/` 组件已在用抓取值。**默认做法**：`biomni/` 目录内沿用抓取值，其余目录遵守 `docs/ui-style-guide.md`；若用户另有指示以用户为准。
- U4：GitHub 付款问题与 Windows runner 恢复需要账号所有者操作。

---

## 3. 全局工作规则（每个 agent、每个 PR 都适用）

### 3.1 分支与 PR

- 从最新 `origin/main` 拉分支，命名 `cursor/<wp编号>-<简述>-<日期>`，例如 `cursor/wp0-appframe-20261109`。
- 一个工作包可以拆多个 PR；单个 PR 只做一件事，diff 尽量小于 800 行（不含抓取证据和生成文件）。
- 必须使用 `.github/PULL_REQUEST_TEMPLATE.md`，五个小节都填：Summary / Verification / Security review / Evidence / Not claimed。
- Evidence 只认远端结果：run ID、SHA、日志链接、哈希。**queued、cancelled、只在本地跑过的都不算。**
- 不得直推 `main`，不得强推共享分支，不得修改 git 配置。
- PR #492 标注"不要合并"，不要合并它，也不要往它上面推代码。

### 3.2 需要安全审查的路径

改动以下任意路径的 PR，必须逐项勾选模板里的安全清单，不适用的项写明"不适用"。2026-11-10 起不再要求独立审查人（用户决定，见 `SECURITY.md`）；真实 KMS / broker 接入生产仍须用户书面批准：

`src/lib/agent/runtime/`、`services/biomni-worker/`、`prisma/`、`deploy/broker/`、`.github/workflows/`、`SECURITY.md`、`CODEOWNERS`。

KMS 规则（`SECURITY.md`）：私钥不出 KMS；固定算法；未知 `kid` 与坏签名 fail closed；不得从非对称 KMS 自动回退到 HMAC；controller token 只能来自 Secret Manager 或只读内存文件。

### 3.3 生产与服务器

- 生产 Web：腾讯云 `/opt/biogenius/app`，部署用 `scripts/deploy-next-release.sh <version> <build-id> <sha256> <tgz>`（保留 2 个 release，磁盘不足 1 GiB 时拒绝）。见 `deploy/tencent-cloud/README.md`。
- A1 内核：GCP `a1-kernel-proto.service`。
- `ssh bioserver`：先做只读检查。`/data/projects`、`/scratch`、RAID/LVM、systemd、Tailscale 属于生产敏感，未经用户确认不得写入或重启。
- 不得在未获预算授权的情况下产生真实的模型调用费用或云资源费用（`SECURITY.md`）。

### 3.4 每个 PR 合并前必须本地通过

```bash
npx tsc --noEmit
npm test                                   # tests/*.test.ts，NODE_ENV=test，串行
node scripts/check-public-brand.mjs
node scripts/check-sku-matrix.mjs
npm run check:catalog-drift
node scripts/check-reviewed-ci-coverage.mjs --strict
# 改了 services/biomni-worker/ 时（Python 3.12，与 ci-linux 一致，逐个文件直接运行，不用 pytest）：
python -B -S services/biomni-worker/test_rpc.py
python -B -S services/biomni-worker/test_authorized_data_plane.py
python -B -S services/biomni-worker/test_<你改动相关的模块>.py
python -B -m unittest discover -s tests -p "test_biomni_migration.py" -v
```

完整列表以 `.github/workflows/ci-linux.yml` 的 `python-suites` 作业为准。

UI 改动还要：明暗两套主题各截一张图，附在 PR 里（`AGENTS.md`）。

---

## 4. 公共基础设施（WP1 产出，其他工作包依赖）

### 4.1 参照索引 `docs/biomni-parity/REFERENCE-INDEX.json`

每条记录一个"路由 + 状态"：

```json
{
  "id": "task.streaming",
  "route": "/projects/[id]/tasks/[session]",
  "state": "streaming",
  "viewport": "1680x1050",
  "dom": "docs/biomni-rebuild/.../xxx.html",
  "png": "_ui_capture/pages/xxx.png",
  "capturedAt": "2026-11-08T02:37:24Z",
  "source": "biomni-full-audit-20261107",
  "confidence": "captured | inferred | source-insufficient"
}
```

来源合并：`_ui_capture/`、`docs/biomni-rebuild/biomni-full-audit-20261107/`（含 `site-click-tour-20261108/`）、`biomni-deep-audit-20261108/`、PR #492 分支上的 fullpage 截图、PR #485 分支上的 Atlas/MJFF 抓取。用 `git show <branch>:<path>` 读取开着的 PR 的文件，**不要合并这些 PR**。

### 4.2 manifest 重算

```bash
npm run parity:manifest      # scripts/biomni-parity-manifest.mjs
npx tsx scripts/biomni-tool-matrix.ts
```

产出新的 `docs/biomni-parity/MANIFEST-<日期>.json`，旧文件保留不动。新增域：`trace`、`followups`、`science-review`、`apps.query`、`api.public`、`flags.*`（35 个开关各一行）、`billing.trigger`。每个工作包的 PR 都要附 manifest 前后对比（各状态行数变化）。

### 4.3 截图与像素对比环境

- 视口 1680×1050 和 390 宽两档。
- 固定 Chrome 版本与字体，放在 Docker 镜像里（Windows 本机字体渲染不同，不能作为验收环境）。
- 固定测试账号与种子数据（`npm run db:reset` 后的演示账号 `13800138000`）。
- 判定 = 像素差 ≤ 2% **且** DOM 文本与控件数量完全一致。只满足一项不算通过。
- 现有抓取脚本在 `_ui_capture/*.mjs`（CDP），可复用。

---

## 5. 工作包

依赖关系：

```
WP0 ──► WP1 ──┬─► WP2 ──► WP3 ──► WP4
              ├─► WP5
              ├─► WP6
              └─► WP7（各子项见内部依赖）
所有 WP ──► WP8
```

WP0 完成前，其他工作包只能做调研，不能合并代码。WP1 完成后，WP2、WP5、WP6、WP7 可以并行，由不同 agent 负责。

---

### WP0 恢复可构建、可验证的 main

**目标**：`main` 上 `npx tsc --noEmit` 为 0 错误，7 个 workflow 能跑出真实结论。

**WP0-a 补 `AppFrame.tsx`（agent 可独立完成）**

- 新建 `src/components/workbench/biomni/atlas/AppFrame.tsx`，导出 `AppFrame`。
- 调用方：`BiomniWorkbench.tsx` 第 3147 行，props 为 `appId: AppId`、`tabTitle: string`、`initialBreadcrumb: string`（调用方传 `"index"`）、`onClose: () => void`。
- 实现：复用 `AppPanelChrome`（传 `onClose`，让关闭按钮收起面板而不是跳转），内部放与 `AtlasView.tsx` 中 `AtlasAppPage` 相同的 iframe（`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/index.html`）。面包屑默认取 `APP_META[appId].breadcrumb`。`initialBreadcrumb="index"` 的含义在抓取图 `site-click-tour` 011–013 里核对后再定，核对不了就按 `APP_META` 取值，并在 PR 的 Not claimed 里写明。
- **必须把 `AtlasAppPage` 里的 `message` 监听（数据桥）抽成共享 hook**，例如 `atlas/use-app-bridge.ts`，`AtlasAppPage` 和 `AppFrame` 都调用它。不要复制两份。
- 验收：`npx tsc --noEmit` 0 错误；`npm test` 通过；在本地打开一个含 "Target Atlas" 的会话，右侧面板出现并能关闭，截图附 PR。

**WP0-b 恢复 CI（需要用户操作，agent 负责准备和验证）**

- 用户：在 GitHub Billing & plans 处理付款失败或提高支出上限。
- 用户或运维：让 3 台 Windows runner 上线，或决定迁移。
- agent：评审并推进 PR #486（把 Linux 作业放到 GCP runner）；给 `ci.yml`、`sku-matrix.yml` 增加 Linux 回退，避免 Windows runner 离线时整条门禁卡死。改 `.github/workflows/` 属于安全审查路径（§3.2）。
- 验收：在 `main` 最新提交上，7 个 workflow 全部 completed，结论都是 success。

**WP0-c 分支保护（用户操作）**

- 开启 `main` 分支保护：必需检查至少包含 `ci-gcp / release-gate` 和 `ci-linux`；禁止直推；开启 "Require review from Code Owners"。

---

### WP1 冻结范围与基线

**产出**：§4.1 参照索引、§4.2 新 manifest、§4.3 截图环境（Dockerfile + 脚本 + README）。

**额外任务**：把 35 个开关逐个映射成 manifest 行，字段 `flag`、`group`、`bioagentImpl`（文件路径或 `none`）、`evidence`（抓取路径或 `none`）、`decision`（`replicate` / `n/a`，按 D2 默认 `replicate`；`NEXT_PUBLIC_ENABLE_ANNUAL_BILLING` 按 D4 标 `n/a`；`NEXT_PUBLIC_SENTRY_DSN`、`METICULOUS_RECORDING_TOKEN`、`PYLON_APP_ID`、`VERCEL_ENV` 这类第三方观测配置标 `n/a-infra`）。

**验收**：三个产出都已合入 `main`；manifest 能用一条命令复现，结果与提交的文件一致。

---

### WP2 Biomni 会话流程成为唯一路径（D1）

**这是行为变化最大、风险最高的工作包。必须分 PR、按顺序合并，每一步都能单独回滚。**

**参照**：`docs/biomni-rebuild/biomni-dialogue-flow-20261104.md`、`unified-dialogue-20261027.md`、`strict-a1-plan-20261105.md`、`a1-kernel-production-20261106.md`、上游 `upstream/biomni/biomni/agent/a1.py`。

**步骤（每步一个 PR）：**

1. **WP2-1 只读核查生产当前模式。** 在生产机只读查看 `/opt/biogenius/biogenius.env` 中是否有 `BIOGENIUS_A1_GATE`、`BIOGENIUS_A1_KERNEL`（只看变量名是否存在和取值，不要输出 token 类变量的值）。结果写进 PR 正文。不改任何东西。
2. **WP2-2 费用保护。** 在 `biomni` 门下补齐：
   - 单回合费用上限、单会话费用上限（新增环境变量，默认值写在代码里并有测试）；
   - 余额低于阈值时暂停 A1 循环，返回与 Biomni 一致的"余额不足"错误态文案（参照 openapi 的 `payment_required`，界面文案用中文）；
   - 触发天河 / HPC 作业前做余额预检。
   改动在 `src/lib/agent/runtime/billing.ts`、`terminal-billing.ts`、`settle-usage.ts` 一带，属于安全审查路径。测试覆盖：余额刚好够、不够、并发两回合同时扣、作业中途余额耗尽。
3. **WP2-3 执行授权链改为按回合绑定。** `a1-grant-authority.ts` 第 66 行当前在非 `biomni` 门下要求 `runtime_financial_binding_required`。确认 `biomni` 门下 grant / ticket / 回执绑定到"回合"而不是"已批准计划快照"。不得放松 KMS 规则（§3.2）。安全审查必需。
4. **WP2-4 staging 灰度。** 在 staging（或生产的内部账号）设置 `BIOGENIUS_A1_GATE=biomni`，跑 `scripts/a1-kernel-live-smoke.ts` 和 `tests/agent-runs-biomni-gate.test.ts` 对应场景，记录 run 结果。
5. **WP2-5 前端移除澄清和审批入口。** 新会话不再渲染 `ClarificationQuestionnaire.tsx`、`PlanPane.tsx`、`PlanSummaryList.tsx`、`biomni/plan-cards.tsx`。历史消息里已有的澄清和计划卡改为只读展示（复用 legacy-row 回退逻辑）。`/api/chat`、`/api/chat/stream` 在 `biomni` 门下拒绝新的 `clarification` 提交，返回明确错误码。
6. **WP2-6 翻转默认值。** `gate-mode.ts` 默认值改为 `biomni`，`frozen` 仅作为显式回滚开关保留一个 release 周期。更新所有断言默认值的测试。
7. **WP2-7 删除死代码。** 在 WP2-6 上线稳定一个 release 后，再删除只服务于 `frozen` 路径的代码。单独 PR，附调用图证明无引用。

**任务页状态矩阵**（WP2-5 的验收）：default / streaming / empty / error / aborted / replayed / retry / 余额不足 / 模型不可用（402），逐个对照参照索引截图。

**验收**：manifest 中 `api.sse`、`kernel.a1`、`ui.state`、`billing.trigger` 全部 `full`；captured-airway 回放与普通会话 trace 结构一致（扩展 task10 守卫到所有状态）。

---

### WP3 内核正式化

**参照**：`upstream/biomni/biomni/agent/a1.py`、`upstream/biomni/biomni/config.py`、`services/biomni-worker/a1_kernel_server.py`、`docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md`。

1. 把 `a1-kernel-proto.service` 升为正式服务：systemd unit、健康检查、日志轮转、重启策略、监控（`deploy/` 下新增或更新）。
2. 透传上游配置。**直接调用上游 `A1`，不在 TS 里重写这些逻辑：**
   - 构造参数：`use_tool_retriever`、`timeout_seconds`、`commercial_mode`（`a1.py` 第 62–98 行，缺省值取 `biomni/config.py` 的 `default_config`）；
   - `A1.configure(self_critic=..., test_time_scale_round=...)`：自我评审不是构造参数，要通过 `configure()` 开启；
   - know-how：上游在 `commercial_mode` 下用 `_filter_know_how_for_commercial_mode` 过滤，保持这个行为。
3. 接入上游扩展：`add_tool`、`add_mcp`（WP7-c 依赖）、`add_data`、`add_software`，以及对应的 `list_*` / `remove_*`。
4. 会话导出：上游 `save_conversation_history(filepath, include_images=True, save_pdf=True)`。
5. 流式：上游 `go_stream(prompt)` 是事件来源，SSE 帧由它转换而来，不要另造事件。
6. TS 版 `src/lib/agent/biomni/a1-loop.ts` 冻结为回退，不再新增功能。
7. 模型：配置第二个 provider 做故障切换（具体选型等 U2）；DeepSeek 余额低于阈值时通知运维。

**验收**：同一组提示词，上游原生 `A1` 与 BioAgent 内核输出的事件结构 diff 为 0（写成自动化测试，模型用录制响应 `BIOGENIUS_A1_KERNEL_RESPONSES_FILE` 回放，不产生真实费用）。

---

### WP4 工具与数据湖

**参照**：`data/biomni-tools/tool-matrix.json`、`docs/biomni-parity/OFFLINE-TOOLS-20261105.md`、`upstream/biomni/biomni/tool/`、`upstream/biomni/biomni_env/`、`src/lib/agent/biomni/data-lake-catalog.json`。

1. **worker 镜像**：按 `upstream/biomni/biomni_env/` 构建固定版本镜像，依据 `README.md`、`setup.sh`、`environment.yml`（或 `bio_env_py310.yml`）、`r_packages.yml` + `install_r_packages.R`、`install_cli_tools.sh` + `cli_tools_config.json`、`new_software_v008.sh`。CI 使用同一镜像。
2. **A 批（纯 Python、可离线）**：在 worker 沙箱里直接调用上游函数。每个函数一个 oracle 测试：同输入下，上游原生调用与 BioAgent 调用的输出一致。
3. **B 批（公共数据库 / API，`database` 模块 40 个、`literature` 8 个等）**：出网走 GCP 海外节点，配白名单与速率限制。失败时返回与上游相同的错误文本。测试用录制响应，不打真实服务。
4. **C 批（数据湖、GPU、商业许可）**：入口保留，fail closed，错误语义与上游一致；数据湖按 catalog 分批下载到对象存储；许可数据由 `commercial_mode` 控制。
5. 修复工具矩阵里 17 个参数差异。

**验收**：每批结束重跑 `scripts/biomni-tool-matrix.ts`，`runnable`、`validated` 逐批上升；manifest `tool.*` 只剩有明确原因的 `fail-closed`。

---

### WP5 页面与交互逐像素

**参照**：§4.1 参照索引、`docs/biomni-parity/PAGE-AUDIT-20261106-v3.md`、`PIXEL-DIFF-20261106.md`、`docs/biomni-rebuild/PARITY-REMAINING-20261109.md`。

**前置**：`BiomniWorkbench.tsx` 已拆为 42 行 barrel + `task/` 五文件（`f2adc18b` / #565）；后续改动直接进 `task/` 文件。原要求"每拆一块一个 PR + 拆分前后像素差 0"未执行：实际是单个 squash 提交且没有截图，`#569` 之后旧截图已失效。

按以下顺序推进，每项交付"截图 + DOM 指标 + 像素差百分比"：

1. 外壳：rail、侧栏在每个状态下的宽度（按状态取值，不追求单一数值）；Cmd-K、项目切换、帮助菜单、账户菜单、分享、Transfer。
2. `/new`、任务页、项目页。
3. `/files`：Published results 拖拽发布（新增发布 API 与 `PublishedResult` 模型；改 `prisma/` 需安全审查，迁移必须是新增且可回滚）。
4. `/skills` 列表与详情：标题字号、菜单；启用状态从 localStorage 迁到数据库。
5. `/pipelines`：首屏加载态、模块 tab 逐项核对、运行深链 `/new?pipelineName=…&pipelineRevision=…`。
6. `/settings` 全部 section、`/workspaces/new`、What's New、Compute 四个 tab。
7. `PARITY-REMAINING-20261109.md` 中"尚未完成"的 1–9、11、13 项逐项关闭。

**验收**：manifest `ui.page`、`ui.control`、`ui.state` 中，所有 `confidence=captured` 的行都为 `full`。

---

### WP6 Apps（Target Atlas / MJFF）

当前代码已走"上游 bundle + 数据桥"路线（§1.2）。剩余工作：

1. 统计 bundle 在各页面实际发出的 `app.query` SQL，与 `public/bioagent-apps/*/app-query-data.json` 对比，列出未录制的查询。
2. 未录制的查询：有付费账号时补抓（U1）；没有时保持 `query snapshot not captured`，界面显示与上游一致的错误态，**不编造数据**。
3. `AtlasView.tsx` 里的模糊匹配（`sql.includes(...)`）会让不同查询拿到同一份数据。改为精确匹配，或匹配规范化后的 SQL，并加测试。
4. 数据授权：Atlas/MJFF 数据和 bundle 的使用授权需由用户确认后写进 `docs/`；未确认前不得在公开页面默认展示。
5. 更新 `USER-DECISIONS-20261106.md`，追加说明 iframe 路线已落地，避免后来者再被旧结论误导。

**验收**：13 个原 divergent 状态逐个截图对比通过，或标 `source-insufficient` 并附原因。

---

### WP7 Biomni 独有功能（D2，全部纳入）

每个子项先在 manifest 里登记证据可信度。证据只有开关名、没有界面抓取的，只能做到"入口与行为对齐"，PR 的 Not claimed 必须写明"无像素参照"。

| 子项 | 对应开关 | 依赖 | 要点 | 参照 |
|---|---|---|---|---|
| WP7-a 自定义模型档 / 模型选择器 | `CUSTOM_MODEL_PROFILES`、`SHOW_MODEL_SELECTOR` | WP3 | 多 provider 抽象；按组织保存模型档；选择器 UI | `deep-audit/02_FLAGS_BUILD_VS_SERVER.md`、`src/lib/agent/biomni/model-route.ts` |
| WP7-b 公开 API v1 | `API_URL` | WP2 | `openapi.json` 的 17 条路径 / 24 个操作，挂在 `/api/v1/`；新增 API key 模型（存哈希、可吊销）；限流 60/120/300/600 rpm；并发上限 10；余额不足 `400 payment_required`；用 openapi 生成契约测试 | `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`、`phylo-lab-docs/api-reference/` |
| WP7-c MCP 连接器 | `MCP_CONNECTORS` | WP3（`add_mcp`） | 设置页增删 MCP 服务器；凭据加密存储；按组织隔离；内核加载其工具。**注意**：上游 `add_mcp(config_path)` 读 YAML，用 `StdioServerParameters` 在本机起子进程。多租户下让用户指定任意本地命令等于远程代码执行，所以 BioAgent 只允许平台预审过的 stdio 服务器或远程 HTTP MCP，这是有意偏离上游，必须在 manifest 和 PR 里登记为 `divergent-security`。`services/biomni-worker/` 改动需安全审查 | 上游 `a1.py` 的 `add_mcp`、`create_mcp_server`，`src/lib/agent/biomni/mcp-pipeline.ts` |
| WP7-d 子代理与子代理 trace | `GENERAL_SUBAGENTS`、`SHOW_SUBAGENT_TRACE` | WP2 | TraceTimeline 支持嵌套；子代理计费计入父回合 | |
| WP7-e Auto Mode | `AUTO_MODE` | WP2 | 与 D1 的直接执行合并实现；受 WP2-2 费用上限约束 | |
| WP7-f 定时任务 | `CRON_JOBS` | WP2、WP7-e | 调度器 + 任务表；每个定时任务设预算；连续失败 N 次自动停用；默认关闭 | |
| WP7-g 分子绘制 | `DRAW_MOLECULE` | 无 | 采用许可兼容的开源编辑器（如 Ketcher，Apache-2.0），确认许可后再引入依赖 | |
| WP7-h AI 标识与合规 | `AI_DISCLAIMER`、`EU_AI_ACT_CONTROLS` | 无 | `Message` 增加 `ai_disclosure` 字段（prisma 迁移，安全审查）；免责声明 UI | |
| WP7-i 维护公告 | `MAINTENANCE_MODE/MESSAGE/END_TIME` | 无 | 做成运行时配置（数据库或环境变量热加载），不要写死在构建里 | |
| WP7-j 企业功能 | `ORG_SWITCHER`、`ENTERPRISE_*`、`CUSTOMER_BUCKETS_UI`、`CUSTOMER_BUCKET_UPLOADS`、`ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS` | 现有组织模型 | 组织切换器；企业上传提示；客户自带存储桶（对象存储凭据隔离，安全审查） | `src/app/api/organizations/` |
| WP7-k 其他能力开关 | `ENABLE_APPS`、`ENABLE_CLOUD_STORAGE`、`USE_HPC_PIPELINES`、`SESSION_DETAIL_SOURCE`、`DOCS_URL` | 视情况 | 多数已有实现，补成可配置开关并登记 manifest | |
| WP7-l 观测 | `PRODUCT_ANALYTICS`、`DEV_RAW_TOKEN_USAGE` | 无 | 产品分析事件埋点；token 用量调试视图（仅内部账号） | |

---

### WP8 验收与上线

1. 全量重算 manifest，按 L1–L5 各出一份报告。
2. 浏览器端到端测试覆盖参照索引中的所有状态；API 契约测试；工具 oracle 测试。仓库目前没有引入 Playwright（现有浏览器测试基于 jsdom 和 `_ui_capture/` 的 CDP 脚本）；要引入 Playwright 需单独开 PR，并在 WP1 的截图镜像里固定它的版本。
3. 生产灰度：内部账号 → 全量。每次上线保留上一 release（`deploy-next-release.sh` 默认保留 2 个）。
4. 监控与告警：5xx、A1 超时、SSE 断流、模型 402、DeepSeek 余额、磁盘、share 404。
5. 更新 `docs/biomni-rebuild/PARITY-REMAINING-<日期>.md`，只列真实剩余项。

---

## 6. 卡点与处理方式

| # | 卡点 | 影响的 WP | 处理方式 | 谁来处理 |
|---|---|---|---|---|
| 1 | GitHub 付款问题、Windows runner 离线 | 全部 | WP0-b；未恢复前用 GCP runner 的 `ci-gcp` 结果作为最低门槛，在 PR 里写明 | 用户 + agent |
| 2 | Biomni Lab 前端闭源、无 sourcemap | WP5、WP7 | 只按 DOM 和截图还原；用 CDP 录制 DOM 变化和网络请求补充交互细节；抓不到的标 `source-insufficient` | agent |
| 3 | 没有付费账号，写操作、运行中状态、付费功能无参照 | WP5、WP6、WP7 | U1，由用户决定；未决定前相关行保持 `source-insufficient` | 用户 |
| 4 | 数据桥只能回答录制过的查询 | WP6 | 精确匹配 + 明确错误态；有账号后补抓 | agent |
| 5 | 19 个技能上游无正文 | WP5 | 保持空态，不编写 | agent |
| 6 | 工具依赖重（数据湖几十 GB、GPU、R、商业许可） | WP4 | A/B/C 分批；固定镜像；按需下载 | agent |
| 7 | 国内访问 NCBI、UniProt 等不稳定 | WP4 | worker 出网走 GCP；失败返回上游相同错误 | agent |
| 8 | 模型差异与 DeepSeek 余额 | WP2、WP3 | U2；余额告警；录制响应做测试，不产生真实费用 | 用户 + agent |
| 9 | 取消审批后成本失控 | WP2、WP7-e/f | WP2-2 费用上限必须先于 WP2-5 合并 | agent |
| 10 | 执行授权链与"按回合"模型的绑定变更 | WP2-3 | 安全审查必需；不得放松 KMS 规则 | agent + 审查人 |
| 11 | `BiomniWorkbench.tsx` 过大，改动易回归 | WP5 | 先拆分，每次拆分像素差为 0 | agent |
| 12 | 像素对比受字体和渲染影响 | WP5 | Docker 内固定 Chrome 和字体；像素 + DOM 双判 | agent |
| 13 | UI 规范与 Biomni 硬编码颜色冲突 | WP5、WP7 | U3 默认做法（§2） | 用户 |
| 14 | 品牌与数据授权 | WP5、WP6 | 品牌替换不动；Atlas/MJFF 授权由用户确认 | 用户 |
| 15 | 历史文档自述与实际不一致 | 全部 | 只信代码、manifest、远端 CI；发现不一致就在 PR 里更正对应文档 | agent |
| 16 | 生产磁盘曾满 | WP8 | 部署脚本已有容量检查；加磁盘告警 | agent |
| 17 | 多个 agent 并行改同一大文件 | WP2、WP5、WP7 | WP5 的拆分先行；同一文件同时只允许一个开着的 PR，开工前用 `gh pr list --search <文件名>` 检查 | agent |

---

## 7. 证据索引

| 内容 | 路径 |
|---|---|
| 完成定义 L1–L5 | `docs/biomni-1to1-master-plan.md` |
| 用户决定 | `docs/biomni-parity/USER-DECISIONS-20261106.md`、本文 §2 |
| 旧 manifest | `docs/biomni-parity/MANIFEST-20261105.json`、`matrix.csv`、`PARITY-MATRIX.md` |
| 页面审计 | `docs/biomni-parity/PAGE-AUDIT-20261106-v3.md`、`PIXEL-DIFF-20261106.md` |
| 剩余差异 | `docs/biomni-rebuild/PARITY-REMAINING-20261109.md` |
| 公开 API | `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json` |
| 35 个开关 | `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`、`02_FLAGS_BUILD_VS_SERVER.md` |
| 定价 | `docs/biomni-rebuild/biomni-deep-audit-20261108/03_PRICING_DELTA.md`、`data/pricing.csv` |
| App 信息架构 | `docs/biomni-rebuild/biomni-deep-audit-20261108/09_APP_IA.md`、`04_APP_DIFF_AND_TOUR.md` |
| 上游函数清单 | `docs/biomni-rebuild/biomni-deep-audit-20261108/11_SOURCE_FUNCTIONS.md`、`12_UPSTREAM_DIFF.md` |
| 对话流程 | `docs/biomni-rebuild/biomni-dialogue-flow-20261104.md` |
| 内核部署 | `docs/biomni-rebuild/a1-kernel-proto-deployment-20261105.md`、`a1-kernel-production-20261106.md` |
| App 查询抓取 | `docs/biomni-parity/APP-QUERY-CAPTURE-20261107.md`、`APP-MJFF-DATA-20261107.md` |
| 工具 | `data/biomni-tools/tool-matrix.json`、`docs/biomni-parity/OFFLINE-TOOLS-20261105.md` |
| 截图与 DOM | `_ui_capture/`、`docs/biomni-rebuild/biomni-full-audit-20261107/pages/`、`site-click-tour-20261108/` |
| 未合并的抓取 | PR #492 分支 `cursor/biomni-fullpage-capabilities-20261108-0498`、PR #485 |
| 上游源码 | `upstream/biomni/`、`upstream/README.md` |

---

## 8. 每个 PR 提交前的自查清单

- [ ] 分支从最新 `origin/main` 拉出，没有混入无关改动。
- [ ] §3.4 的命令全部本地通过，输出贴在 PR 的 Verification。
- [ ] 改了 §3.2 的路径：安全清单已勾选，已请求审查，没有自批合并。
- [ ] UI 改动：明暗主题截图、参照截图、像素差百分比、DOM 指标都已附上。
- [ ] manifest 前后对比已附上。
- [ ] Not claimed 写明了没有证据、没有验证、没有覆盖的部分。
- [ ] 没有提交密钥、token、凭据内容；没有伪造数据。
- [ ] 遇到 §2 的 U1–U4 时，已停下来问用户，没有自行决定。
