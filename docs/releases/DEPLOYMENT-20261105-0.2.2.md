# 部署记录 · 2026-11-05 · 0.2.2（补上三个 A1 派发修复）

同日第二次发布。0.2.1 只带今日 `main` 的两个提交；本次把 `release/0.2.1-merged` 上一直没进 `main` 的三个 A1 提交并入，使线上等于 `main` 最新。证据见 `outputs/deploy/Z4jz2pXQOaxwd7m7jVw7D/`。

## 1. 目标与版本

| 项 | 值 |
|---|---|
| 目标主机 | `ubuntu@1.117.65.211` |
| 应用目录 | `/opt/biogenius/app` |
| 域名 | https://bioagent.cloud |
| 版本 / tag | `0.2.2` / `v0.2.2`（提交 `9a17fa3c4afc581204f775bdab5c5443ed669499`） |
| 源码 | `main@9a17fa3c`（= `88d40048` + 0.2.1 发布提交 + 部署记录 + `merge release/0.2.1-merged` + 0.2.2 版本号提交） |
| BUILD_ID | `Z4jz2pXQOaxwd7m7jVw7D` |
| 生产 VERSION | `9a17fa3c4afc581204f775bdab5c5443ed669499` |
| 产物 | 187.7 MB / 3225 文件 / 0 软链；tar.gz 46.5 MB，sha256 `b42bdc13f280bdd109a23a707438ac1f3b6601270e0e9bf08b388ddf36e3c758` |
| 回滚点 | `/opt/biogenius/releases/pre-0.2.2-20261105-091555`（199M，旧 BUILD_ID `xJ-zC8ItIB4gwDdo7QgpN` = 0.2.1） |
| 数据库 / 环境变量 / 依赖 | 无变更，产物-only 落位 |

## 2. 合并进 main 的三个提交

合并在 `release/0.2.1-20261105` 上做（`git merge --no-ff release/0.2.1-merged`），**无冲突**：`main` 自 `ea221efa` 分叉后没有再动过这四个文件，此前的「会冲突」担心不成立，实测 `ort` 策略直接合入，21 插入 / 8 删除。

| 提交 | 内容 | 是否进 `.next` |
|---|---|---|
| `c52ad10b` | `a1-approved-content-resolver.ts`：biomni 模式原地批准留下 `confirmed` 状态，解析器原来只认 `locked`，现两者都算「已批准且不可变」；批准证据与 input-hash 校验仍在下面逐字节绑定 | 是 |
| `bdf8b1de` | `adapter.ts` / `worker.ts`：派发路径补三处失败点日志（execute POST 失败、非 2xx、ack 不合法、worker 执行异常） | 否（worker 进程） |
| `ebd9c98d` | `a1_guardian_restricted_engine.py`：docker socket 先 `realpath` 再做父目录链校验；无暂存输入的派发按空快照处理，不再直接判失败 | 否（guardian 进程） |

合并后 `main` 顶到 `9a17fa3c`（含 0.2.1 的版本提交与部署记录，`main` 与 `release/0.2.1-20261105` 同一线），本地 `origin/main` 仍在 `77966eec`，尚未推送。

## 3. 门禁

| 门禁 | 结果 |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | exit 0 |
| `npm run check:catalog-drift` | exit 0 |
| 相关测试（`a1-approved-content-resolver`、`approved-a1-input-staging`、`a1-dispatch-authority`、`a1-dispatch-envelope`、`a1-dispatch-worker`、`biomni-adapter-outcome`、`agent-runs-biomni-gate`、`production-gates`、`geo-public`） | 67 例 67 通过、0 失败 |

0.2.1 那一轮已跑过 `prisma:generate`、品牌/SKU、四套 guard 与 CI 同参数 guard；本次变更不触碰目录、品牌、sqlite 脚本，故未重跑。`tests/sqlite-additive.test.ts` 的 3 例仍是本机无 `bash.exe` 的既有环境红。

## 4. 构建与落位

1. `release-provenance.mjs build` → `source=9a17fa3c4afc581204f775bdab5c5443ed669499 build=Z4jz2pXQOaxwd7m7jVw7D`，exit 0（构建树实体 `node_modules`，未再用 junction）。
2. `stage` → 0 软链、3225 文件、187.7 MB；`tar czf` → 46.5 MB，sha256 `b42bdc13…`。
3. `scp` 上传，远端 `sha256sum` 与本地一致。
4. 回滚点 `pre-0.2.2-20261105-091555`（199M，落位前的 0.2.1 产物）先建好。
5. `rsync -a --delete --exclude "/cache/"` 落位 → `BUILD_ID=Z4jz2pXQOaxwd7m7jVw7D`、3225 文件、0 软链；`chown biogenius`；`VERSION=9a17fa3c…`。
6. `systemctl restart biogenius` + `biogenius-gateway` → 均 `active`（09:16:04 CST）。

## 5. 冒烟（阻断式）

| 检查 | 结果 |
|---|---|
| `VERSION` / `BUILD_ID` | `9a17fa3c…` / `Z4jz2pXQOaxwd7m7jVw7D` |
| 服务 | `biogenius` active、`biogenius-gateway` active |
| 本机 `GET /`、`GET /login`（:3000） | 200 / 200 |
| 网关 `/health` | `{"ok":true,"llm":true,"gatewayTokenConfigured":true,...}` |
| 公网 `/`、`/login`、`/api/bioskills` | 200 / 200 / 200 |
| `POST /api/auth/login`（demo 账号） | 200，返回 `user-demo` |
| 新代码标记（`runtime_funding_epoch_mismatch` / `exec_sequence_unavailable`） | 14 / 2 个 server chunk |
| `Cannot find module`（30 分钟内） | 0 |
| 错误级日志（30 分钟内） | 0 |
| nginx 近 3000 行 5xx | 0 |

结论：`SMOKE_PASS`。重启后 30 分钟复检结果一致。

## 6. 回滚

```bash
sudo rsync -a --delete --exclude '/cache/' \
  /opt/biogenius/releases/pre-0.2.2-20261105-091555/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
echo 02278f6b8828fe2c5270bf597337106f1a02bc47 | sudo tee /opt/biogenius/app/VERSION
sudo systemctl restart biogenius
```

回滚后核对应回到 `BUILD_ID=xJ-zC8ItIB4gwDdo7QgpN`（快照自带，不要手写 `BUILD_ID` 文件）。

## 7. 与 `main` / `origin` 的对齐

发布后把远端拉齐，`main` 现在是 `5a1fbe64`：`9a17fa3c` + 部署记录 + `merge origin/main`（PR #479 的 Linux CI 作业 + 2026-11-05 的 9 个 biomni 文档提交）。

```
git diff --stat 9a17fa3c HEAD -- src prisma package.json package-lock.json public \
  next.config.ts postcss.config.mjs tsconfig.json services deploy
# 空
```

即 `main` 与线上产物之间只剩文档、`.github/workflows/` 和 `tests/test_ci_owned_postgres.py`，**运行时代码逐字节相同**，所以没有为这次同步重建产物：线上一版仍是 `source=9a17fa3c build=Z4jz2pXQOaxwd7m7jVw7D`。`origin/main` 已被 `main` 完全包含（`main` 领先 11 个提交、落后 0 个），但**尚未推送**。

## 8. 生产源码树对齐（同日补充动作）

排查「源码树落后于产物」时发现：这台机器上 **4 个常驻 unit，只有 Next 从 `.next` 跑**，另外三个直接执行源码树里的文件。

| unit | 启动命令 | 代码来源 |
|---|---|---|
| `biogenius` | `node node_modules/next/dist/bin/next start` | `.next` 产物 |
| `biogenius-gateway` | `vendor/biogenius/.venv/bin/python -m uvicorn gateway:app` | `vendor/biogenius/`（632M，**零漂移**） |
| `biogenius-broker` | `/usr/bin/python3 services/biomni-worker/ledgered_broker_http.py` | 源码树 `services/` |
| `biogenius-agent-worker` | `node_modules/.bin/tsx scripts/agent-run-worker.ts` | 源码树 `src/lib/**`，运行时现场解释 |

所以「HEAD 停在 `9978dfdb`、`.next` 已是 `9a17fa3c`」不是记录问题，而是版本错配。逐层核实后结论比表面好得多：

| 层面 | 数量 |
|---|---|
| `git status` 报告的工作区修改 | 739 |
| 其中只差行尾（CRLF vs LF） | 687 |
| 真正内容不同（`git diff -w`） | 50 |
| **这 50 个里内容已经等于新版本 `9a17fa3c` 的** | **47** |
| 真正落后于新版本、需要修正的 | **3** |

这 3 个都是旧版而非定制改动：`a1-approved-content-resolver.ts` 缺 `confirmed` 接受、`worker.ts` 缺执行失败日志行、`BiomniWorkbench.tsx` 还留着已被 `ea221efa` 删除的 followup 卡。

处置（没有依赖 GitHub 凭据，用 bundle 传提交）：

1. 备份到 `/opt/biogenius/backups/source-sync-20261105-092538`：`worktree-full.patch`（11.6MB）、`content-only.patch`（184KB）、`status.txt`、`untracked-files.tgz`。**先备份再 reset。**
2. `git bundle` → scp → 服务端 `git fetch` → 校验 sha 与目标一致后 `git reset --hard 4b5e24ee`。
3. 只重启 `biogenius-broker` 与 `biogenius-agent-worker`（gateway 的 `vendor` 无漂移，不动它）。
4. 给 app 树打标记 `deploy-2026-11-05-0.2.2`（沿用已有的 `deploy-*` 惯例）。

结果：`tracked_modified=0`；三个文件哈希与发布版本逐字节一致；`.env`（11-04 12:12）与 `prisma/dev.db`（2.5M）未被触碰；4 个 unit 全部 `active`；3000/43128/18791 均在监听；站点 `/`、`/login`、`/api/bioskills` 均 200；worker 重启后 `[agent-worker] started pollMs=2000`、broker/app 近 5 分钟错误级日志 0。

**顺带修掉一个隐患**：agent-worker 的入口 `scripts/agent-run-worker.ts` 从来没进过 git（2026-10-30 手工放在服务器上，untracked）。任何重建或 `git clean` 都会删掉它、导致 unit 起不来。已按服务器原字节提交为 `4b5e24ee`，reset 后该文件由 git 提供。

## 9. 遗留

- **A1 guardian / controller 的 unit 不在这台机器上**：`bdf8b1de`、`ebd9c98d` 改的是 `services/biomni-worker/**` 里的 guardian/受限引擎；本机跑的是 `ledgered_broker_http.py`（broker）与 `worker.ts`（agent-worker），A1 由 `BIOGENIUS_A1_ENABLED` 关闭，guardian/controller 属于 biomni-a1 staging 那套 unit。要让 staging 用上，需要在那边单独落位。
- **服务器源码树已对齐**：`/opt/biogenius/app` 的 HEAD 现为 `4b5e24ee`（标记 `deploy-2026-11-05-0.2.2`），工作区 0 个跟踪文件被改动，剩 25 个 untracked 全是运行时状态（`.env.bak*`、`BUILD_ID`、`VERSION`、`.next.old-*`、`dev.db`）。后续发版仍只搬 `.next`，但**改动 `services/` 或 `src/lib/**` 后必须重启 broker/agent-worker**，否则又会出现同类错配。
- **`biogenius-agent-worker` 仍用 `tsx` 解释 TS，但已锁定到发布目录**：结构性错配已消除（见 §11），`tsx` 只剩「启动略慢」这一代价；若要再优化，可换成预编译产物。
- **`origin/main` 未包含本地提交**：本地 `main` 领先 `origin/main` 12 个提交（今日两个 A1 提交、两次发布提交、合并、部署记录），tag `v0.2.1`、`v0.2.2` 也只在本地。发布流程用 bundle 传提交，不依赖推送，因此不影响发版。
- 回滚点保留 `pre-0.2.1`、`pre-0.2.2` 两份（`pre-0.2.0` 已在清理中删除），`.next.old-*` 已清空，见 §10。

## 10. 磁盘清理（同日）

清理前 `/` 用 35G、剩 3.0G（93%）；清理后 **用 19G、剩 19G（51%）**。

| 目标 | 大小 | 依据 |
|---|---|---|
| `/opt/biogenius/tmp-datalake` | 12G | 2026-10-14/15 下载的 BindingDB / GENEBASS / KG 数据，已推送到天河 `/vol8/home/hnyy_lc/biomni-e1/data/data_lake`。4 个主文件在天河上**字节大小完全一致**（`6245551822` / `981751236` / `1524965298` / `1662521913`）；4 个 `.gz` 是压缩中间产物，可由主文件重建。 |
| `app/.next.old-*`（9 个） | 2.71G | 11-04 停服换目录的残留，已被 `releases/pre-*` 取代 |
| `/tmp/next-*.tgz`、`/tmp/next-*.tar.gz`、`/tmp/bg-ship-*` | 约 1.1G | 历次发版的临时上传包 |
| `/home/ubuntu/next-ship.tgz` + 两个 bundle | 48M | 本次上传残留 |
| `releases/pre-0.2.0-*` | 184M | 最旧回滚点，保留 `pre-0.2.1`、`pre-0.2.2` |
| journal vacuum 到 50M | 68M | — |

删除脚本对每个目标做前缀白名单校验（`.next.old-*`、`pre-0.2.0-*`、指定 `/tmp` 与 home 文件），不匹配即 SKIP；删除前后各查一次站点 200。删完复检：4 个 unit `active`、站点 200、`HEAD=3f924b41`、`BUILD_ID=Z4jz2pXQOaxwd7m7jVw7D`、`tracked_modified=0`。日志 `/opt/biogenius/backups/cleanup-20261105-094525.log`。

**没有动**的：`/opt/biogenius/backups/` 里的数据库备份（每日 `db-*.db.gz`、`pre-deploy-*.db.gz`、`dev.db.*`）——那是唯一的库还原路径；`biogenius.env.bak*`；`app/data`、`app/blobs`、`app/vendor`、`node_modules`。

## 11. worker / broker 根治：离开可变工作树

源码树对齐只是止血；只要 unit 还从工作树跑代码，下次发版就会重新错配。本次把两个 unit 改成从**版本化发布目录**执行，代码只可能来自某次发布的快照。完整模型见 [WORKER-RELEASE.md](WORKER-RELEASE.md)。

| 项 | 改造前 | 改造后 |
|---|---|---|
| agent-worker | `tsx /opt/biogenius/app/scripts/agent-run-worker.ts`，cwd=app | `node …/tsx/cli.mjs /opt/biogenius/worker/scripts/agent-run-worker.ts`，cwd=`worker-releases/946c32b9…` |
| broker | `python3 /opt/biogenius/app/services/biomni-worker/ledgered_broker_http.py` | 同一脚本，路径改为 `/opt/biogenius/worker/...` |
| 代码来源 | 可变工作树 | `/opt/biogenius/worker-releases/<sha>`（root 所有，只读） |
| 运行时状态 | app 目录 | 仍是 app 目录，通过软链（`node_modules`/`data`/`blobs`/`.data`/`prisma`）只有一份 |

落地步骤：`scripts/build-worker.mjs` 从 git 跟踪文件打包（944 文件 / 7.8 MB，带 `manifest.json` 记录 `sourceSha`）→ `install-worker-release.sh` 校验 sha、软链状态、**用一次性数据库冒烟**、切 `worker` 软链、重启两 unit。

验证（决定性）：把 `app/services/biomni-worker/worker.ts` 换成 `throw new Error("SHOULD_NOT_LOAD_FROM_APP_TREE")` 并重启 worker —— worker 仍 `active` 且打印 `[agent-worker] started pollMs=2000`，`cwd=/opt/biogenius/worker-releases/946c32b9…`；随后 `git checkout` 还原，`tracked_modified=0`。broker 端口 18791 正常监听，站点 200。

回滚：`ln -sfn /opt/biogenius/worker-releases/<上一版> /opt/biogenius/worker && systemctl daemon-reload && systemctl restart biogenius-broker biogenius-agent-worker`。unit 原件备份在 `/opt/biogenius/backups/units-20261105-095242/`。

**从此发版规则**：改 `src/lib/**`、`services/biomni-worker/**` 后，除了换 `.next`，还要跑一次 worker 发布并重启这两个 unit——否则 web 侧新、执行侧旧。每个版本目录约 8 MB，建议只留最近 3 个。
