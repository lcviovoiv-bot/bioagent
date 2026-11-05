---
name: biogenius-release-to-prod
description: >-
  把 BioGenius（bioagent.cloud / 腾讯云 1.117.65.211）从干净源码发布到生产：
  门禁 → 隔离构建与 release-provenance → 打包 → 上传落位 → 重启健康检查 →
  阻断式冒烟 → 证据归档与回滚。Use when 发版/上线/部署 BioGenius、跑
  build-and-ship、或排查 release-provenance、BUILD_ID 不匹配、软链死链、
  Cannot find module、生产回滚。
---

# BioGenius 发版到生产

生产机只有 2GB 内存，`next build` 峰值 1.5–2.5GB。**在服务器上构建必然 OOM**，并留下「页面 200、CSS/API 500」的半截 `.next`。所以产线只有一条：

> 构建机构建 → 带着 provenance 打包 → 搬到服务器落位 → 用阻断式证据宣布上线。

## 0. 六条硬规则

1. **服务器永不构建**：`BUILD_MODE` 必须显式写 `skip`；省略或写 `remote`，`deploy.sh` 在开头就以 1 退出。
2. **只发布干净源码**：`release-provenance.mjs` 对 `git status --porcelain=v1 --untracked-files=all` 非空直接拒绝（**未跟踪的新文件也算**）。多人共用一个工作区时，新建隔离 worktree，只拷本次改动（2026-11-04 发 0.2.0 就是这么做的）。
3. **数据库只加不删**：SQLite 上永远不要 `prisma db push --accept-data-loss`。加列走 `ensure-sqlite-additive.sh`；`db push` 打印可能丢数据的 diff 就停下看备份。
4. **生产开关一律关**：`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`PAYMENT_SANDBOX=0`、不设 `BIOGENIUS_ALLOW_STUB_PRODUCTION`、`BIOGENIUS_GATEWAY_HOST=127.0.0.1`、`BIOGENIUS_CONTROL_PROXY=0`。`preflight-env.sh` 逐条拦截。
5. **密钥只在服务器**：唯一权威是 `/opt/biogenius/biogenius.env`（systemd 的 EnvironmentFile）；`app/.env` 是第二份，`HPC_*` 等运行时变量必须**双写**。私钥/token 不入库、不进聊天。
6. **页面 200 ≠ 部署成功**：server 端模块加载失败时页面照样 200。只有 API 冒烟 + `Cannot find module` 计数 + nginx 5xx 能证伪。

## 1. 链路总览

| # | 阶段 | 工具 | 通过判据 |
|---|---|---|---|
| 1 | 源码卫生 | git（status / worktree / tag） | 工作区干净 |
| 2 | 门禁 | tsc、node --test、`npm run check:*` | 全绿，或与既有基线逐条一致 |
| 3 | 构建 | `release-provenance.mjs build` | `[release] source=<sha> build=<BUILD_ID>` |
| 4 | 暂存 | `release-provenance.mjs stage` | 软链 0，文件数/体积合理 |
| 5 | 打包传输 | tar、scp/ssh | 远端 sha256 与本地一致 |
| 6 | 回滚点 | 服务器 `cp -a .next → releases/` | 快照存在、可读 |
| 7 | 落位 | `rsync -a --delete --exclude '/cache/'` | 服务 active |
| 8 | 健康 | systemctl、curl | Next 200、网关 `/health` 200 |
| 9 | 冒烟 | curl + journalctl + nginx log | 见 §2.9 |
| 10 | 证据 | `docs/releases/DEPLOYMENT-<date>.md` | 命令与输出可复核 |

## 2. 执行步骤（构建机 Windows，PowerShell）

先自检构建机有没有可用的 Git Bash：`bash -c 'echo ok'` 必须成功。本机上 `C:\Windows\System32\bash.exe` 是坏掉的 WSL 存根（`REGDB_E_CLASSNOTREG`），`deploy/*.sh` 跑不了，所以下面给的是等价的 PowerShell 命令；有 Git Bash 的机器可以直接 `bash deploy/tencent-cloud/build-and-ship-win.sh` 一次覆盖 §2.4–§2.9。git 不在 PATH 时用便携版 `E:\ResDomain\_tools\MinGit\cmd\git.exe`。

### 2.1 先写死版本与目标

在动手前记录：版本号、完整 40 位 SHA、tag、目标主机、域名、**本版是否含数据库变更 / 环境变量变更 / 开关变更**。这几项决定后面能否「只切产物」回滚。

### 2.2 源码卫生

```powershell
git -C <repo> status --porcelain=v1 --untracked-files=all
```

有输出就停。如果改动是别人的（共用工作区），不要 reset，建隔离树：

```powershell
git -C <主仓> worktree add E:\ResDomain\_release_<date> -b release/<date>-<topic> <base-sha>
# 只把本次改动的文件拷进隔离树，然后
git -C E:\ResDomain\_release_<date> add -A
git -C E:\ResDomain\_release_<date> commit -m "<一句话说清本版行为变化>"
git -C E:\ResDomain\_release_<date> tag v<version>
```

### 2.3 门禁（构建前）

```powershell
npm run prisma:generate        # 必须早于 tsc：新克隆没有生成的 Prisma Client
npx tsc -p tsconfig.json --noEmit
npm run check:catalog-drift
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 --test-skip-pattern "public capability catalog" tests/geo-public.test.ts tests/production-gates.test.ts tests/sqlite-additive.test.ts tests/formal-use.test.ts
```

- 在**仓库根**跑：若干用例按 `process.cwd()` 读相对路径；并发必须 `1`（有用例在运行中改 `NODE_ENV`）。
- 本地这条带 `--test-skip-pattern`，CI 的 `agent-guards` **不带**。发版前把 skip 去掉再跑一遍，否则「本地绿」不等于 CI 绿。
- 再把**本次改动涉及的测试逐文件**跑一遍。仓库里有既存的红：改动前后各跑一次，结果一致才能写进发布说明，不许宣称「全绿」。

完整门禁与 CI 清单见 [reference.md](reference.md) §B。

### 2.4 构建

```powershell
$env:CODEBUDDY_SAFE_DELETE_ENABLED = '0'   # safe-delete 守卫会拦 next build 清理 .next
$env:BIOGENIUS_RELEASE_SSH_IDENTITY = "$HOME\.ssh\biogenius-tencent.pem"
node deploy/tencent-cloud/release-provenance.mjs build --deployed ssh
```

- **必须带 `--deployed`**（或 `BIOGENIUS_RELEASE_DEPLOYED_SHA=<40位sha>`）。`ssh` 表示去 `/opt/biogenius/app/VERSION` 读线上实际在跑的提交。脚本会断言「线上 sha 是 HEAD 的祖先」，不满足就以 `release_lineage_diverged` 退出，并列出「线上有、本次会丢」的提交。不传这个参数时只打印一条 warning 并继续，等于关掉这道闸——2026-11-05 的 admin 回退就是这么发生的（从旧主线构建，把在线的热修复覆盖掉了）。
- 只想检查不想构建：`node deploy/tencent-cloud/release-provenance.mjs verify-lineage --deployed ssh`。
- 不要用 `npm run build`：它会先跑 `prisma-generate-windows.ts` 的 dll 拷贝，schema 没改时会重试 4 次后误报失败。
- 期望最后一行 `[release] source=<sha> build=<BUILD_ID>`（带 `--deployed` 时后面还有一行 `[release] lineage=ancestor deployed=<sha>`）。失败会删掉旧清单——不要手写清单补救，重跑。
- 工作区里的 `.next` 如果是旧构建留下的，`tsc` 会报一堆与代码无关的错（`.next/types` 引用了已删除路由）。构建产物只用于发版，遇到这种报错先删 `.next` 再跑门禁。

### 2.5 暂存与断言

```powershell
$stage = 'E:\ResDomain\outputs\deploy\stage-<BUILD_ID>'
node deploy/tencent-cloud/release-provenance.mjs stage $stage
(Get-ChildItem $stage -Recurse -Force | Where-Object LinkType).Count    # 必须 0
```

- 目录必须**为空**，且不能位于 `.next` 内。
- 软链必须为 0。Turbopack 产物的 `.next/node_modules/@prisma/client-<hash>` 是指向构建机的绝对软链，跨机即死链：页面 200、API 全 500。`stage` 已解引用，仍要二次断言。
- **产物名不可信**：实测出现过目录名与 gitSha 不一致（`stage-80995ef5` 的源码其实是 `8aed3ada`）、同一 SHA 先构建出 1043 文件的残包再重建成 3224 文件。只认 `BUILD_ID` + provenance 里的 `gitSha`，不要用目录名/tgz 名配对。
- 记下 `files` 与体积（0.2.0 实测：3204 文件 / 171.8 MB；tar.gz 42.5 MB）。

### 2.6 打包、上传、留回滚点

```powershell
tar -czf E:\ResDomain\outputs\deploy\next-<BUILD_ID>.tgz -C $stage .
Get-FileHash -Algorithm SHA256 E:\ResDomain\outputs\deploy\next-<BUILD_ID>.tgz

scp -i $HOME\.ssh\biogenius-tencent.pem E:\ResDomain\outputs\deploy\next-<BUILD_ID>.tgz ubuntu@1.117.65.211:~/next-ship.tgz
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 "sha256sum ~/next-ship.tgz"
```

**落位之前必须已有回滚点**：

```powershell
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 'sudo mkdir -p /opt/biogenius/releases && sudo cp -a /opt/biogenius/app/.next /opt/biogenius/releases/pre-<version>-$(date +%Y%m%d-%H%M%S) && du -sh /opt/biogenius/releases/pre-*'
```

### 2.7 落位与重启

```powershell
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 'rm -rf ~/next-ship && mkdir -p ~/next-ship && tar xzf ~/next-ship.tgz -C ~/next-ship && sudo rsync -a --delete --exclude "/cache/" ~/next-ship/ /opt/biogenius/app/.next/ && sudo chown -R biogenius:biogenius /opt/biogenius/app/.next'
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 'sudo systemctl restart biogenius && sudo systemctl restart biogenius-gateway && sleep 8 && systemctl is-active biogenius biogenius-gateway'
```

`--delete` 必须保留：旧 chunk 不清会与新 BUILD_ID 混用。`--exclude /cache/` 也必须保留。落位后顺手写版本戳（本仓库惯例，便于核对线上到底跑的是哪个提交）：

```powershell
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 'echo <short-sha> | sudo tee /opt/biogenius/app/VERSION'
```

另一条路是登录服务器跑 `deploy.sh`（拉码 + 依赖 + prisma + 重启），产物同步模式用 `SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip`；详见 [reference.md](reference.md) §C。**注意**：`deploy.sh` 不含 `next build`，也不会搬运产物。

### 2.7b 备选：停服换目录（没有 rsync 或要秒级回退时）

```powershell
ssh ... 'cd /opt/biogenius/app && sudo systemctl stop biogenius && sudo mv .next .next.old-$(date +%Y%m%d-%H%M%S) && sudo mkdir .next && sudo tar xzf ~/next-ship.tgz -C .next && sudo chown -R biogenius:biogenius .next && sudo systemctl start biogenius'
```

代价是约 8 秒停机；好处是旧目录原样保留，回滚就是 `mv` 回去。2026-11-04 13:28 那次发版走的就是这条。无论哪条路，重启后都要等 `systemctl is-active` 返回 `active` 再冒烟。

### 2.8 健康检查（在服务器本机）

```powershell
ssh ... 'curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/login'
ssh ... 'curl -s http://127.0.0.1:43128/health'
```

### 2.9 阻断式冒烟（任一失败即回滚，不要「再看看」）

| 检查 | 命令要点 | 期望 |
|---|---|---|
| 首页 / 登录页 / 生物技能目录 | 服务器上 `curl -o /dev/null -w '%{http_code}' https://bioagent.cloud/ …/login …/api/bioskills` | 全 200 |
| 登录接口（证明 server 模块能加载） | `POST /api/auth/login`，demo 账号 | 200 |
| 服务端模块错误 | `journalctl -u biogenius --since '5 minutes ago' \| grep -c 'Cannot find module'` | 0 |
| nginx 5xx | `tail -n 3000 /var/log/nginx/access.log` 中 5xx 行数 | 0 |
| 产物真的换了 | 服务器 `/opt/biogenius/app/.next/BUILD_ID` | 与本地一致 |

在 PowerShell 里 `curl` 是 `Invoke-WebRequest` 的别名，必须写 `curl.exe`；`grep -c` 计数为 0 时退出码是 1，取数要 `|| true`。

### 2.10 证据归档

写 `docs/releases/DEPLOYMENT-<date>.md`：目标 / 版本 / SHA / BUILD_ID / 产物 sha256 / 文件数 / 软链数 / 冒烟表 / 回滚点路径。模板见 [reference.md](reference.md) §H。**没有记录 = 没发过**。

命令输出另存 `outputs/deploy/<BUILD_ID>/`。2026-11-04 的归档里一个 ship/smoke 日志都没有，最终版是否上线过只能靠服务器上的 BUILD_ID 反推——这就是反面教材。

### 2.11 worker / broker 也要发（换了 `src/lib/**` 或 `services/**` 就必须做）

生产不是只有 Next：`biogenius-agent-worker` 与 `biogenius-broker` 跑代码，`biogenius-gateway` 跑 `vendor/biogenius`。2026-11-05 之前 worker/broker 直接从 `/opt/biogenius/app` 这个可变工作树执行，导致 `.next` 是一个版本、worker 是另一个版本（实测差 27 个 `src/lib/agent/**` 文件与 20 个 `services/**` 文件）。现在它们从版本化发布目录跑：

```powershell
# 构建机，工作树必须干净
node scripts/build-worker.mjs dist/worker        # 只打包 git 跟踪文件，写 manifest.json
tar -czf worker-<sha>.tgz -C dist/worker .
scp -i $HOME\.ssh\biogenius-tencent.pem worker-<sha>.tgz ubuntu@1.117.65.211:/tmp/
ssh -i $HOME\.ssh\biogenius-tencent.pem ubuntu@1.117.65.211 "sudo bash /opt/biogenius/app/scripts/install-worker-release.sh --tar /tmp/worker-<sha>.tgz --sha <sha>"
```

脚本会校验 `manifest.json` 的 `sourceSha`、把 `node_modules`/`data`/`blobs`/`.data`/`prisma` 软链回 `app`（状态只有一份）、**用一次性库冒烟**（绝不打生产库）、切 `/opt/biogenius/worker` 软链、重启两个 unit。判据：两个 unit `active`，`readlink /proc/<pid>/cwd` 落在 `worker-releases/<sha>` 下。

不确定有没有生效时做决定性测试：把 `app/services/biomni-worker/worker.ts` 换成 `throw new Error(...)` 再重启 worker——它仍应正常启动（说明没读工作树），然后 `git checkout` 还原。细节与回滚见 `docs/releases/WORKER-RELEASE.md`。

## 3. 回滚

```powershell
ssh ... 'sudo rsync -a --delete --exclude "/cache/" /opt/biogenius/releases/pre-<version>-<ts>/ /opt/biogenius/app/.next/ && sudo chown -R biogenius:biogenius /opt/biogenius/app/.next && sudo systemctl restart biogenius'
```

- 纯代码：切回快照 → 重启 → 重跑 §2.8/§2.9。
- 有数据库变更：先看 `/opt/biogenius/backups/pre-deploy-<ts>.db.gz`（`deploy.sh` 每次发版前自动备份），停服务再还原；**不要** `db push --force-reset`。
- 只回代码不回库会撞 `no such column`；加列不可逆，回滚前确认旧代码容忍多出来的列。
- 钱包/账务改动回滚后要确认 Go 侧账本没被单独写入，否则会出现两套账。
- 回滚本身也要写一条证据记录：回滚点、原因、遗留影响。

## 4. 故障速查

| 症状 | 根因 | 处置 |
|---|---|---|
| `release_source_dirty` | 有未提交/未跟踪文件（新增 skill 也算） | 提交，或换隔离 worktree |
| `release_build_failed` 且清单消失 | `next build` 失败 | 看上方 next 报错，重跑构建 |
| 页面 200、API 500 | `.next` 里有跨机软链 | 重跑 stage，断言软链 0 |
| `Cannot find module` | 软链死链或 rsync 漏文件 | 比对文件数，重新落位 |
| BUILD_ID 与本地不一致 | 传了旧包 / 没落位 | 重传并核对 sha256 |
| `deploy.sh` 退出码 1 且无其它输出 | 忘了 `BUILD_MODE=skip` | 显式加上 |
| `db push` 要求删数据 | 模型漂移 | 停；改用可加列脚本 |
| preflight 拦截 | 生产开关不对 | 按 [reference.md](reference.md) §E 修 env 后重跑 |

## 5. 工具与路径速查

- 构建机：git `E:\ResDomain\_tools\MinGit\cmd\git.exe`、node v24、Windows 自带 `tar`（bsdtar）、OpenSSH `ssh`/`scp`；**没有 rsync**（rsync 只在服务器上跑）。
- 生产：`ubuntu@1.117.65.211`，app `/opt/biogenius/app`，env `/opt/biogenius/biogenius.env`，服务 `biogenius` + `biogenius-gateway`，回滚点 `/opt/biogenius/releases/`，库备份 `/opt/biogenius/backups/`。
- 域名：https://bioagent.cloud
- provenance 内部机制、preflight 全表、首装步骤、网关、证据模板：见 [reference.md](reference.md)。
