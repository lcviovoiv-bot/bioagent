# 2026-11-10 A2 历史构建与 CI 记录

> **记录范围。** #559 的本地 Linux 验证覆盖 `d40ff4de6` 至 `79a215bf3`，其中起点没有单独报告。§12 补记 `f2adc18b6` 和 `f27708192` 的远端结果。后续 `513d1b86` 与当前 `main` 未在本记录验收。A2 的远端条件在指定历史提交上已满足，全量测试与该提交的本地复跑当时仍未完成。

对应任务：`docs/biomni-1to1-next-phase-20261109.md` §3 A2（原文档写的是 `c9e62991`，
`main` 已前进到本记录覆盖的 SHA）。环境要求：Linux，不用 Windows 本机结果做验收。

**本文件只记录真实跑过的命令与退出码。没有远端 `ci-gcp` success 的 SHA 会明确写
「未满足」；没有全量 `npm test` 全绿的 SHA 也会明确写出失败清单。**

> 修订说明（2026-11-10 08:xx +08）：本文件的初版随 PR #559 合并时，被一次 PowerShell
> 全文件替换操作按 GBK 误读后重写，中文段落变成乱码（代码块与数字未受影响）。本修订
> 用正确的 UTF-8 重写全文，并补上最终 SHA 的远端验收与宿主机 Docker 故障记录。

## 0. 结论摘要

| 项 | 结果 | 证据 |
|---|---|---|
| 全新克隆 → `npm ci` → Prisma generate → `npx tsc --noEmit` | **通过**（`ba0e5cbcd`、`79a215bf3` 本机容器；`f2adc18b6`、`f27708192` 由远端 ci-gcp 步骤证明） | §3、§12 |
| 4 个 authoring gate（public-brand / sku-matrix / catalog-drift / reviewed-ci-coverage --strict） | **通过**（同上） | §3、§12 |
| `ci-linux.yml` 的 gates 子集（4 个 tsx 套件） | **通过**（`ba0e5cbcd`、`79a215bf3` 本机容器） | §3 |
| `ci-linux.yml` 的 python-suites（8 步，Python 3.12 + bubblewrap） | **8/8 通过**（`ba0e5cbcd`、`79a215bf3` 本机容器）。`f2adc18b6` 的远端 ci-linux 仍在排队，**未证明** | §4、§12 |
| 全量 `npm test`（`tests/*.test.ts`，439 个文件） | **未通过**：干净克隆 153 个断言失败；补齐本地环境后仍 53 个套件红（远端 agent-guards 在 `f27708192` 上也失败，见 §12.4） | §5–§6、§12.4 |
| 远端 `ci-gcp` success | **满足**：`f2adc18b6` 的 run `42720339524` completed success（`f27708192` 的 `42723621153` 也 success） | §8、§12 |
| `main` 上 7 个 workflow 全部 success（A1） | **未满足**：`f27708192` 上 agent-guards **failure**，其余多个 workflow cancelled/queued；单 runner 容量 O1 仍是瓶颈 | §12.5 |
| **A2 判定** | **远端条件满足（PASS）**：同一 SHA `f2adc18b6` 有 `ci-gcp` success。**限定**：最终 SHA 的本机容器复跑因宿主机 Docker 故障未完成；最终 SHA 的 python-suites 远端仍排队；全量 `npm test` 不绿，属既有失败 | §12.6 |

## 1. 环境

宿主机：Windows + Docker Desktop 29.8.0（`linux/amd64`，overlayfs，12 vCPU / 约 2 GiB
Docker VM 内存）。容器内全新 `git clone`（不是复用宿主机工作树/`node_modules`），
`node_modules` 只在容器内由 `npm ci` 生成。

| 容器 | 镜像（digest） | 版本 | 用途 |
|---|---|---|---|
| `a2node` | `node:22-bookworm` @ `sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f` | Node v22.23.4（= `ci.yml` 固定版本）、npm 10.9.9、Debian 12、Prisma 5.22.0 | TS/门禁/全量 `npm test` |
| `a2py3` | `ubuntu:24.04` @ `sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852` | Python 3.12.3、bubblewrap 0.9.0（apt） | **权威** python-suites 运行 |
| `a2py`（辅助） | `python:3.12-slim` @ `sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b` | Python 3.12.16、Debian 13 | 第一轮 python 运行（见 §4.2 的假阴性说明） |

环境注意（真实踩到的，不是推测）：

1. **仓库是私有的**：容器内匿名 clone 得到 `404` / `fatal: could not read Username for
   'https://github.com'`。用 `gh auth token` 生成的 repo-scoped token 经 **环境变量**
   只传给 `git` 的 credential helper，没有写进命令行、日志、文件或提交；`/out` 里所有
   日志都不含 token。
2. **`ci-linux.yml` 的 python-suites 用 `python`（不是 `python3`）**，而
   `node:22-bookworm` 只有 `python3`。CI 靠 `actions/setup-python` 提供 `python`
   命令；本地复现必须自己补上（§5.2 的 S2）。
3. **`services/biomni-worker/a1_authorized_data_plane.py` 硬编码 `/usr/bin/python3`**；
   `python:3.12-slim` 把解释器放在 `/usr/local/bin/python3`，所以 `python:3.12-slim`
   下这个套件必然 503 `authorized_sandbox_unavailable`。Ubuntu 24.04 的
   `/usr/bin/python3` 才是与 GCP runner 一致的环境。
4. **bwrap 需要建命名空间**：Docker 默认 seccomp 拒绝，容器内 `bwrap --unshare-net …`
   报 `Creating new namespace failed: Operation not permitted`。本记录用
   `--privileged` 容器复现 GCP runner（VM，bwrap 可用）的条件；`bwrap-probe` 日志里
   同一条 sandbox 命令在 Ubuntu 容器返回 `hello`、`rc=0`。**这是容器限制，不是代码缺陷。**

证据目录：`E:\ResDomain\_evidence\a2-20261110\`（`run/*.tsv` 为逐命令退出码，
`logs/` 为原始输出；`run/lib.sh` 是记录脚本）。

## 2. 覆盖的 SHA

| SHA | 说明 | 本记录中的位置 |
|---|---|---|
| `d40ff4de6` | 分支起点（#544 之后）。`main` 在本任务首次容器运行前已前进，**未单独出报告** | — |
| `ba0e5cbcd` | 2026-11-09T17:14Z 的 `main`（#550）。完整本机容器验证 | §3–§9 |
| `79a215bf3` | 2026-11-09T18:00Z 的 `main`（#547）。本机容器验证（最终 SHA 的首选） | §3.2、§4.2 |
| `f2adc18b6` | 2026-11-09T23:25Z 的 `main`（#565）。**远端 `ci-gcp` success**，本机容器复跑被 Docker 故障阻塞 | §12 |
| `f27708192` | 2026-11-10 的 `main`（#566）。远端 `ci-gcp` success，但 **agent-guards failure** | §12 |
| `2d833e34` | 当时的 `main`，全部 workflow 仍 pending | §12 |

`git rev-parse HEAD`（容器内）见 `run/checked-out-sha.txt`、`run/final-node-sha.txt`、
`run/final-py-sha.txt`；远端 SHA 见 §8、§12 的 run 列表。

## 3. 构建、类型检查、authoring gates

### 3.1 `ba0e5cbcd`（node:22-bookworm 容器）

| # | 命令 | 退出码 | 日志 |
|---|---|---|---|
| 1 | `git clone --progress https://github.com/lcviovoiv-bot/BioGenius.git repo` | 0 | `logs/node/clone.log` |
| 2 | `git checkout ba0e5cbcd0cd504a2277197d89da8bc35da20406` | 0 | `logs/node/checkout.log` |
| 3 | `npm ci` | 0 | `logs/node/npm-ci.log` |
| 4 | `npx tsx scripts/prisma-generate-windows.ts` | 0 | `logs/node/prisma-generate.log` |
| 5 | `npx tsc --noEmit` | 0 | `logs/node/tsc.log` |
| 6 | `node scripts/check-public-brand.mjs` | 0 | `logs/node/gate-public-brand.log` |
| 7 | `node scripts/check-sku-matrix.mjs` | 0 | `logs/node/gate-sku-matrix.log` |
| 8 | `npm run check:catalog-drift` | 0 | `logs/node/gate-catalog-drift.log` |
| 9 | `node scripts/check-reviewed-ci-coverage.mjs --strict` | 0 | `logs/node/gate-reviewed-ci-coverage.log` |
| 10 | `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/sku-matrix.test.ts tests/catalog.test.ts tests/batch-j-fail-closed.test.ts tests/analysis-core.test.ts`（`ci-linux.yml` gates 子集） | 0 | `logs/node/ci-linux-gates-subset.log` |

### 3.2 `79a215bf3`（同一 node:22-bookworm 容器，全新 clone 到 `/work/repo2`）

| # | 命令 | 退出码 | 日志 |
|---|---|---|---|
| 1 | clone + `git checkout 79a215bf3` | 0 | `logs/final-node/clone.log`、`checkout.log` |
| 2 | `npm ci` | 0 | `logs/final-node/npm-ci.log` |
| 3 | `npx tsx scripts/prisma-generate-windows.ts` | 0 | `logs/final-node/prisma-generate.log` |
| 4 | `npx prisma db push --skip-generate`（本地 sqlite，见 §5.2 S3） | 0 | `logs/final-node/prisma-db-push.log` |
| 5 | `npx tsc --noEmit` | 0 | `logs/final-node/tsc.log` |
| 6 | `node scripts/check-public-brand.mjs` | 0 | `logs/final-node/gate-public-brand.log` |
| 7 | `node scripts/check-sku-matrix.mjs` | 0 | `logs/final-node/gate-sku-matrix.log` |
| 8 | `npm run check:catalog-drift` | 0 | `logs/final-node/gate-catalog-drift.log` |
| 9 | `node scripts/check-reviewed-ci-coverage.mjs --strict` | 0 | `logs/final-node/gate-reviewed-ci-coverage.log` |
| 10 | gates 子集 4 套件（同 §3.1 第 10 行） | 0 | `logs/final-node/ci-linux-gates-subset.log` |

## 4. `ci-linux.yml` 的 python-suites

按 workflow 逐条跑（工作流里这 8 步都跑在 `npm ci` 之后；已核实没有 python 套件读取
`node_modules`，且它们不 import Node 产物，故 python 容器内不重复 `npm ci`，在此注明
这是与 CI 的唯一差异）：

```bash
python3 -B -S services/biomni-worker/test_rpc.py
python3 -B -S services/biomni-worker/test_authorized_data_plane.py      # 需要 bubblewrap
python3 -B -S services/biomni-worker/test_tianhe_r_bridge.py
python3 -B -S services/biomni-worker/test_tianhe_r_session.py
python3 -B -S services/biomni-worker/test_tianhe_r_wiring.py
python3 -B -S services/biomni-worker/test_tianhe_r_tenant.py
python3 -B -m unittest discover -s tests -p test_biomni_migration.py -v
python3 -B -m unittest discover -s tests -p test_ci_owned_postgres.py -v
```

### 4.1 权威结果（ubuntu:24.04 @ `a2py3`，`--privileged`，system `python3` 3.12.3 + `bubblewrap` 0.9.0）

`ba0e5cbcd` 与 `79a215bf3` 两个 SHA 上 **8 步全部退出码 0**：

| 步骤 | `ba0e5cbcd` | `79a215bf3` |
|---|---|---|
| clone / checkout | 0 / 0 | 0 / 0 |
| `py-rpc` | 0 | 0 |
| `py-authorized-data-plane`（bwrap 真沙箱，4 tests OK） | 0 | 0 |
| `py-tianhe-r-bridge` | 0 | 0 |
| `py-tianhe-r-session` | 0 | 0 |
| `py-tianhe-r-wiring` | 0 | 0 |
| `py-tianhe-r-tenant` | 0 | 0 |
| `py-biomni-migration`（unittest discover） | 0 | 0 |
| `py-ci-owned-postgres`（unittest discover） | 0 | 0 |

日志：`logs/py-ubuntu/`（`ba0e5cbcd`）、`logs/final-py/`（`79a215bf3`）；
`logs/py-ubuntu/bwrap-probe.log` 是同一沙箱命令在容器内可用的直接证据。

### 4.2 辅助运行（python:3.12-slim）与假阴性说明

`python:3.12-slim`（Python 3.12.16）上 7/8 通过，`py-authorized-data-plane` 失败：
`AssertionError: 503 != 200` / `{'error': 'authorized_sandbox_unavailable'}`。根因两条，
都是容器环境而非代码：

1. Docker 默认 seccomp 下 `bwrap` 无法建命名空间（`Creating new namespace failed:
   Operation not permitted`）；
2. 该镜像的 `python3` 在 `/usr/local/bin/python3`，而 `a1_authorized_data_plane.py`
   写死 `/usr/bin/python3`（见 `logs/py/py-authorized-data-plane.log` 与
   `logs/py-ubuntu/bwrap-probe.log` 的对照）。

换成 Ubuntu 24.04 + `--privileged` 后同一 SHA 上该套件 4/4 通过，因此**不把 slim 的
503 计为代码失败**；这也说明如果要本地复现这个套件，必须用带 `/usr/bin/python3` 的
发行版镜像并允许 bwrap 建 userns。

## 5. 全量 `npm test`（`ba0e5cbcd`）

### 5.1 方法

`npm test` 的真实定义（`package.json`）：

```
cross-env NODE_ENV=test BIOGENIUS_TEST_MODE=1 \
  tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/*.test.ts
```

`tests/*.test.ts` 共 **439** 个文件。为了在容器里留下可分段核对的证据，按文件名排序
切成 11 批、每批 40 个文件**串行**执行，参数与 `npm test` 完全一致（等价于原命令；
拆分方式见 `run/04-node-npm-test-batches.sh`）。**这不是 CI 任务**：`ci-linux.yml` 只跑
4 个套件，`ci-gcp.yml` 跑 curated 18 个，`ci.yml`/`agent-guards.yml` 各跑部分套件；
只有手册 §3.4 要求本地跑全量 `npm test`。

### 5.2 干净克隆的基线（无任何本地环境补齐）

| 批次 | 文件数 | tests | pass | fail | 退出码 |
|---|---|---|---|---|---|
| 1 | 40 | 336 | 333 | 2 | 1 |
| 2 | 40 | 342 | 333 | 8 | 1 |
| 3 | 40 | 343 | 326 | 17 | 1 |
| 4 | 40 | 338 | 322 | 2 | 1 |
| 5 | 40 | 420 | 416 | 4 | 1 |
| 6 | 40 | 370 | 337 | 33 | 1 |
| 7 | 40 | 322 | 215 | 32 | 1 |
| 8 | 40 | 249 | 224 | 12 | 1 |
| 9 | 40 | 414 | 385 | 5 | 1 |
| 10 | 40 | 401 | 378 | 23 | 1 |
| 11 | 39 | 309 | 290 | 15 | 1 |
| **合计** | **439** | **3844** | **3559** | **153** | 全 1 |

（另有 10 个 `# skipped`，均为环境门控的 SKIP，不计入失败。）

失败落在 **60 个文件**（另有 1 个 `.cjs` 是被别的套件 spawn 出来的嵌套失败：
`tests/payment-reconciliation-safety.test.cjs`，不在 `tests/*.test.ts` 里）。

### 5.3 按文档补齐本地环境后再跑（只重复跑 60 个失败文件）

| 环境补齐 | 内容 |
|---|---|
| **S1** | `cp .env.example .env`（= 仓库文档的本地开发步骤；`.env` 被 `.gitignore` 忽略，只在容器内生成，**未提交**）→ 提供 `DATABASE_URL="file:./dev.db"` 等本地默认值 |
| **S2** | 给容器补 `python` 命令（`ln -s $(which python3) /usr/local/bin/python`）；CI 由 `actions/setup-python` 提供，`node:22-bookworm` 只有 `python3` |
| **S3** | `npx prisma db push --skip-generate`（= 本地 `npm run db:push`，生成 `prisma/dev.db`） |

结果：

1. 补齐 S1+S2 后重跑 60 个失败文件：**7 个转绿**（全部是 `spawnSync python ENOENT`
   一类）：`organization-audit-logger`、`organization-audit-schema`、
   `organization-authorization-matrix`、`organization-rbac-quota-races`、
   `organization-reservation-schema`、`organization-summary-role-guards`、
   `reference-admin-api`。
2. 在这 7 个之外再补 S3 重跑剩余 54 个：**没有新增转绿**，仍有 54 个套件红。
3. **没有在 S1–S3 之后重跑全量**（时间成本），因此不能声称「其余套件全部为绿」——只
   能说「基线里失败的 60 个文件中，7 个被环境补齐修好，其余 53 个仍红」。

原始数据：`run/results.tsv`（11 批）、`run/rerun-results.tsv`（第一轮 61 个）、
`run/rerun2-results.tsv`（第二轮 54 个）、`run/final-failing-causes.csv`。

## 6. 失败分类

### 6.1 环境/搭建缺口（可复现，已按上面 S1–S3 或换镜像解决）

| 缺口 | 表现 | 处理 |
|---|---|---|
| 干净克隆没有 `.env` | `Environment variable not found: DATABASE_URL.`（Prisma Client 构造时） | S1：`cp .env.example .env` |
| `python` 不在 PATH | `spawnSync python ENOENT`（14 个文件命中） | S2：补 `python`（CI 由 setup-python 提供） |
| 本地没有 sqlite 库/表 | `close_schema_not_ready` / `prestart_fence_schema_not_ready` 一类（部分） | S3：`npx prisma db push`（对本次 54 个剩余失败未产生新增转绿，见 §5.3） |
| `python:3.12-slim` 缺 `/usr/bin/python3` + 默认 seccomp 禁 userns | `authorized_sandbox_unavailable`（503） | 用 Ubuntu 24.04 + `--privileged` + system python3.12（§4.1） |
| 图表类套件需要 numpy/matplotlib（`ci.yml` 的 settle-and-figures 作业会 `pip install`） | `analysis-script`、`plot-volcano` 报缺 `out/figures/volcano.svg` 一类 ENOENT | 本次**未装**，因此这两个套件记为「环境不足，未定性」 |
| Python worker 模块路径/版本（`host_offload`） | `wgs-wes-call` 报 `ModuleNotFoundError: No module named 'host_offload'` | 未定性；需要和 `BIOGENIUS_BIOMNI_TOOL_PYTHON`/PYTHONPATH 一起试 |

### 6.2 真实的历史遗留失败（与本次 SHA 无关，代码/测试自身不一致）

明确能指认原因、且**没有任何 workflow 会跑到**的：

| 套件 | 一行原因 | 状态 |
|---|---|---|
| `tests/a1-capabilities.test.ts` | 断言 `/never claim full Biomni parity/i`，源码（`src/lib/agent/a1-loop.ts:126`）在品牌改名后是 `never claim full BioAgent parity` | **已随 PR #559 修复**（current main 上该套件绿） |
| `tests/a1-execution-grant-store.test.ts` | 临时 schema 把 `prisma/schema.prisma` 中 `model AgentExecutionGrant {` 之后的**整段尾巴**都复制进单模型 schema，尾巴里的模型引用前面定义的 `User` 等类型 → `prisma db push` P1012 | **已随 PR #559 修复** |
| `tests/agent-eval.test.ts` | import `../src/lib/agent/decide`，该文件在树里不存在 | 未修（结构性问题） |
| `tests/policy.test.ts` | import `../src/lib/agent/policy`，该文件在树里不存在 | 未修（结构性问题） |
| `tests/literature-pdf.test.ts` | `runBioAgentTool is not a function`（测试引用的导出已不存在） | 未修（结构性问题） |
| `tests/organization-member-management.test.ts` | `patch is not a function`（测试自己的 mock 辅助 API 对不上） | 未修 |
| `tests/t35-prisma-api.test.ts` | 默认 python 是写死的开发机绝对路径 `C:\Users\LC\.cache\codex-runtimes\…\python.exe`，Linux 上根本无法启动 | **PR #559 已去掉绝对路径**；该套件仍红（断言 200，实际 400），**不声称修好** |
| `tests/payment-reconciliation-safety.test.cjs`（被其他套件 spawn） | `Cannot destructure property 'walletAuthority' of 'imports.@/lib/control/wallet-authority' as it is undefined` | 未修 |
| `tests/payment-reconcile.test.ts` | `control_payment_recipient_binding_unavailable`（需要 control 服务配置/令牌） | 未修 |
| `tests/real-go-authoritative-caller.test.ts` | 子测试 `cancelled`（`fetch failed`，需要 Go control 服务在跑） | 未修 |

### 6.3 剩余 54 个套件（未逐个定性；其中 `*_schema_not_ready` 家族已被远端 CI 证实）

下列套件在「S1–S3 都已补齐」的容器里仍然红。**§12.4 记录了一条重要的远端反证**：
`close_schema_not_ready` 家族在 GCP runner 上同样失败，所以它们不是本机环境问题。
`CI-covered` 列写的是包含该套件的 workflow：

| 套件 | 首个观察到的失败 | CI-covered |
|---|---|---|
| `adapter-state` | Prisma/`DATABASE_URL` 相关子测试失败 | — |
| `agent-approval-close-fence` | `close_schema_not_ready` 类断言 | — |
| `agent-artifact-archive` | `artifact archive route (Node HTTP disconnect)` 子测试失败 | biomni-integration |
| `agent-runtime-billing` | `close_schema_not_ready`（10 个子测试）；**远端 agent-guards 同样失败** | agent-guards |
| `api-chat-contract` | `Cannot read properties of null (reading 'autoStart')` | — |
| `api-route-smoke` | route inventory 断言 | — |
| `api-sse-contract` | `Cannot read properties of null (reading 'autoStart')` | — |
| `atlas-ops-api` | `locking protocol` 断言 | — |
| `biomni-admin-data-integrity` | `BioAgent admin delivery matrix` 子测试失败 | — |
| `biomni-tool-readiness` | 夹具/项目断言失败 | — |
| `chat-memory` | `ChatPane remembers the thread` 断言 | — |
| `checkout-client` | `PayPanel checkout wiring` 断言 | ci |
| `control-approve-http` | `flag-on HTTP approve` 断言 | — |
| `control-auth-headers` | dedicated auth proxy 断言 | — |
| `go-authoritative-caller-matrix` | `close_schema_not_ready`（15 个子测试） | agent-guards |
| `heroui-adopt-wave` | UI 断言 | agent-guards |
| `heroui-login` | UI 断言 | agent-guards |
| `heroui-removal` | UI 断言 | agent-guards |
| `organization-billing-integration` | `close_runtime_binding_unknown` | — |
| `organization-runtime-approval-chain` | close-fence 断言 | — |
| `organization-runtime-billing-chain` | `close_schema_not_ready` | — |
| `organization-scoped-api` | close/schema 断言 | agent-guards |
| `organization-usage` | `close_job_missing` | agent-guards |
| `pipeline-reference-ui` | UI 断言 | — |
| `plan-nl-confirm` | 断言失败 | — |
| `plot-volcano` | 缺 `out/figures/volcano.svg`（需 matplotlib） | — |
| `run-admission-db` | DB 断言 | — |
| `runtime-execution-provenance` | `prestart_fence_schema_not_ready` | — |
| `runtime-funding-origin` | DB/close 断言 | — |
| `runtime-never-started-cancel` | close 断言（8 个子测试） | — |
| `runtime-organization-reservation-status` | close 断言（5 个子测试） | — |
| `scheduled-task-executor` | 断言失败 | — |
| `scientific-dialogue-api` | 断言失败 | — |
| `self-improve-fallback` | 断言失败 | — |
| `skill-gaps` | 断言失败 | — |
| `skills-catalog` | 断言失败 | — |
| `sku-batch-b-e2e` | 断言失败 | — |
| `sqlite-additive` | DDL/加法迁移断言 | agent-guards |
| `tianhe` | adapter 默认值断言 | — |
| `tianhe-runtime-contract` | 断言失败 | — |
| `verified-execution.e2e` | `provenance_schema_not_ready` | agent-guards |
| `welch-fallback` | 断言失败 | — |
| `wgs-wes-call` | `ModuleNotFoundError: host_offload` | — |
| `agent-eval` | 见 §6.2（import 不存在的模块） | — |
| `policy` | 见 §6.2（import 不存在的模块） | — |
| `a1-capabilities` | 见 §6.2（品牌文案断言，PR #559 已修） | — |
| `a1-execution-grant-store` | 见 §6.2（P1012 夹具，PR #559 已修） | biomni-integration |
| `analysis-script` | 缺 figure 产物（需 numpy/matplotlib） | — |
| `biomni-tool-readiness` | 夹具/项目断言失败 | — |
| `literature-pdf` | 见 §6.2（`runBioAgentTool is not a function`） | — |
| `organization-member-management` | 见 §6.2（`patch is not a function`） | — |
| `payment-reconciliation-safety.test.cjs` | 见 §6.2（嵌套失败） | — |
| `t35-prisma-api` | 见 §6.2（已去写死路径，仍红） | — |

> 注：`*_schema_not_ready` 一类（`close_schema_not_ready`、`prestart_fence_schema_not_ready`、
> `provenance_schema_not_ready`）出现在 7 个套件里，表现为「测试夹具建出的 sqlite 与源码
> 里期望的 DDL 规范化后不一致」。2026-11-10 的远端运行（§12.4）证明它在 GCP runner 上
> 也失败，因此是**真实的历史遗留失败**，不是本机容器环境产物；仍然没有做 `git bisect`
> 归因到具体提交。

## 7. 本次提交的 3 个小修复（已随 PR #559 合并，squash commit `1d64b767d`）

| 文件 | 内容 | 复验 |
|---|---|---|
| `tests/a1-capabilities.test.ts` | 断言改成 `never claim full BioAgent parity`（品牌改名后的源码真实文案；brand 门禁禁止 Biomni 品牌回到文案） | `npx tsx --test tests/a1-capabilities.test.ts` → 退出码 0 |
| `tests/a1-execution-grant-store.test.ts` | 只复制 `AgentExecutionGrant` 单个 model 块进临时 schema，不再带上引用 `User` 的后续模型 | `npx tsx --test tests/a1-execution-grant-store.test.ts` → 退出码 0 |
| `tests/t35-prisma-api.test.ts` | 去掉开发机绝对路径，默认用平台解释器名（`python`/`python3`），保留 `T35_PYTHON` 覆盖 | harness 能启动；套件仍红（断言 200、实际 400），**不声称修好** |

同 3 个文件在 `79a215bf3` 的全新树上重放：`npx tsc --noEmit` 退出码 0，
`a1-capabilities`、`a1-execution-grant-store` 退出码 0（`logs/final-node/tsc-with-fixes.log`、
`fix-recheck-*.log`）。

## 8. 远端 CI 现状（截至 2026-11-10 00:10Z 左右；只列 `gh` 实际返回的状态）

| SHA | workflow | run ID | 状态 |
|---|---|---|---|
| `ba0e5cbcd` | sku-matrix | 42662697103 | completed **success** |
| `ba0e5cbcd` | ci-gcp | 42662696939 | completed **cancelled** |
| `ba0e5cbcd` | public-brand | 42662696994 | completed **cancelled** |
| `ba0e5cbcd` | ci / ci-linux / agent-guards / biomni-integration | 42662697240 / 42662697257 / 42662697578 / 42662697137 | pending，随后被更新的 main 推送挤掉/取消 |
| `79a215bf3` | ci-gcp | 42668913649 | queued（本记录未观察到完成） |
| `79a215bf3` | sku-matrix | 42668913399 | completed **success** |
| `1d64b767d`（PR #559 合并提交） | ci-gcp | 42719475160 | completed **success** |
| `1d64b767d` | public-brand | 42719475152 | completed **success** |
| `f2adc18b6` | **ci-gcp** | **42720339524** | **completed success** ✅（step 级：npm ci / Typecheck / Authoring gates / Curated release gate 全 success） |
| `f2adc18b6` | sku-matrix | 42720339771 | completed **success** |
| `f2adc18b6` | ci-linux / ci / public-brand / biomni-integration | 42720339652 / 42720339742 / 42720339716 / 42720339544 | queued |
| `f27708192` | ci-gcp | 42723621153 | completed **success** ✅ |
| `f27708192` | **agent-guards** | 42723621552 | completed **failure** ❌（详见 §12.4） |
| `f27708192` | ci-linux / ci / public-brand / biomni-integration | 42723621200 / 42723621793 / 42723621682 / 42723621607 | completed **cancelled**（被下一次 main 推送挤掉） |
| `f27708192` | sku-matrix | 42723621251 | queued |
| `2d833e34`（当时的 main） | ci-gcp / ci / ci-linux / public-brand / biomni-integration / sku-matrix | 42724558527 / 42724558474 / 42724558446 / 42724558461 / 42724558457 / 42724558466 | pending |

runner 情况：3 台 Windows runner 仍 offline；唯一 Linux runner `biomni-a1`
（`[self-hosted, Linux, X64, gcp-build]`）online 且 busy。

**A2 的远端条件已在 `f2adc18b6` 上满足**（`ci-gcp` run 42720339524 completed success，
同一 SHA）；本记录不伪造其他 run ID。

## 9. 未验证 / 不做声明

- **最终 SHA 的本机容器复跑没有完成**：`f2adc18b6`/`f27708192`/`2d833e34` 上都没有新的
  本机 Linux 容器证据，原因是宿主机 Docker Desktop 在 2026-11-10 02:30Z 前后故障
  （详见 §12.3）。本机容器证据只覆盖 `ba0e5cbcd` 与 `79a215bf3`。
- **`f2adc18b6` 的 python-suites 未被证明**：远端 `ci-linux` 在该 SHA 上仍是 queued；
  本机无法复跑（同上）。`ba0e5cbcd`/`79a215bf3` 上 8/8 通过。
- **没有**全绿的全量 `npm test`：干净克隆 153 个断言失败；S1–S3 后仍有 53 个
  `tests/*.test.ts` + 1 个嵌套 `.cjs` 红（§5.3、§6）。远端 agent-guards 在 `f27708192`
  上也失败（§12.4），说明这些不是本机环境产物。
- **没有**对剩余失败做 `git bisect` / `git log -S` 归因（方案 §3 A2 第 3 步要求）。
- **没有**跑这些套件：`ci.yml` 的 settle-and-figures（需要 numpy/matplotlib + python
  figure 测试）、payments 全组、go-owned-postgres（需要 Go + PostgreSQL）、
  `tests/figure-publication.test.py`、`public-brand` 的 `node --test` 变体、浏览器
  像素类测试。Windows 本机结果**没有**用于验收。
- **没有** `main` 上「7 个 workflow 全部 completed success」的证据（A1 未完成，§12.5）。
- **没有**真实模型/API 调用，**没有**访问生产，**没有**提交任何 token/密钥
  （`.env` 只在容器内由 `.env.example` 生成，未进 git）。

## 10. 复现步骤（简洁版）

```bash
# 1) 起容器（仓库私有，clone 需要 repo-scoped token；token 只走环境变量）
docker run -d --name a2node -v E:\ResDomain\_evidence\a2-20261110:/out node:22-bookworm sleep infinity
docker run -d --name a2py3 --privileged -v E:\ResDomain\_evidence\a2-20261110:/out ubuntu:24.04 sleep infinity

# 2) node 侧
docker exec -e GH_TOKEN=<repo-scoped-token> a2node bash -c '
  git -c credential.helper=/out/run/git-cred.sh clone https://github.com/lcviovoiv-bot/BioGenius.git /work/repo &&
  cd /work/repo && git checkout <SHA> &&
  npm ci &&
  npx tsx scripts/prisma-generate-windows.ts &&
  npx tsc --noEmit &&
  node scripts/check-public-brand.mjs &&
  node scripts/check-sku-matrix.mjs &&
  npm run check:catalog-drift &&
  node scripts/check-reviewed-ci-coverage.mjs --strict'

# 3) python 侧（Ubuntu 24.04 + bwrap）
docker exec a2py3 bash -c 'apt-get update -y && apt-get install -y git bubblewrap python3 ca-certificates'
# 然后在容器内 clone 同 SHA，逐条运行 §4 的 8 条命令

# 4) 全量 npm test（就地复现原始命令；本记录是 40 文件一批串行）
docker exec a2node bash -c 'cd /work/repo && cp -n .env.example .env && \
  ln -s "$(which python3)" /usr/local/bin/python && npx prisma db push --skip-generate && \
  env NODE_ENV=test BIOGENIUS_TEST_MODE=1 npx tsx --import ./scripts/test-env.ts \
  --test --test-concurrency=1 tests/*.test.ts'
```

## 11. 证据索引

| 路径（`E:\ResDomain\_evidence\a2-20261110\`） | 内容 |
|---|---|
| `run/results.tsv` | `ba0e5cbcd` node 侧所有命令 + 11 个测试批次（名称、UTC 起止、退出码、日志路径） |
| `run/rerun-results.tsv` / `run/rerun2-results.tsv` | 失败文件定向重跑（S1+S2、再 S3） |
| `run/py-results.tsv` / `run/py-ubuntu-results.tsv` / `run/final-py-results.tsv` | python 三套运行 |
| `run/final-node-results.tsv` | `79a215bf3` node 侧命令 |
| `run/final-failing-causes.csv` | 剩余失败套件 + 首个错误摘要 |
| `run/checked-out-sha.txt`、`final-node-sha.txt`、`final-py-sha.txt` | 容器内 `rev-parse HEAD` |
| `run/latest-node-results.tsv`、`run/latest-py-results.tsv` | 被 Docker 故障中断的 `d635de229` 尝试（只有 clone/checkout 完成，**不作为证据**） |
| `logs/node/`、`logs/final-node/`、`logs/py/`、`logs/py-ubuntu/`、`logs/final-py/` | 原始 stdout/stderr |
| `run/lib.sh` 等脚本 | 记录/复跑脚本（`git-cred.sh` 只读 `GH_TOKEN` 环境变量，不含密钥） |

## 12. 最终 SHA 的远端验收（2026-11-10 08:xx +08）

### 12.1 SHA 时间线

| SHA | 合并内容 | 远端结果 |
|---|---|---|
| `79a215bf3` | #547 CI 吞吐（workflow only） | ci-gcp queued（未观察到完成） |
| `1d64b767d` | PR #559（本文件的初版 + 3 个测试修复） | ci-gcp 42719475160 **success**、public-brand 42719475152 **success** |
| `d635de229` | #546 manifest 修复、#548 [security] A1 内核 B4 接线 | 未等到结论（被后续推送挤掉） |
| `f2adc18b6` | #565 UI 拆分 | **ci-gcp 42720339524 success**、sku-matrix 42720339771 success；ci-linux 等 4 个 queued |
| `f27708192` | #566 biomni-tools | ci-gcp 42723621153 success，**agent-guards 42723621552 failure** |
| `2d833e34` | 当时的 main | 记录时全部 pending |

自 `79a215bf3` 之后合入的 PR：#546、#548 [security]、#549、#551、#552、#553、#554、
#555、#556、#557、#559（本文件）、#565、#566。

### 12.2 远端 A2 验收（满足）

`ci-gcp` run [42720339524](https://github.com/lcviovoiv-bot/BioGenius/actions/runs/42720339524)，SHA `f2adc18b64eecbe2ba4c411ea195a9571a6d2f9a`，
job `release gate (biomni-a1)` → **success**；`gh api .../jobs` 的 step 级结果：

| step | conclusion |
|---|---|
| actions/checkout@v4 | success |
| actions/setup-node@v4 | success |
| `npm ci` | success |
| `npx tsc --noEmit`（Typecheck） | success |
| Authoring gates（4 个 gate 脚本串行） | success |
| Curated release gate（`scripts/ci-gcp-suites.txt` 18 个套件） | success |

这正是方案 §3 A2 要求的「同一 SHA 上一次远端 `ci-gcp` success 的 run ID」。

### 12.3 本机容器在最终 SHA 上的复跑：未完成（宿主机 Docker 故障）

2026-11-10 02:30Z 前后，本机 Docker Desktop 开始返回 `500 Internal Server Error`，
随后 `docker version` 挂起。处理过程（全部记录在案，未做任何伪造）：

1. 杀掉挂起的 `docker` CLI 进程，重试仍挂起；
2. 杀掉用户态 `Docker Desktop.exe` / `com.docker.backend.exe`，用
   `explorer.exe "…Docker Desktop.exe"` 重新拉起；
3. UI/backend 起来后约 30 秒又自行退出（`Docker Desktop.exe.log` 记录
   `backend process exited`），`\\.\pipe\dockerDesktopLinuxEngine` 始终未出现，
   `log/vm/init.log` 没有新的启动记录。

因此 `f2adc18b6`、`f27708192`、`2d833e34` 上**没有**新的本机 Linux 容器输出；本机容器
证据只到 `79a215bf3`（§3.2、§4.1）。**不把远端 step 结果当成本机结果，也不补造日志。**

### 12.4 远端反证：`*_schema_not_ready` 家族是真实历史遗留失败

`f27708192` 上 agent-guards run [42723621552](https://github.com/lcviovoiv-bot/BioGenius/actions/runs/42723621552)（job `129523533991`）失败，失败 step 是
`Biomni runtime, billing, recovery, administration and references`（退出码 1）。该 step 跑
`tests/agent-runtime.test.ts`、`tests/agent-runtime-billing.test.ts` 等 10 个套件；job 日志里
`agent-runtime-billing` 的 11 个子测试全部报 `close_schema_not_ready`（如
`recovers a funded approval interrupted before queueing without executing it`、
`funds an approved run: real job, frozen credits, billingJobId bound`）。

结论：本文件 §6.3 里 `close_schema_not_ready` / `prestart_fence_schema_not_ready` /
`provenance_schema_not_ready` 这一组**不是本机容器环境问题**，而是在 GCP Linux runner
上同样复现的真实失败。该失败当时阻塞了所记录提交的 agent-guards。

### 12.5 A1 状态（未完成）

- `main` 上「7 个 workflow 同一 SHA 全部 completed success」**没有任何 SHA 满足**：
  `f27708192` 上 ci-gcp success 但 agent-guards failure、4 个 workflow cancelled、
  sku-matrix queued；`f2adc18b6` 上只有 ci-gcp 与 sku-matrix success，其余 4 个 queued；
  当时 `2d833e34` 的工作流全部 pending。
- 记录将当时的积压归因于方案 §1.2 所述的单 runner 容量：只有 `biomni-a1` 一台 Linux runner，merge 速度
  远高于 runner 吞吐（O1：需要再加至少 2 台 `self-hosted, Linux, X64, gcp-build`）。
- A1 的验收（同一 SHA 7/7 success）**未达成**。

### 12.6 A2 判定（最终）

| A2 验收项 | 状态 |
|---|---|
| 全新克隆 + `npm ci` + `npx tsc --noEmit` + 4 个 authoring gate 的 Linux 输出 | **通过**：`ba0e5cbcd`、`79a215bf3` 本机容器（§3）；`f2adc18b6`、`f27708192` 由远端 ci-gcp step 级结果证明 |
| `ci-linux.yml` python-suites 8/8 | **通过**：`ba0e5cbcd`、`79a215bf3` 本机容器（§4.1）；`f2adc18b6` 远端仍排队 → **未证明** |
| 同一 SHA 一次远端 `ci-gcp` success | **满足**：`f2adc18b6` / run `42720339524`（§12.2） |
| 全量 `npm test` 全绿 | **不满足**：153 个断言失败（干净克隆），§6 清单；且远端 agent-guards 亦失败（§12.4） |

**判定：A2 的远端验收条件已满足（PASS），但带两条限定**：(a) 最终 SHA 的本机容器复跑
因宿主机 Docker 故障未完成，最终 SHA 的 python-suites 只有更早 SHA 的本机证据；
(b) 全量 `npm test` 不绿是既有测试债，不是本 SHA 引入，其中 `*_schema_not_ready` 家族已
曾导致 `f27708192` 的 agent-guards 失败。
