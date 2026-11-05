# 部署记录 · 2026-11-05 · 0.2.1（今日 A1 增量上线）

> 同日 0.2.2 覆盖了本次发布（补上 `release/0.2.1-merged` 的三个 A1 提交），线上现状见 [DEPLOYMENT-20261105-0.2.2.md](DEPLOYMENT-20261105-0.2.2.md)。

本记录描述一次**真实执行**的生产部署；所有数字来自当次命令输出，日志见 `outputs/release-20261105/`。

## 1. 目标与版本

| 项 | 值 |
|---|---|
| 目标主机 | `ubuntu@1.117.65.211`（VM-0-16-ubuntu） |
| 应用目录 | `/opt/biogenius/app` |
| 域名 | https://bioagent.cloud |
| 版本 / tag | `0.2.1` / `v0.2.1`（提交 `02278f6b8828fe2c5270bf597337106f1a02bc47`） |
| 源码 | `main@88d40048` + 一个只改 `package.json` 版本号的发布提交 |
| BUILD_ID | `xJ-zC8ItIB4gwDdo7QgpN` |
| 生产 VERSION | `02278f6b8828fe2c5270bf597337106f1a02bc47` |
| 产物 | 187.7 MB / 3225 文件（其中 payload 3224，清单自身不计）/ 0 软链；tar.gz 46.5 MB，sha256 `ade3dcb478b4454969cfb0a0a8bbd8eb4617f80437925102c4421e957262bc4d` |
| 回滚点 | `/opt/biogenius/releases/pre-0.2.1-20261105-085841`（285M，旧 BUILD_ID `_x1n9Qtb6G-KnZQPKsQic`） |
| 数据库 / 环境变量 | 无变更（`prisma/schema.prisma`、`package.json` 依赖、`deploy/` 相对线上 640881a6 均未变，`deploy.sh` 不参与本次落位） |

## 2. 本版内容

今日 `main` 只有两个提交，都是 A1 派发链：

| 提交 | 内容 |
|---|---|
| `2a5333ce` | 单次派发钳制到 100 帧准入上限：biomni 冻结 500 次调用预算，但 `A1ExecAdmission` 表 CHECK 与 guardian effect fence 都只允许 100 帧，导致 500 预算的派发在首帧前被判 `guardian_exec_budget_denied`（staging 实测 703 次）。`a1_guardian_effect_fence.py` 改为上限 100，`a1-exec-admission.ts` 的 `limits().maxCalls` 同样钳到 `EXEC_SEQUENCE_CEILING`。 |
| `88d40048` | A1 常驻控制器：新增 `a1-controller.service` 与 `a1_controller_service.py`（以 `a1-controller` 身份监听派发绑定、等 `A1StartedEffect` 后驱动一帧 exec 并自行关闭 holder），guardian launcher 支持 `finish` 方法，IPC 白名单补充 `finish`。staging 证据：控制器自动看到派发、exec 返回 `{ok:true,text:100\n}`、finish 报 `deny_committed`、容器约 10 秒内回收、run 在约 35 秒进入 `execution_unknown`。 |

线上原跑 `640881a6`（11-04 晚间 A1 修复），因此本次 Next 产物从 `640881a6` 到 `88d40048` 的差异为 **22 文件 / +511 −115**。其中真正进入应用产物的是 `a1-exec-admission.ts`、`a1-grant-authority.ts`、`agent/llm.ts`、`pipelines/real/{deps,ids,upstream-map}.ts`、`pipelines/sku-matrix.ts`、`components/workbench/biomni/*`、`i18n/messages.ts`；`services/biomni-worker/**` 属于独立 worker 主机上的进程，不由 `.next` 承载。

## 3. 为什么用隔离工作树

主克隆 `E:\BioGenius\BioGenius_WB6A_v35` 由另一个会话（WorkBuddy-4）在 07:24 与 07:59 提交，虽当时干净，但随时可能继续写入；`release-provenance.mjs` 对任何未跟踪文件都会判 `release_source_dirty`。因此：

1. `git worktree add E:\ResDomain\_release_20261105 -b release/0.2.1-20261105 88d40048`；
2. 在该树只提交 `package.json` 版本号 → `02278f6b`，打 `v0.2.1`；
3. 构建前确认 `git status --porcelain=v1 --untracked-files=all` 为空。

**踩坑（可复用）**：`node_modules` 最初用目录联接指向 `BioGeniusIntegration/node_modules`，Turbopack 直接报 `Symlink [project]/node_modules is invalid, it points out of the filesystem root`（`release_build_failed`）。改成在构建树内实体复制（robocopy，908 MB / 55055 文件）后构建通过。**构建树里的 `node_modules` 必须是实体目录，不能是指向树外的 junction。**

## 4. 门禁（构建前，仓库根）

| 门禁 | 命令 | 结果 |
|---|---|---|
| Prisma Client | `npm run prisma:generate` | exit 0 |
| 类型 | `npx tsc -p tsconfig.json --noEmit` | exit 0 |
| 目录漂移 | `npm run check:catalog-drift` | exit 0 |
| 品牌 / SKU | `node scripts/check-public-brand.mjs`；`node scripts/check-sku-matrix.mjs` | exit 0 / exit 0 |
| 四套 guard（带 skip） | geo-public、production-gates、sqlite-additive、formal-use | 25 例：22 通过、3 失败（全部在 `sqlite-additive`，见下） |
| 四套 guard（**去掉** skip，CI 同参数） | geo-public、production-gates | 14 例 14 通过、0 失败 |
| 本次改动测试 | `a1-plan-resource-limits`、`a1-dispatch-authority`、`a1-dispatch-envelope`、`a1-grant-authority-routes`、`runtime-biomni-usage-funding`、`a1-approved-content-resolver`、`batch-j-fail-closed`、`sku-matrix`、`biomni-adapter-outcome` | 89 例：87 通过、0 失败 |

**既有环境红（非本次引入）**：`tests/sqlite-additive.test.ts` 3 例失败，原因是本机没有可用 `bash.exe`（`C:\Windows\System32\bash.exe` 是坏掉的 WSL 存根，全部 `bash <script>` 调用失败），与 `docs/VERIFICATION-20261010.md` 记录的基线一致；本次改动不涉及 sqlite 加列脚本。本机不存在 Git Bash（`git-portable`、`MinGit\usr\bin`、`Program Files\Git` 均无 `bash.exe`），无法在本机复绿。

## 5. 构建、打包、落位

1. `CODEBUDDY_SAFE_DELETE_ENABLED=0 node deploy/tencent-cloud/release-provenance.mjs build` → `[release] source=02278f6b8828fe2c5270bf597337106f1a02bc47 build=xJ-zC8ItIB4gwDdo7QgpN`，exit 0。
2. `release-provenance.mjs stage` 到空目录 → `source=02278f6b… build=xJ-zC8ItIB4gwDdo7QgpN`，**软链 0**、3225 文件、187.7 MB。
3. `tar czf` → 46.5 MB；`scp` 上传 9 秒；远端 `sha256sum` 与本地一致（`ade3dcb4…`）。
4. 回滚点：`sudo cp -a /opt/biogenius/app/.next /opt/biogenius/releases/pre-0.2.1-20261105-085841`（285M），落位前完成。
5. 远端解包：3225 文件、0 软链；`rsync -a --delete --exclude "/cache/"` 落位，`chown -R biogenius:biogenius`，写 `VERSION=02278f6b…`。
6. 落位后 `BUILD_ID=xJ-zC8ItIB4gwDdo7QgpN`、3225 文件、0 软链；磁盘 `/` 仍有 3.3G 可用。
7. `systemctl restart biogenius` + `biogenius-gateway` → 两者 `active`。

## 6. 冒烟证据（阻断式）

| 检查 | 结果 |
|---|---|
| `VERSION` / `BUILD_ID` | `02278f6b…` / `xJ-zC8ItIB4gwDdo7QgpN` |
| 服务 | `biogenius` active、`biogenius-gateway` active |
| 新代码进入产物 | 含 `runtime_funding_epoch_mismatch` 的 server chunk 14 个；含 `exec_sequence_unavailable` 的 2 个 |
| `GET /`（本机 3000） | 200 |
| `GET /login`（本机 3000） | 200 |
| 网关 `/health` | `{"ok":true,"llm":true,"gatewayTokenConfigured":true,...}` |
| `GET https://bioagent.cloud/` | 200 |
| `GET https://bioagent.cloud/login` | 200 |
| `GET https://bioagent.cloud/api/bioskills` | 200 |
| `POST /api/auth/login`（demo 账号） | 200，返回 `user-demo` |
| `Cannot find module` 计数（10 分钟内） | 0 |
| 错误级日志行（10 分钟内） | 0 |
| nginx 近 3000 行 5xx | 0 |

结论：`SMOKE_PASS`。

## 7. 回滚

```bash
# 在目标机上
sudo rsync -a --delete --exclude '/cache/' \
  /opt/biogenius/releases/pre-0.2.1-20261105-085841/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
echo 640881a63689c61e6dbfc231e2d6300037508d10 | sudo tee /opt/biogenius/app/VERSION
sudo systemctl restart biogenius
```

回滚只需切产物：本版无数据库迁移、无环境变量变更、无依赖变更。回滚后重跑 §6 的 200 检查与 `BUILD_ID` 比对（旧值 `_x1n9Qtb6G-KnZQPKsQic`）。

## 8. 遗留

- **`release/0.2.1-merged` 上仍有 3 个 A1 提交未进 `main`**：`c52ad10b`（resolver 接受 biomni 确认的计划）、`bdf8b1de`（adapter/worker 失败点日志）、`ebd9c98d`（docker socket 路径 realpath + 无暂存输入派发）。它们只影响 `services/biomni-worker/**`，不在 `.next` 产物里，本次未纳入；要发到 worker 主机需另行合并并处理与 `main` 在 `worker.ts`、`a1-approved-content-resolver.ts` 上的冲突。
- **服务器源码树落后于产物**：`/opt/biogenius/app` 的 git HEAD 仍是 `9978dfdb`（且 `package.json`、`prisma/schema.prisma` 等有本地改动），而 `.next` 与 `VERSION` 已是 `02278f6b`。本次是产物-only 落位（沿用既有做法），没有 `git fetch/reset`；若要消除漂移，需要一次带网络与依赖检查的 `deploy.sh` 流程。
- **钱包仍是 Go-only**：`BIOGENIUS_CONTROL_PROXY=0` 且 `biogeniusd` inactive，钱包写路径按设计 fail-closed。本次未改钱包代码，但 A1 的 grant 资金在 biomni 门禁下改为走用量计费（`aebe01a1`，随本版进入产物），首次真实 A1 付费运行前应在预发复核。
- **本地 `main` 未推送**：`origin/main` 仍在 `77966eec`，今日两个提交与本版 tag 只在本地。
- `tests/sqlite-additive.test.ts` 的 3 例失败是本机缺 `bash` 的既有环境红，不是本版引入。
