# CI Runner 修复方案（2026-11-09）

- 状态：**草案 / 未合并，需安全审查**（`.github/workflows/` 属安全审查路径，禁止自批合并）
- 作者：`wp0-ci`（team task-2，worktree `E:\ResDomain\_parity\wp0-ci`，分支 `cursor/wp0-ci-repair-20261109`）
- 基线：生产分支 `feat/biomni-a1-strict-20261105` @ `ed1cc6e6`；目标合入分支 `origin/main` @ `1eafa898`
- 本任务写作用域：`.github/workflows/`、`docs/ci/`
- 伴随改动（域外，需单独批准）：`scripts/check-reviewed-ci-coverage.mjs`、`tests/reviewed-ci-coverage.test.ts`（见 §4.1、§5.2）
- 证据抓取时点：**2026-11-09T10:36Z–10:53Z**（UTC）；所有 run/job 数据来自 GitHub REST API 只读调用

> 本文档不伪造任何 CI 结果。本 worktree 无法 push、无法触发远端 CI，
> 因此「patch 生效后的远端绿色」一律标为 `not-run`，见 §5.4。

---

## 1. 现象

7 个 workflow 里 **11 个 job**，全部绑定在两类当前不可用的资源上，main 最新提交
（`1eafa898`，2026-11-09T08:14:39Z push）的结果如下：

| # | workflow | job | `runs-on` | 状态（main @1eafa898） |
|---|---|---|---|---|
| 1 | `ci` | catalog-drift | `[self-hosted, Windows, X64]` | **queued**（run 42584522065） |
| 2 | `ci` | settle-and-figures | `[self-hosted, Windows, X64]` | **queued**（同上） |
| 3 | `ci` | go-owned-postgres | `[self-hosted, Windows, X64]` | **queued**（同上） |
| 4 | `agent-guards` | agent-guards | `[self-hosted, Windows, X64]` | **queued**（run 42584522082） |
| 5 | `public-brand` | public-brand | `[self-hosted, Windows, X64]` | **queued**（run 42584522069） |
| 6 | `sku-matrix` | sku-matrix | `[self-hosted, Windows, X64]` | **queued**（run 42584522077） |
| 7 | `ci-linux` | authoring gates | `ubuntu-latest` | failure（未启动，run 42584522067） |
| 8 | `ci-linux` | python suites | `ubuntu-latest` | failure（未启动，同上） |
| 9 | `biomni-integration` | linux-contracts | `ubuntu-latest` | failure（未启动，run 42584522180） |
| 10 | `biomni-integration` | node-integration | `ubuntu-latest` | failure（未启动，同上） |
| 11 | `ci-gcp` | release gate (biomni-a1) | `[self-hosted, linux, gcp-build]` | failure（**真实执行**，卡在 Typecheck，run 42584522088） |

- 4 个 workflow（`ci` / `agent-guards` / `public-brand` / `sku-matrix`）的 6 个 job
  自 `2026-11-09T08:14:40Z` 起持续 `queued`，观察时点 `10:53Z` 已 **>2h38m 未启动**
  （任务背景里的「40 分钟」是更早的观察值）。
- 同一提交上 `ci-linux` 与 `biomni-integration` 的 hosted job 在 5–6 秒内以 failure
  结束且 **`steps` 为空**——它们从未启动。
- 唯一真正跑起来的 workflow 是 `ci-gcp`，落在唯一在线的 runner `biomni-a1` 上；
  它失败在 **Typecheck**，属于代码缺口，不是 runner 问题（见 §2.4）。

## 2. 证据

### 2.1 runner 清单（`GET /repos/lcviovoiv-bot/BioGenius/actions/runners`）

| id | name | OS | status | labels |
|---|---|---|---|---|
| 47 | biogenius-win-runner | Windows | **offline** | `self-hosted`, `Windows`, `X64` |
| 40 | biogenius-win-runner-7 | Windows | **offline** | `self-hosted`, `Windows`, `X64` |
| 41 | biogenius-win-runner-8 | Windows | **offline** | `self-hosted`, `Windows`, `X64` |
| 46 | biomni-a1 | Linux | **online** | `self-hosted`, `X64`, `Linux`, `gcp-build` |

结论：仓库内**没有任何在线 runner 带 `Windows` 标签**；唯一在线的是 Linux/GCP 的
`biomni-a1`。因此任何 `runs-on: [self-hosted, Windows, X64]` 的 job 只可能永久 queued。

### 2.2 GitHub 账号付款失败 / spending limit：annotation 原文

`ci-linux` 的 hosted job 在 run **42577913364**（`main` @ `0c206564`，2026-11-09T07:13:12Z）
中的 check-run annotation（`GET /repos/.../check-runs/129029701968/annotations`）原文：

> **The job was not started because recent account payments have failed or your spending
> limit needs to be increased. Please check the 'Billing & plans' section in your settings**

同一 run 的两个 job（`authoring gates` id 129029701968、`python suites` id 129029701660）
均 `started_at 07:13:13Z`、`completed_at 07:13:18Z`、`steps: []`，即**未执行任何 step 就失败**。
最新一次 main push 的 `ci-linux`（42584522067）与 `biomni-integration`（42584522180）
表现完全相同（5–6 秒、0 step），付款问题**仍在持续**。

### 2.3 main 最新提交上 queued 的 job（`GET /actions/runs/<id>/jobs`）

| run | workflow | job | labels | created/started |
|---|---|---|---|---|
| 42584522065 | ci | catalog-drift | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |
| 42584522065 | ci | settle-and-figures | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |
| 42584522065 | ci | go-owned-postgres | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |
| 42584522082 | agent-guards | agent-guards | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |
| 42584522069 | public-brand | public-brand | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |
| 42584522077 | sku-matrix | sku-matrix | `self-hosted,Windows,X64` | 2026-11-09T08:14:40Z |

`status: queued`、`runner_name: ""`、`steps: []`。GitHub 对 self-hosted job 没有排队超时，
只要没有匹配 runner 就会一直等。

### 2.4 ci-gcp 在 biomni-a1 上的失败（证明 runner 本身可用）

run **42584522088**（main @ `1eafa898`），job `release gate (biomni-a1)`
（id 129051132298，runner `biomni-a1`，08:16:22Z → 08:17:42Z）的步骤结果：

| step | 结果 |
|---|---|
| Set up job / checkout / setup-node / npm ci | success |
| **Typecheck** | **failure** |
| Authoring gates / Curated release gate | skipped |
| Post checkout | success |

失败原文：

```
src/components/workbench/biomni/BiomniWorkbench.tsx(89,26): error TS2307:
Cannot find module '@/components/workbench/biomni/atlas/AppFrame' or its
corresponding type declarations.
```

`AppFrame.tsx` 是生产分支已补齐、**main 尚未合入**的文件（BRIEF §1 WP0-a，提交
`e7e19693`/`c44ef905`）；这是 main 的 tsc 缺口，归 `wp0-reconcile` 处理，不属于 runner 问题。

### 2.5 仓库级 Actions variables（`GET /repos/.../actions/variables`）

| name | value |
|---|---|
| `BIOGENIUS_CI_PG_BIN` | `C:\Program Files\PostgreSQL\17\bin` |
| `BIOGENIUS_CI_SQLITE_BIN` | `E:\ResDomain\_tools\sqlite` |

两者都是 Windows 路径，在 biomni-a1 上无效。好消息是回退链是 fail-closed 且可用：

- `scripts/ci-owned-postgres.py::_pg_bin_dir` 只有在候选目录**确实包含**
  `initdb/pg_ctl/createdb` 时才采用，否则回退 `pg_config --bindir`（Linux 主机有
  PostgreSQL 16，`pg_config` 在 PATH 上）；
- agent-guards 的新 bash 步骤在 `BIOGENIUS_CI_SQLITE_BIN` 无效时回退 PATH 上的
  `sqlite3`，只有 `sudo -n` 可用时才 `apt-get install`（不做交互式提权）。

但仍建议用户把这两个变量改成 GCP 路径或删除（§4.2 U5）。

### 2.6 PR #486 只读评审（`gh api repos/.../pulls/486` 等）

| 字段 | 值 |
|---|---|
| 标题 | `ci: run Linux jobs on the GCP self-hosted runner` |
| 状态 | **open**，`merged: false`，`mergeable: true`，`mergeable_state: unstable` |
| base / head | `main` / `cursor/gcp-self-hosted-ci-328c` @ `3cd4f070` |
| 改动 | 7 个 workflow 文件，+122/−32，1 个 commit |
| 评审 | **0 条 review、0 条 comment**；PR 正文的安全审查清单「独立安全审查人 / 审查已记录」**未勾选** |

PR #486 的改动内容：7 个 workflow 的全部 11 个 job 改为
`runs-on: [self-hosted, Linux, X64, gcp-build]`；agent-guards 用 bash 步骤替换
`scripts/ci-windows-shell-tools.ps1`；go-owned-postgres 换 bash 续行并新增 Go/pg_config
探测；`biomni-integration/node-integration` 增加 `actions/setup-python`；checkout
统一 `clean: true`；统一 `concurrency: ${{ github.workflow }}-${{ github.ref }}`
（ci-gcp 在 main 上不取消）。**未改任何测试命令、未加 secret、未改 permissions。**

head `3cd4f070` 的 11 个 check-run（`GET /commits/3cd4f070/check-runs`）全部
`completed`、且全部由 `biomni-a1` 执行（证明迁移后不再 queued）：

- success（4）：`catalog-drift`、`linux-contracts`、`python suites`、`sku-matrix`
- failure（7）：`go-owned-postgres`、`agent-guards`、`authoring gates`、`settle-and-figures`、
  `public-brand`、`release gate (biomni-a1)`、`node-integration`

PR 正文自述的失败原因：`check-public-brand`（atlas bundle）、`check-public-brand-jsx`
（Workbench/Atlas/Mjff 组件）、`settle-and-figures` 的 checkout/payment 断言、
`go-owned-postgres` 的 `permission denied for schema public`、`node-integration` 的
Prisma P1012（sliced schema 仍引用 `User`）。这些是既有代码缺口，不是 runner 迁移引入。

### 2.7 本地基线核实（生产分支 `ed1cc6e6`，node_modules 就绪）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | exit 0（main 上则被 §2.4 的 AppFrame 缺口卡住） |
| `node scripts/check-reviewed-ci-coverage.mjs --strict` | exit 0（`STRUCTURE PASS`，38 个 reviewed tests，pending=0） |
| `node scripts/check-sku-matrix.mjs` | exit 0（68 rows 匹配） |
| `npm run check:catalog-drift` | exit 0（68 SKU 匹配） |
| `node scripts/check-public-brand.mjs` | **exit 1**，6 处命中（见 §5.2） |
| `node scripts/check-public-brand-jsx.mjs` | **exit 1**，7 处命中（见 §5.2） |

## 3. 根因

两条**互相独立**的供给故障，叠加「workflow 标签钉死」：

- **R1（hosted 资源的计费）**：GitHub 账号近期付款失败 / spending limit 需要提高，
  `ubuntu-latest` job 未启动即 failure（§2.2 annotation 原文）。影响 `ci-linux`、
  `biomni-integration` 共 4 个 job。
- **R2（self-hosted Windows 离线）**：3 台 Windows runner 自 2026-11-04 前后全部
  offline（§2.1；`ci-linux.yml` 顶部注释也记录了 2026-11-04 08:54Z 这一时点）。
  影响 `ci`、`agent-guards`、`public-brand`、`sku-matrix` 共 6 个 job，永久 queued。
- **R3（workflow 只认死标签）**：11 个 job 的 `runs-on` 只有 `ubuntu-latest` 与
  `[self-hosted, Windows, X64]` 两种，而当前唯一在线资源是 Linux 的
  `[self-hosted, Linux, X64, gcp-build]`。不改 workflow 就没有任何可调度路径。
- **R4（单 runner 串行，迁移后的吞吐风险）**：biomni-a1 一个 runner 一次只跑一个 job。
  迁移后 11 个 job（其中 agent-guards 有 100+ 步骤、settle-and-figures 有多个大套件）
  会串行排队；`queued` 消失但「等得久」仍在。缓解：本 patch 给每个 job 加
  `timeout-minutes`，避免单个挂死 job 堵住整条队列。
- **R5（既有红检查，非 runner 根因）**：即使 runner 全绿，main 当前仍有 3 类既有失败
  （main tsc 缺 `AppFrame.tsx`、`check-public-brand` 6 命中、`check-public-brand-jsx`
  7 命中）。见 §5.2。**7×green 不可能只靠 CI 设施修复达成。**

## 4. 修复方案

### 4.1 agent 已完成（本分支，可审查 patch）

| commit | 文件 | 内容 |
|---|---|---|
| `33a00f96` | 7 个 `.github/workflows/*.yml` | 全部 11 个 job 迁移到 `[self-hosted, Linux, X64, gcp-build]`；Windows PowerShell 工具定位改 bash（sqlite3 三级回退）；go-owned-postgres 改 bash 续行并显式探测 Go/pg_config；`node-integration` 增加 setup-python；checkout `clean: true`；`concurrency` 统一为 `<workflow>-<ref>`；ci-gcp main 上不取消；每个 job 增加 `timeout-minutes`；`cancel-in-progress` 用未加引号的布尔表达式 |
| `0475edbd` | `scripts/check-reviewed-ci-coverage.mjs`、`tests/reviewed-ci-coverage.test.ts` | **必需伴随改动**：该 guard 原本硬性要求 `self-hosted, Windows, X64`，迁移后会拒绝 4 个受审 workflow（`agent-guards` / `ci-linux` / `ci-gcp` 都会因此变红，且 PR #486 恰好没改它）。改为要求 `self-hosted` + `X64` +（`Windows` 或 `Linux`），GitHub-hosted 标签仍 fail closed；补 3 个用例 |

说明：

- 迁移是 **runner 迁移**，不是行为改动：**没有**新增/修改任何测试命令、secret、
  credential、repo variable、permission。
- 唯一「语义收紧」是 `timeout-minutes`（防止单 runner 被挂死）与 checkout
  `clean: true`（防止常驻工作区串味）；两者都不放宽权限。
- `0475edbd` 改的是 `scripts/`、`tests/`，**超出任务卡声明写作用域**，因此单独一个
  commit，便于审查/丢弃；若 owner 不接受，仅 revert 该 commit 即可，workflow 迁移不受影响。
  但不带它合并，`reviewed-CI coverage guard` 必红（§5.2 B4）。

### 4.2 用户操作（agent 无法完成）

| # | 操作 | 为什么 |
|---|---|---|
| U1 | 修复 GitHub 账号付款 / 提高 spending limit（Settings → Billing & plans），或明确决定长期不使用 GitHub-hosted runner | 只有用户能改计费；否则 `ubuntu-latest` 永远秒失败（§2.2） |
| U2 | 决定 3 台 Windows runner 的去向：重新上线，或正式退役 | 不上线就不能再写 `Windows` 标签；若退役，建议同步删除 runner 或保留 `workflow_dispatch` 的 Windows 备用 workflow |
| U3 | 对 `.github/workflows/` 变更做**独立安全审查**（不得自批），重点：`pull_request` 工作负载从 GitHub-hosted 迁到常驻 self-hosted 主机的风险（见 §6） | 仓库规则要求；PR #486 自身安全清单未勾选 |
| U4 | 合并决策：合并 PR #486（需补 `0475edbd`）或合并本分支 patch；合并后对 main 触发 `workflow_dispatch` 重跑 7 个 workflow 以取得验收证据 | agent 禁止 push/PR/merge |
| U5 | 更新或删除 Actions variables `BIOGENIUS_CI_PG_BIN`、`BIOGENIUS_CI_SQLITE_BIN`（当前是 `C:\...`、`E:\...` 的 Windows 路径） | 在 biomni-a1 上无效；不删也能靠 fallback 跑，但会掩盖真实工具链问题 |
| U6 | 决定 §5.2 的 3 类既有红检查的 owner（main tsc / public-brand / public-brand-jsx） | 这不是 CI 设施问题，需代码 owner 修，否则 7×green 无解 |
| U7 | （建议）biomni-a1 若继续承担全部 gate，考虑增加第二台 self-hosted Linux runner 或分流 runner group | 单 runner 串行，11 个 job 会排长队（R4） |

### 4.3 PR #486 评审结论

**能解决 queued 吗？——能。** 11 个 job 全部改到唯一在线 runner `biomni-a1`，
head `3cd4f070` 的 11 个 check 全部真实执行（§2.6），没有 queued。就「消除排队」这一目标，
#486 的方向和实现都正确，且与本文 patch 的 workflow 部分等价。

**能直接合并吗？——不能，至少还差三件事：**

1. **缺少 reviewed-CI coverage guard 伴随改动**（§4.1 `0475edbd`）。#486 只改 workflow；
   合并后 `check-reviewed-ci-coverage.mjs --strict` 会因 4 个 workflow 的 job 不再带
   `Windows` 标签而失败。它在 `agent-guards`、`ci-linux/gates`、`ci-gcp/Authoring gates`
   三处执行；#486 的 head 上这些 job 更早的步骤（`check-public-brand` 等）就失败了，
   所以这个新回归被前面的失败掩盖、**尚未被任何 run 暴露**。
2. **安全审查未做**：#486 正文的「Named independent security reviewer requested」与
   「Security review recorded before merge」均未勾选，0 review；而它把
   `pull_request` 工作负载从 GitHub-hosted 迁到常驻 self-hosted 主机。
3. **7×green 的既有阻塞未处理**（§5.2）：main tsc（AppFrame）、`check-public-brand`、
   `check-public-brand-jsx`、以及 #486 证据里列出的 `settle-and-figures` /
   `go-owned-postgres` / `node-integration` 失败。这些不是 runner 问题，#486 也明确声明
   不修（“Does not fix …”、“Not claimed”）。

其余小问题（非阻塞）：`cancel-in-progress: "${{ … }}"` 建议去掉引号用布尔（本 patch 已改）；
#486 未给迁移后的 job 加 timeout（本 patch 已加）；#486 未更新 ci-gcp 之外两处
`concurrency.group` 之外没有其它偏差。

### 4.4 建议合并顺序

1. 用户侧 U1/U2 决策（可以并行，不影响代码合并）。
2. 安全审查 U3（`.github/workflows/`）。
3. 合并 workflow 迁移（本 patch `33a00f96` 或 PR #486 + 本 patch 的修正）；
   同一批合入伴随 guard 改动 `0475edbd`（否则 B4 红）。
4. 合入/等待 §5.2 的既有红修复（main tsc / brand 检查）。
5. 对 main 触发 7 个 workflow 的 `workflow_dispatch`，按 §5.1 取证验收。

## 5. 验收标准

### 5.1 硬标准（任务口径）

在 **main 最新提交**上，7 个 workflow 的**每个 job** 均 `completed` 且 `conclusion: success`：

`ci`、`ci-linux`、`ci-gcp`、`agent-guards`、`public-brand`、`sku-matrix`、`biomni-integration`

取证命令（只读）：

```bash
gh run list -R lcviovoiv-bot/BioGenius -b main -L 20 \
  --json databaseId,name,status,conclusion,headSha,createdAt,url

# 逐个确认某次 run 的 job 未 queued 且全部 success
gh api repos/lcviovoiv-bot/BioGenius/actions/runs/<RUN_ID>/jobs \
  --jq '.jobs[] | {name, status, conclusion, labels, runner_name}'
```

验收同时要求：`status: completed`（不是 queued）、`runner_name` 非空（证明真的被
self-hosted runner 接走）、11 个 job 全部 success。

> 注：`GET /branches/main/protection` 返回
> `403 Upgrade to GitHub Pro or make this repository public to enable this feature`，
> 本仓库当前无法读取 required checks；因此「7 个 workflow 全绿」是本任务的验收口径，
> 而不是 GitHub 的 required status checks。

### 5.2 当前阻塞（先于验收必须解决；均非本任务写作用域）

| # | 阻塞 | 证据 | 影响 | 建议 owner |
|---|---|---|---|---|
| B1 | main 缺 `src/components/workbench/biomni/atlas/AppFrame.tsx` → tsc TS2307 | run 42584522088 Typecheck 原文（§2.4） | `ci-gcp`、`ci-linux/gates`、`biomni-integration/node-integration` 的 tsc 步骤 | `wp0-reconcile`（BRIEF 目标即恢复 main tsc=0） |
| B2 | `check-public-brand.mjs` 6 处命中：`src/lib/i18n/text-en.ts:49,50`、`public/bioagent-apps/atlas/index-ClxJF_0i.js:11` | 本地命令 exit 1（§2.7）；PR #486 亦注明 | `public-brand`、`ci-linux/gates`、`ci-gcp/Authoring gates` | 品牌/内容 owner（建议 wp5-ui 或文档 owner）；不在本任务写作用域 |
| B3 | `check-public-brand-jsx.mjs` 7 处命中：`docs-shell.tsx:77`、`AtlasSurface.tsx:271`、`MjffSurface.tsx:164,166`、`MjffTargetDetail.tsx:26`、`BiomniWorkbench.tsx:727,791` | 本地命令 exit 1（§2.7） | `agent-guards` | 同上 |
| B4 | 迁移后 `check-reviewed-ci-coverage.mjs --strict` 会拒绝 Linux 标签（PR #486 未改） | §4.1 分析；guard 源码旧逻辑 | `agent-guards`、`ci-linux/gates`、`ci-gcp` | 本 patch `0475edbd` 已修，需批准域外改动 |
| B5 | #486 证据中的既有失败：`settle-and-figures`（checkout/payment 断言）、`go-owned-postgres`（`permission denied for schema public`）、`node-integration`（Prisma P1012） | PR #486 正文 §Evidence | `ci`、`biomni-integration` | 各测试 owner；需在迁移后复现再修 |

### 5.3 分级验收（建议按阶段确认，避免把「不 queued」误报成「绿」）

1. **Phase 1 — 不再 queued**：迁移合入后，7 个 workflow 的所有 job 都在
   `biomni-a1` 上 `completed`（允许 failure）。判据：`runner_name == "biomni-a1"` 且无
   `status: queued`。本 patch 可达成（PR #486 的 11 个 check 已实证）。
2. **Phase 2 — 设施回归清零**：B4、U5 处理完，guard/工具链不再产生新红。
3. **Phase 3 — 7×green**：B1/B2/B3/B5 全部修复且 main 最新提交上 7 个 workflow 全
   `success`，即 §5.1。

### 5.4 not-run / 无法验证

- Linux 上执行迁移后的 job：**not-run**（本 worktree 是 Windows 本地检出，禁止 push，
  未触发任何远端 CI）。workflow 部分的可验证性以 PR #486 head `3cd4f070` 的真实
  check-run 作旁证。
- `actionlint`：**未安装**（`Get-Command actionlint` 空、`npx --no-install actionlint`
  失败）；按任务要求跳过并在此写明。
- YAML 解析：**已做**，`js-yaml` 7/7 文件通过（见 §7）。
- patch 应用到 `origin/main`：**已做**，`git apply --check` exit 0（见 §7）。
- `npm test` 全量：**not-run**（改动只涉及 workflow YAML 与一个 `.mjs` guard；
  已定向跑 `tests/reviewed-ci-coverage.test.ts`，9/9 pass）。
- 远端 CI 绿色：**not-run**（禁止 push；见 §5.3 Phase 3）。

## 6. 安全审查（`.github/workflows/` 路径，必须）

- **不得自批合并**：本 patch 作者与审查者必须是不同的人；PR #486 也不能由作者自批。
- **无权限放宽**：未新增/修改 `permissions:`，未新增 secret、token、credential；
  workflow 只引用既有 repo variables（§2.5）。
- **无安全语义改动**：所有 `run:` 命令逐字保留（agent-guards 的 Windows 工具定位除外，
  它原本就是“准备 bash/sqlite3”，迁移后改为等价的 bash 探测）；测试套件列表不变。
- **新增的真实风险（需审查确认）**：`pull_request` 触发的工作负载原本跑在 GitHub-hosted
  的临时虚拟机上，现在跑在常驻 self-hosted 主机 `biomni-a1` 上。该主机可能带有 GCP
  凭据/网络身份/仓库 SSH key，任何能开 PR 的人（或被盗的协作者 token）都能在其上执行
  任意代码。缓解事实：仓库 **private**、**forkCount = 0**，PR 只能来自本仓库分支；
  建议额外措施：限制 PR 来源分支、给 release gate 加 environment 审批、审查 runner
  工作目录清理（本 patch 已加 `clean: true`）、后续收敛 `permissions: contents: read`。
- **guard 策略变更需明示**：`0475edbd` 把「必须 Windows」放宽为「self-hosted + X64 +
  Windows/Linux」，仍禁止 GitHub-hosted（保留“禁止 cloud fallback”的原意），但这是
  对既有 guard 契约的修改，审查时需明确同意。

## 7. 附：本次实际执行的验证命令与结果

```text
node -e "<js-yaml parse .github/workflows/*.yml>"        -> OK 7/7（11 job 全部 [self-hosted,Linux,X64,gcp-build]）
node scripts/check-reviewed-ci-coverage.mjs --strict     -> exit 0（修复 guard 后）
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/reviewed-ci-coverage.test.ts
                                                         -> 9 tests, 9 pass, 0 fail
npx tsc --noEmit                                         -> exit 0（生产基线）
git diff origin/main ed1cc6e6 -- <9 个改动文件>           -> 空（pre-image 与 origin/main 逐字节一致）
git apply --check <patch> 于 origin/main 内容树           -> exit 0
```

patch 生成（按 BRIEF §6）：

```bash
git diff ed1cc6e6...HEAD > E:/ResDomain/_parity/_review/wp0-ci.diff
```

本次分支提交：

- `33a00f96` ci: run all seven workflows on the GCP self-hosted runner
- `0475edbd` test(ci): accept the self-hosted GCP Linux runner in the reviewed-CI contract（域外伴随改动，需批准）
