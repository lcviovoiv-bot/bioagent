# 腾讯云部署（1.117.65.211 / bioagent.cloud）

**构建机是 GCP 的 `biomni-a1`（asia-east1-c，8 核 / 31G），不是本机、也不是产机。** 一键发版：

```bash
bash deploy/tencent-cloud/release-gcp.sh <FULL_SHA>      # GCP 构建 → 拉产物 → 算删除集 → 推产机 → DRY_RUN → APPLY → 冒烟
```

发版前只需要确认三件事（其余由阶段 0 预检兜住，见「发版前置检查清单」）：

```bash
export PROD_KEY="$HOME/.ssh/biogenius-tencent.pem"   # 默认会按序探测，实测机器上只有这把
export GCP_KEY="$HOME/.ssh/id_ed25519"               # 默认值就是它
git -C <运维机仓库> rev-parse --is-shallow-repository  # 必须是 false，否则 gen-prune 算不出删除集
```

产机只有 2G 内存，`next build` 峰值 1.5–2.5G，**永不在产机构建**。远端须事先备好同一 SHA 的源码、脚本和依赖。

> 一键路径实际做到的三件事，别按老说法理解（2026-12-05 实测）：
> **库备份有**（`prod-apply.sh` 的 `backups/pre-deploy-*.db.gz`）；**迁移只做 additive**
> （`ensure-sqlite-additive.sh`，`prisma db push` 默认 `DB_PUSH=0` 不跑）；
> **生产预检没有** —— `preflight-env.sh` 只挂在 `deploy.sh` / `install.sh` / `activate-release.sh`
> 那几条链上，`release-gcp.sh` → `prod-apply.sh` 这条路不调用它，只在日志里 warn
> `SMS_SANDBOX=1` / `PAYMENT_SANDBOX=1` / `BIOMNI_ALLOW_STUB_PRODUCTION=1`。

本目录只放**脚本与模板**，私钥、token、填好的 `.env` 一律不入库。

## 文件

| 文件 | 作用 |
|---|---|
| `deploy.sh` | 发布脚本（仓库版是唯一权威，见下方「软链」） |
| `ensure-sqlite-additive.sh` | 给已有 SQLite 加 `AnalysisPlan.species` 等列，不重建表 |
| `biomni.service` | Next.js systemd unit（`/etc/systemd/system/`） |
| `biomni-gateway.service` | **【已退役】** Plan/Execute 网关 systemd unit。产机上已无此 unit（`systemctl cat biomni-gateway` → `No files found`），历史用途见下方「Plan/Execute 网关（已退役）」 |
| `preflight-env.sh` | 生产门禁：Windows 路径、stub、短信沙箱、支付沙箱、`DATABASE_URL` |
| `backup-db.sh` | 数据库备份（cron 每天 03:00） |
| `build-and-ship.sh` | 【旧路】异地构建、暂存上传和远端切换（`activate-release.sh` 那套） |
| `gcp-build.sh` | **【构建机】在 GCP 上构建 Next 产物并打包**（`next-*.tgz` + `src-*-slim.tgz`） |
| `release-gcp.sh` | **【一键发版】GCP 构建 → 拉产物 → 删除集 → 推产机 → DRY_RUN → APPLY → 冒烟** |
| `ops/gen-prune.sh` | 【运维脚本】算 `PREV..FULL` 删除集，产出 `deleted-*.txt` + `prune-deleted-*.sh`（`DEPLOY_SCRIPTS` 默认指向本目录） |
| `ops/prod-apply.sh` | 【运维脚本】产机侧落位：备份 → 回滚点 → 停服 → 解压 → rsync `.next` → prune → 起服 |
| `ops/prod-smoke.sh` | 【运维脚本】产机侧阻塞式冒烟（7 项，打印 `SMOKE_OK` 才算过） |
| `build-and-ship-win.sh` | 【已弃用】Windows 本地构建直传，仅应急；不发源码树、不做迁移 |
| `check-domain.sh` | 域名/证书检查 |
| `biomni.env.example` | **systemd EnvironmentFile 模板** |
| `ssh-config.example` | `biomni` 用户的 SSH 配置模板 |

## 首次搭建（一次性）

### 1. Deploy key（GitHub，只读）

```bash
sudo -u biomni ssh-keygen -t ed25519 -f /opt/biomni/.ssh/id_ed25519_deploy -N '' -C 'biomni-cloud-deploy'
PUB=$(sudo cat /opt/biomni/.ssh/id_ed25519_deploy.pub)
# read_only 必须用 JSON body 传布尔，-f read_only=true 会被当字符串 → 实测拿到 false
echo "{\"title\":\"biomni-cloud-deploy\",\"key\":\"$PUB\",\"read_only\":true}" \
  | gh api repos/lcviovoiv-bot/BioAgent/keys --input - --jq '.id, .read_only'
```

### 2. 把 app 目录变成 git 仓库

```bash
cd /opt/biomni/app
sudo -u biomni git init -q -b main
sudo -u biomni git remote add origin git@github.com:lcviovoiv-bot/BioAgent.git
sudo -u biomni git fetch origin
sudo -u biomni git checkout -f main && sudo -u biomni git reset --hard origin/main
```

两个必踩的坑：

- **`Permission denied` 无法 unlink**：早期从 Windows 拷入的源码属主是 UID 197608，`git checkout -f` 替换不了。
  `sudo find app -not -path '*/node_modules/*' -not -path '*/.next/*' -not -path '*/blobs/*' ! -user biomni -exec chown biomni:biomni {} +`
- **`dubious ownership`**：脚本以 root 跑 `git -C $APP_DIR rev-parse` 会触发 git 安全检查，`set -e` 下直接中断、后续全不执行。
  脚本已改成 `sudo -u $APP_USER git ...`；另外给两个用户都加上：
  `sudo git config --global --add safe.directory /opt/biomni/app`

### 3. ln2 登录密钥（天河）

云端**无法直连** `25.8.100.22:22`（永远 timeout），只能走 EasyConnect 的 SOCKS5 `127.0.0.1:1080`。
不要复用 `/opt/tianhe-link/keys/id_ed25519` 的副本（biomni 用它报
`identity_sign: contents do not match public`），直接新生成一把：

```bash
sudo -u biomni ssh-keygen -t ed25519 -f /opt/biomni/.ssh/id_ed25519_ln2 -N '' -C 'biomni-cloud-ln2'
PUB=$(sudo cat /opt/biomni/.ssh/id_ed25519_ln2.pub)
# 用隧道现有的 root 密钥登录一次，把新公钥追加到 ln2（追加，不覆盖）
sudo ssh -i /opt/tianhe-link/keys/id_ed25519 \
  -o ProxyCommand='nc -X 5 -x 127.0.0.1:1080 %h %p' \
  -o BatchMode=yes -o StrictHostKeyChecking=accept-new hnyy_lc@25.8.100.22 \
  "grep -q biomni-cloud-ln2 ~/.ssh/authorized_keys || printf '%s\n' '$PUB' >> ~/.ssh/authorized_keys"
```

验证（必须能拿到 `ln2` 和 `hnyy_lc`）：

```bash
sudo -u biomni ssh -i /opt/biomni/.ssh/id_ed25519_ln2 \
  -o ProxyCommand='nc -X 5 -x 127.0.0.1:1080 %h %p' -o BatchMode=yes hnyy_lc@25.8.100.22 'hostname; whoami'
```

### 4. 环境变量要**双写**

systemd 读的是 `/opt/biomni/biomni.env`，**不是** `app/.env`。
只改 `app/.env` 不会生效（Next 还可能在构建期内联），`HPC_*` 这类运行时变量两份都要有。

```bash
sudo install -o biomni -g biomni -m 600 biomni.env.example /opt/biomni/biomni.env
# 然后按实际值填写；同样的 HPC_* 也要写进 /opt/biomni/app/.env
# 网关 token、作业目录、短信和支付开关以 biomni.env 为准（两个 systemd unit 都读它）
sudo /opt/biomni/preflight-env.sh /opt/biomni/biomni.env production
```

`DATABASE_URL` 用 `file:./dev.db`。Prisma 相对 `prisma/schema.prisma` 解析 SQLite 路径，不是相对进程的工作目录：

| 取值 | 实际文件 |
|---|---|
| `file:./dev.db` | `/opt/biomni/app/prisma/dev.db`（正确，`backup-db.sh` / `deploy.sh` 备份这一份） |
| `file:./prisma/dev.db` | `/opt/biomni/app/prisma/prisma/dev.db`（错误。`install.sh` 旧模板会生成这个） |

如果机器上已经有 `prisma/prisma/dev.db` 而没有 `prisma/dev.db`，先把文件移过去再改 URL，否则 `db push` 会新建一个空库。

## Plan/Execute 网关（已退役）

> **现状（2026-12-05 实测）：产机上没有这个服务了。**
>
> ```
> $ systemctl cat biomni-gateway
> No files found for biomni-gateway.service.
> $ systemctl is-active biomni-gateway
> inactive
> $ sudo ss -ltnp | grep 43128
> LISTEN 0 511 127.0.0.1:43128 ... users:(("node",pid=218975,fd=42))   # 是 node，不是 uvicorn
> $ curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:43128/health
> 404
> ```
>
> 也就是说：unit 已不存在，43128 端口上应答的是另一个 node 进程（不是 Python 网关），
> `/health` 返回 404。`prod-apply.sh` 对此的处理是「只报告状态，绝不启停」
> （`SVC_GATEWAY` 默认 `biomni-gateway`，`unit_exists` 为假就打印 `UNIT_ABSENT`），
> 所以**不要再按下面的历史要求去配 `BIOMNI_GATEWAY_TOKEN` 或重启 `biomni-gateway`** ——
> 那条路径已经不在发布链上了。下面是退役前的记录，保留作历史参考。

`biomni-v1` 和多步流水线要有本机网关（`scripts/biomni-gateway.sh` → uvicorn）。`install.sh` 安装 `biomni-gateway.service` 并 `enable`；`deploy.sh` 每次发布刷新 unit、`restart` 网关和 Next，并请求 `http://127.0.0.1:43128/health`。

- 用户 `biomni`，`EnvironmentFile=/opt/biomni/biomni.env`，`ReadWritePaths=/opt/biomni`
- unit 里的 `Environment=BIOMNI_GATEWAY_HOST=127.0.0.1` 覆盖 env 文件，不会绑到 `0.0.0.0`
- `BIOMNI_GATEWAY_TOKEN` 写在 `biomni.env`（两边进程都能看到）。空 token 时网关拒绝启动，`deploy.sh` 会在构建前失败
- `BIOMNI_WORK_DIR_ROOTS=/opt/biomni/app/blobs`。Windows 路径（`D:\...`）会让每个作业的 workDir 被 400 拒绝
- 这台机器不跑 Go 控制面：`BIOMNI_CONTROL_PROXY=0`，不要为了网关去装 biomnid
- 依赖：`python3-venv`（`install.sh` 会装）。首次启动要装 Python 依赖，健康检查最多等约 5 分钟

```bash
systemctl status biomni-gateway
curl -sS http://127.0.0.1:43128/health
journalctl -u biomni-gateway -n 80
```

## 生产短信与支付

`install.sh` / `deploy.sh` 在 `NODE_ENV=production`（Next 的 unit 写死了这个值）时拒绝下面几项：

| 配置 | 为什么不能留在生产 |
|---|---|
| `BIOMNI_WORK_DIR_ROOTS` 含 Windows 路径，或没有 `/opt/biomni/app/blobs` | 所有 BioAgent 作业失败 |
| `BIOMNI_ALLOW_STUB_PRODUCTION=1` | 未接线的 stub/hybrid 流水线可以计费提交（tme-immune） |
| `SMS_SANDBOX` 不是 `0`，或 `SMS_PROVIDER` 不是 `tencent` | 沙箱把验证码放进 API 响应，找回密码即可接管账号 |
| `PAYMENT_SANDBOX=1` | 用户可以给钱包充入虚假余额 |
| `PAYMENT_NOTIFY_SECRET` 缺少专用值、与上传密钥相同，或配置使用种子默认值 | 预检拒绝发布。回调签名必须使用独立的生产密钥 |
| 管理员口令仍是种子默认值 | 预检拒绝发布。后台管理员会话同样经过生产校验 |

上线后，生产后台浏览器和 CLI 的旧格式会话需要重新登录。旧记录没有保存签发时的凭据状态，改掉默认口令后也无法判定旧令牌来源。
| `BIOMNI_GATEWAY_HOST` 不是 `127.0.0.1` | 网关 token 没有 TLS |
| `DATABASE_URL=file:./prisma/dev.db` | 库文件落到 `prisma/prisma/dev.db` |

短信目标：`npx tsx scripts/sms-preflight.ts` 退出码为 0 之后，`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`SMS_REQUIRED=1`，并填上真实腾讯云密钥、签名和三个模板 ID。密钥只放在服务器上的 `biomni.env`，不要写进仓库。

凭据还没有时的过渡（模板里的默认值）：`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`SMS_REQUIRED=0`。注册和重置密码返回 503，响应里没有验证码；已有账号仍可用密码登录。不要为了“先能注册”把 `SMS_SANDBOX` 改回 `1`。

`PAYMENT_SANDBOX` 生产默认 `0`。这台机器的 unit 固定 `NODE_ENV=production`，不要在这里开支付沙箱做演示。

### 启用天河 pull-agent 派发

生产默认：`HPC_ADAPTER=hpc-agent` + `BIOMNI_AGENT_PIPELINES=bulk-rnaseq-fastq-v1`
（白名单走出站 Agent；其余集群 SKU 回落 `tianhe-yh` SSH）。凭证已在
`app/.env` 里时，一键双写并重启：

```bash
# 当前 main 可直接跑：白名单 → pull-agent，其余集群 SKU → tianhe-yh SSH
sudo bash /opt/biomni/app/deploy/tencent-cloud/enable-hpc-agent-dispatch.sh
# 部署 approve-adapter 回落后，主路径改为 hpc-agent：
sudo USE_HPC_AGENT=1 bash /opt/biomni/app/deploy/tencent-cloud/enable-hpc-agent-dispatch.sh
```

超算侧 Agent 须使用同一 `BIOMNI_AGENT_ID` / `BIOMNI_AGENT_TOKEN`，且
`BIOMNI_CLOUD_URL=https://bioagent.cloud`。

## 让仓库版成为唯一权威（软链）

服务器上历史遗留了两份脚本（`/opt/biomni/deploy.sh` 与 `app/deploy/tencent-cloud/deploy.sh`），
很容易改错一份。把运行那份指向仓库版本，拉码即同步：

```bash
sudo ln -sf /opt/biomni/app/deploy/tencent-cloud/deploy.sh /opt/biomni/deploy.sh
sudo bash -n /opt/biomni/deploy.sh && echo ok
```

## 日常部署

```bash
sudo SKIP_NPM=1 BUILD_MODE=skip /opt/biomni/deploy.sh             # 依赖未变
sudo BUILD_MODE=skip /opt/biomni/deploy.sh                       # package.json 变了
```

不要省略 `BUILD_MODE=skip`。省略或写成 `BUILD_MODE=remote` 时，`deploy.sh` 以状态码 1 退出，并且不在这台 2G 主机上跑 `next build`。产物由 GCP 构建机上的 `deploy/tencent-cloud/gcp-build.sh` 生成（一键入口 `release-gcp.sh`）。

> **两条链的边界**：`deploy.sh` 是「就地拉码 + 依赖 + prisma + 重启」的老路径；
> `release-gcp.sh` → `prod-apply.sh` 是当前的一键路径，它**不调用** `deploy.sh`，
> 自带一套落位逻辑（tar 覆盖 + rsync `.next`），也因此绕过了 `deploy.sh` 里的
> `preflight-env.sh` / 网关刷新 / `record-release.sh`。改 `deploy.sh` 不会影响一键路径，
> 反之亦然 —— 修行为时先确认你改的是哪一条。

发布前确认 `biomni.env` 里已有 `BIOMNI_GATEWAY_TOKEN`。`deploy.sh` 会同时重启 `biomni` 和 `biomni-gateway`。

> 注意（2026-12-05）：产机上 `biomni-gateway` 这个 unit 已经不存在（见「Plan/Execute 网关（已退役）」），
> 所以这一句只对仍装有网关的老机器成立。`deploy.sh` 里有 `unit_exists` 兜底，缺 unit 时会告警而不是失败。

## 离线发布与 AnalysisPlan.species

`AnalysisPlan.species` 已在 `prisma/schema.prisma` 里（`TEXT NOT NULL DEFAULT ''`）。旧生产库没有这一列时，Prisma 客户端一查计划就会报 `no such column: species`。

补列只用加列，不用 `prisma db push --accept-data-loss`。SQLite 对「常量默认值的 `ADD COLUMN`」不会重写已有行；旧行的 `species` 是空字符串，物种仍留在 `paramsJson`。同一次补上的还有 `AnalysisPlan.genomeBuild`、`Project.species`、`Project.genomeBuild`（当前客户端会把这四列一起读出来）。语句在 `prisma/sql/20261009_analysis_plan_species.sql`。

> **自定义迁移库（当前生产）**：生产库里有一批由评审 SQL 建立、不在 Prisma schema 中的运行表（`A1*`、`Runtime*FinancialClose*` 等，A1 运行时/收尾用）。`prisma db push` 会把它们当成多余表并要求 `--accept-data-loss` 删除，因此生产用 `BIOMNI_SKIP_DB_PUSH=1` 跳过 db push：加列仍由 `ensure-sqlite-additive.sh` 完成，新表由 `prisma/sql/*.sql` 评审产物创建。不要用 `--accept-data-loss` 让 db push 删掉这些表。
>`deploy.sh` 在 `prisma db push` 之前跑 `ensure-sqlite-additive.sh`。`db push` 如果自己退出（它认为要删数据），脚本会停，不再自动加上 `--accept-data-loss`。

### 发版（构建机 = GCP）

```bash
bash deploy/tencent-cloud/release-gcp.sh <FULL_SHA>                # 全流程
bash deploy/tencent-cloud/release-gcp.sh <FULL_SHA> --build-only   # 只构建，不碰产机
bash deploy/tencent-cloud/release-gcp.sh <FULL_SHA> --allow-dep-drift  # 依赖键/锁不一致时放行（不装依赖）
```

| 阶段 | 在哪跑 | 做什么 |
|---|---|---|
| 0 | 运维机 | **前置预检（一次报全，见下）** + 读产机 `VERSION` 当 PREV + 查产机磁盘 + 写 `apply-tip.txt` |
| 1 | **GCP** `biomni-a1` | 从 GCP 自建镜像 `$HOME/bioagent-src`（`~/.ssh/ship_key`）取源码 → 消除 CRLF 假脏 → `prisma generate` → `release-provenance build` → `verify` → `stage` → 打两个 tgz |
| 2 | 运维机 | **分片并行**拉产物到 `$GATE`（默认 D 盘 `D:/bioagent-ops/gate/ship-<short>`，见「产物目录」；`PARTS`/`PARALLEL` 控制分片与并发），**校验通过后清远端 `~/release-build-*` + 分片目录**（`KEEP_WORK=1` 跳过） |
| 3 | 运维机 | `gen-prune.sh` 算 `PREV..FULL` 删除集（**必须在有完整历史的仓库**：GCP 构建树是浅克隆，算不准）。`PREV==FULL` 是「重放修复半截发布」，不报错，删除集为空 |
| 4 | 产机 | 产物 + prune 脚本落到 `/tmp/bg-ship-<short>/` |
| 5 | 产机 | `sudo -n env DRY_RUN=1 bash prod-apply.sh`（只快照，不改） |
| 6 | 产机 | `sudo -n env DRY_RUN=0 bash prod-apply.sh`（additive，禁 `--accept-data-loss`；web 起来后**重启 `biomni-mcp`**） |
| 7 | 产机 | `prod-smoke.sh` 带 `EXPECT_VERSION` / `EXPECT_NEXT`（MCP 探针要 `/healthz==200` **且** `/` 自报 `service=bioagent-mcp`，两条都要） |

### 产物目录 `$GATE`：默认不落 C 盘

优先级 `GATE` > `BIOAGENT_GATE_ROOT` > 探测：

```bash
GATE="${GATE:-${BIOAGENT_GATE_ROOT:-}}"
if [ -z "$GATE" ]; then
  if [ -d /d/bioagent-ops ]; then GATE="/d/bioagent-ops/gate/ship-$SHORT"; else GATE="$HOME/a1-gate/ship-$SHORT"; fi
fi
```

**为什么改**：Windows Git Bash 的 `$HOME` 是 `C:\Users\<user>`，旧默认 `$HOME/a1-gate/ship-<short>`
会把 **197MB** 产物落在 C 盘（本次发版实测 `C:\Users\DELL\a1-gate\ship-b6d7ef75`）。
所以「D 盘 `/d/bioagent-ops` 存在就用 D 盘」。脚本打印的是

```
GATE=D:/bioagent-ops/gate/ship-b6d7ef75
GATE_PATH=/d/bioagent-ops/gate/ship-b6d7ef75
```

两行指同一个目录（前者给人看/粘贴到资源管理器，后者是 shell/scp 真正用的路径）。
`BIOAGENT_GATE_ROOT` 直接用作文物目录（**不再**拼 `ship-<short>`），一般不用它，靠探测即可。

### 阶段 2 分片并行拉取（`PARTS` / `PARALLEL`）

GCP → 运维机 egress 在发版当天实测是**每连接**限速（复测见下表：链路会变，收益跟着变），
顺序 `scp` 两个 tgz（197MB）是整条链最长的纯等待段。
阶段 2 现在的做法：

1. 远端 `split -b <ceil(size/PARTS)> -d -a 2` 把每个 tgz 切成 `PARTS` 片（默认 4）；
2. 并行 `scp` 各片到 `$GATE/.parts/<tgz>/`（`PARALLEL` 是并发上限，默认 4）；
3. `cat` 拼接，**先比字节数、再比 sha256**，期望值来自远端 `sha256sum`；
4. 两道都比过才 `mv` 成正式文件名，然后清 `.parts/` 与远端 `/tmp/bg-ship-parts-<short>/`。

分片是并行化**唯一**新增的风险点：拼出来的字节流必须与远端逐字节相同，所以校验不通过
一律 `exit 4`，BLOCKER 里同时打印 `EXPECT_SHA256=` 与 `ACTUAL_SHA256=`（字节数不符时还打印
`EXPECT_BYTES=` / `ACTUAL_BYTES=`）。**去掉校验等于把完整性赌在网络手上。**
失败时故意**保留**本地分片与远端分片（BLOCKER 里给出路径），只补缺的那片就能续传；
目标文件不会被半截数据覆盖（先写 `.partial`，校验通过才 `mv`）。
`PARTS=1` 或 `PARALLEL=1` 即退回单流（旧行为）。不引入 `rsync`（运维机没有，见下文）。

实测（2026-12-06 01:2x，运维机 → GCP `release-gate/ship-b6d7ef75/`，真实产物，只读 `scp` + `sha256sum`）：

| 组合 | 产物 | 字节 | 耗时 | 聚合速率 | sha256 |
|---|---|---|---:|---:|---|
| `PARTS=4 PARALLEL=4` | `next` | 114296423 | **32.5s** | 3.35 MB/s | 与远端一致 |
| `PARTS=4 PARALLEL=4` | `src` | 91787984 | **17.2s** | 5.09 MB/s | 与远端一致 |
| `PARTS=8 PARALLEL=8` | `next` | 114296423 | 19.7s | 5.53 MB/s | 与远端一致 |
| `PARTS=1 PARALLEL=1` | `src` | 91787984 | 18.0s | 5.15 MB/s | 与远端一致 |

**结论要如实读**：分片并行的收益**只在「每连接限速」成立时**兑现。

- 发版当天（2026-12-05）同一条链路是每连接限速：单流 0.065 MB/s、3 路聚合 0.25 MB/s，
  197MB 顺序拉 ~20 分钟（实测），按 0.25 MB/s 走 4 路约 13 分钟 → 省 7–15 分钟。
- 2026-12-06 复测是**聚合**限速 ~5.2 MB/s（单流 5.15 / 4 路 5.09 / 8 路 5.53）：
  并行几乎不赚（197MB 46s 对 40s，噪声级），这种时候设 `PARTS=1` 更省事。
- 所以代码不假设链路一直慢：`PARTS`/`PARALLEL` 都能一键退回单流，校验逻辑与并发无关。

### 阶段 2 收尾：清远端 WORK（`KEEP_WORK`）

两条产物都拉到本地**且 sha256 校验通过之后**，阶段 2 末尾会清远端的一次性目录
（顺序不可交换 —— 删早了等于把唯一副本丢掉）：

| 清什么 | 有多大 | 不清的后果 |
|---|---|---|
| `~/release-build-*`（构建 WORK 树） | 实测 **3.2G** | 每发一次版永久吃掉 3.2G |
| `/tmp/bg-ship-parts-<short>/`（split 分片） | ≈ 产物大小 | 白占 `/tmp` |

**实测 2026-12-06**：发版成功 20 分钟后 `~/release-build-b6d7ef75` 仍占 3.2G，`df -Pk /`
的 avail 从 15.57G 掉到 **10.85GiB —— 已低于阶段 1 的 12GiB 构建门槛**，也就是「第一次发版
就给自己第二次发版挖坑」。`gcp-build.sh` 自己不清理（每次重建但当次不删），
`release-build-gate.sh` 阶段 5 有清理但只在它自己的构建分支里跑（手动 `--no-build` 接手时不会走到）。

- 清理失败只打 `WARN`，**不会**让发版失败。
- `KEEP_WORK=1 bash release-gcp.sh <SHA>` 跳过清理并打印 `KEEP_WORK=1 → 保留 release-build-*`
  （想在下次构建复用这棵树时用）。
- 日志里打印清前清后的 `df -Pk /`：`GCP_DISK_AVAIL_KB_BEFORE/AFTER` + `GCP_DISK avail X GiB -> Y GiB（+Z GiB）`。
  实测一次：`13.01 GiB -> 16.14 GiB（+3.13 GiB）`。

阶段 1 的源码**不是**从 CI 检出树复制的：CI 树会被任意 PR 构建挪走，所以 GCP 自己 clone 一份镜像，
用只读 deploy key fetch；CI 树只在 `package-lock.json` 一致时用来复用 `node_modules`
（`gcp-build.sh:46-84`）。`gcp-build.sh:33` 的 `SRC_REPO` 是死变量，只在日志里出现，别拿它当取源目录。

## 发版前置检查清单

阶段 0 会把这些**一次性**检查完，缺什么一次报全并给出可复制的修复命令（`exit 2`，不做任何变更）：

| # | 检查项 | 真实取值 / 期望 | 失败时怎么修 |
|---|---|---|---|
| 1 | 运维机工具 | `git` `ssh` `scp` `tar` | 装缺失的那个 |
| 2 | 构建脚本 | `deploy/tencent-cloud/gcp-build.sh` 存在 | 确认检出完整 |
| 3 | 产机私钥 `PROD_KEY` | 默认按序探测 `$HOME/.ssh/bioagent-tencent.pem` → `$HOME/.ssh/biogenius-tencent.pem`；**实测只有后者** | `PROD_KEY=$HOME/.ssh/biogenius-tencent.pem` |
| 4 | GCP 私钥 `GCP_KEY` | 默认 `$HOME/.ssh/id_ed25519`（实测可用） | `GCP_KEY=<路径>` |
| 5 | 运维脚本 `DEPLOY_SCRIPTS` | 默认 `deploy/tencent-cloud/ops`（仓库内），三个脚本都要存在且 `-x` | `chmod +x` 或 `DEPLOY_SCRIPTS=<目录>` |
| 6 | `LOCAL_REPO` 是 git 树 | 默认本脚本所在仓库 | `LOCAL_REPO=<仓库>` |
| 7 | **不是浅克隆** | `git rev-parse --is-shallow-repository` 必须为 `false`；浅克隆下 `gen-prune.sh` 直接 `exit 5` | `git -C <repo> fetch --unshallow`，或 `git -C <repo> fetch origin <PREV_SHA>` |
| 8 | 仓库里有 `FULL` | `git cat-file -e <FULL>^{commit}` | `git -C <repo> fetch origin main` |
| 9 | 产机连通 + `VERSION` | `ssh <PROD_KEY> ubuntu@1.117.65.211 'cat /opt/biomni/app/VERSION'` | 查网络 / 私钥 / 用户 |
| 10 | GCP 连通 | `ssh <GCP_KEY> ubuntu@35.201.147.195 'echo ok'` | 同上 |
| 11 | 仓库里有 `PREV` | `git cat-file -e <PREV>^{commit}`（PREV 从产机 VERSION 读） | `git -C <repo> fetch origin <PREV_SHA>` |

阶段 1 还有一道构建盘门槛：`df -Pk /` 必须 ≥ **12582912 KB（12GiB）**
（单次构建实测 4–5.5G + 留 3G 安全；旧的 8G 门槛低于 CI 并发实测地板 9.6G，会放行到写满 `/`）。
低于门槛时 `gcp-build.sh` 打印实测依据并 `exit 3`，先清 `$HOME/release-build-*`。

产机侧另有几条实测事实（2026-12-05，只读核对）：

- `sudo -n true` → `rc=0`，`ubuntu` 有 NOPASSWD sudo（`prod-smoke.sh` 靠它读 journal / nginx）。
- `journalctl -u biomni` 普通用户可直读。
- **nginx 日志有两个，5xx 只在 vhost 那个里**（2026-12-06 QA 复核实测）：
  `/var/log/nginx/access.log` 只是 **80 端口跳转日志**（2502 字节 / 15 行），
  真实 vhost 日志是 `/var/log/nginx/bioagent.access.log`（89KB / 723 行）。
  冒烟曾默认读前者，于是「5xx = 0」永远成立 —— 那是**假绿灯**。现在默认读后者，
  回退 `access.log` 时必打
  `WARN: 该文件不是 vhost 访问日志（疑似 80 端口跳转日志），5xx 指标可能无效`。
- **5xx 只统计「本次起服之后」的窗口**：`systemctl show -p ActiveEnterTimestamp`
  取起服时刻（优先 `--timestamp=unix` 拿 epoch，避免 `CST` 这种时区缩写被解析成美国中部时区），
  窗口外的条数只打 `NGINX_5XX_BEFORE_START=` 作对照、**不参与判定**。
  实测 01:18:51 停服 → 01:19:07 Ready，其间 01:18:54 / 01:19:05 两条
  `POST /api/agents/claim` 502（`Connection refused 127.0.0.1:3000`）属**预期内停机**，
  按窗口口径自动排除，不需要白名单。起服后 236 行 → `NGINX_5XX=0`；整份 723 行 → `2`。
  日志为空 / 缺文件时仍打 `SMOKE_LOG_EMPTY=1` / `NGINX_LOG_MISSING=1` 明说「检查未生效」、
  **默认不判失败**（可观测降级）；需要严格时设 `NGINX_5XX_STRICT=1`。
  窗口为空时额外打 `NGINX_WINDOW_EMPTY=1` 并**不**报 OK（等于没验）。
- `biomni-gateway` 不存在，43128 上是别的 node 进程（见「Plan/Execute 网关（已退役）」）。

### 产机上到底有哪些 unit（和 `prod-apply.sh` 的默认值对不上）

`systemctl list-units --all | grep -i biomni` 实测只有四个：

```
biomni.service                  active running   Biomni Next.js service
biomni-mcp.service              active running   BioAgent public MCP server (OAuth 2.1 + /mcp)
biomni-scheduled-tasks.service  inactive dead    （由 timer 每分钟拉起）
biomni-scheduled-tasks.timer    active waiting
```

**不存在**：`biomni-agent-worker`、`biomni-broker`、`biomni-gateway`。
而 `prod-apply.sh` 的 `SVC_WORKER` / `SVC_BROKER` / `SVC_GATEWAY` 默认值正是这三个。
`unit_exists` 会挡住 stop/start 报错，所以不会炸，但日志里的
`UNIT_ABSENT=biomni-agent-worker` 与 `WORKER_RELEASE_STALE` 是**预期输出**，
不代表 worker 发版失败 —— 产机压根没有 worker 单元。

### `biomni-mcp.service` 必须随发版重启（否则跑旧代码）

```
WorkingDirectory=/opt/biomni/app
ExecStart=/opt/biomni/app/node_modules/.bin/tsx /opt/biomni/app/services/mcp-server/index.ts
```

`prod-apply.sh` 第 [5] 步 `tar -xzf src-slim.tgz -C /opt/biomni/app` 覆盖了 `services/**`、
`scripts/**`，而 `tsx` 在启动时就把 TS 载入内存。只重启 `biomni` 的话，MCP 会继续跑旧代码，
磁盘上是新代码 —— 两边不一致且没有任何日志告警。所以：

- `prod-apply.sh` 第 [10] 步在 **web 起服成功且本机 HTTP 2xx 之后**重启 `biomni-mcp`
  （`SVC_MCP` 默认 `biomni-mcp`，不存在则打印 `MCP_RESTARTED=no（UNIT_ABSENT=…）` 跳过）；
  重启失败**不重试**（避免 OAuth 端点反复抖动），只记 `MCP_RESTARTED=no` 并 warn。
- `prod-smoke.sh` 第 [2b] 步独立断言，**两条都要**：
  ① `GET http://127.0.0.1:43128/healthz` 必须 `200`；
  ② `GET http://127.0.0.1:43128/` 必须自报 `"service": "bioagent-mcp"`。
  任一不满足 → `SMOKE_MCP_FAIL …`。**为什么加②**：这个端口历史上真的被别的 node 进程占用过
  （见上「Plan/Execute 网关（已退役）」），别人的 `/healthz` 也是 200 —— 只判 200 会假绿；
  自报身份把「端口活着」升级成「是 BioAgent 的 MCP 活着」。
  探活路径实测口径：`/healthz` = **200**（用它）、`/health` = 404（别用）、
  `/mcp` 无凭据 GET 返回 405 属正常（换一版实现可能变 401/400，**不能拿它判活**）、
  `/` = 200 且返回 `{"status":"ok","service":"bioagent-mcp","protocol":"2025-06-18","version":"0.1.0"}`
  （所以②今天不会假红）。unit 不存在时打 `SVC_MCP_ABSENT` 跳过，不 fail；失败信息带
  `unit=… port=43128 path=/healthz code=… self_id=…`，方便当天定位。
- **已知配置缺口（不在本 PR 处理）**：产机 `biomni-mcp` 的 `BIOAGENT_MCP_UPSTREAM_TOKEN`
  没配，2026-12-01 与 2026-12-05 两次重启打的是同一条 warn；补它属另一条线，别混进发版改动。
- `biomni-scheduled-tasks` 是 oneshot + timer，下一次 tick 自然取新代码，不需要重启。

> **本条是补结构性缺口，不是修某个已知回归**：`PREV(08d138f5)..main(35dff9b5)` 的 229 个文件里
> `services/mcp-server/**` **零变更**，`services/**` 的 17 处改动全在 `services/biomni-worker/`
> （Python 侧，产机 web / mcp 都不加载）。所以本次发版不重启 mcp 也不会跑错代码 ——
> 但「新代码落盘、进程仍跑旧代码」这个缺口必须堵上，否则下一次改 `services/mcp-server/**`
> 就会静默失效。

### 路径形态：原地 `/opt/biomni/app`，不是 symlink

`biomni.service` 的 `ExecStart=/usr/bin/node /opt/biomni/app/node_modules/next/dist/bin/next start`，
`WorkingDirectory=/opt/biomni/app`，`/opt/biomni/app` 本身是普通目录（`ls -ld` 无箭头）。
所以 `prod-apply.sh` 的「原地覆盖 + rsync `.next`」模型与产机实际形态一致；
`activate-release.sh` 那套 `releases/<sha>` 软链切换**不是当前产机的形态**，
`/opt/biomni/releases/previous-release` 是 11-22 的遗留目录。

### `releases/current.json` 不可作为版本判据

```
$ cat /opt/biomni/releases/current.json
{ "gitSha": "b1af83cd…", "recordedAt": "2026-11-22T06:49:11Z", … }
$ cat /opt/biomni/app/VERSION
08d138f59f8c6a4552b6e7c1aa6d315d4a704c2e
```

`current.json` 停在 11-22，且**没有任何脚本更新它**（一键路径不写它）。
**唯一判据是 `/opt/biomni/app/VERSION`**；`current.json` / `previous.json` 只当历史遗留看。

### 运维机不需要 rsync / jq

实测这台 Windows 运维机 `command -v rsync` / `jq` 都是 MISSING，但整条链不需要它们：
`release-gcp.sh` 只用 `ssh` / `scp`，`gen-prune.sh` 只用 `git` / `tar`，
`prod-apply.sh` / `prod-smoke.sh` 是在**产机**上执行的（产机 rsync / sha256sum / curl /
sqlite3 / node / npm / tar 全有，`sudo -n` 免密）。
所以阶段 0 预检断言的是 `git` / `ssh` / `scp` / `tar` 四个，**不是** rsync / jq。

两个已知坑（脚本已处理，排查时别重复踩）：

- **CRLF 假脏**：`docs/biomni-rebuild/**` 有 229 个文件在索引里存的是 CRLF，而 `.gitattributes` 要求 `eol=lf`，任何检出都恒为 `M`，provenance 会报 `release_source_dirty`。`gcp-build.sh` 用 `.git/info/attributes` 局部覆盖（不动 tracked 文件）。
- **浅克隆丢 lineage guard**：CI 检出树 `git rev-list --count HEAD` = 1，设 `BIOMNI_RELEASE_DEPLOYED_SHA` 必然误报 `release_lineage_diverged`。祖先关系要在完整历史端（运维机）验证后再决定是否加锚点。

旧的 `build-and-ship-win.sh` 只换 `.next`：不发源码树、不写 `VERSION`/`BUILD_ID`、不做 additive。GCP 不可用时才用它应急。

备份后先运行可加列脚本，再按环境配置执行 Prisma 迁移。可加列脚本依赖系统的 `sqlite3`。

### 只补列、不发版

在生产机上先备份，再对正在使用的库执行（可重复跑；列已在就打印 `ok`）：

```bash
sudo /opt/biomni/backup-db.sh

set -a; . /opt/biomni/biomni.env; set +a
sudo -u biomni env APP_DIR=/opt/biomni/app DATABASE_URL="${DATABASE_URL}" \
  bash /opt/biomni/app/deploy/tencent-cloud/ensure-sqlite-additive.sh
```

`DATABASE_URL=file:./dev.db` 对应 `/opt/biomni/app/prisma/dev.db`（相对 `prisma/schema.prisma`，不是进程工作目录）。也可以直接把文件路径当参数。

核对：

```bash
sqlite3 /opt/biomni/app/prisma/dev.db \
  "SELECT COUNT(*) FROM pragma_table_info('AnalysisPlan') WHERE name='species';"
# 期望 1

sqlite3 /opt/biomni/app/prisma/dev.db "SELECT COUNT(*) FROM AnalysisPlan;"
# 与备份前的行数一致
```

没有 `AnalysisPlan` 表时脚本跳过该列（空库交给不带 `--accept-data-loss` 的 `prisma db push` 建表）。若漏跑脚本，Next 进程第一次访问数据库时会执行同一份加列语句（`src/lib/db.ts`）。测试里 `BIOMNI_TEST_MODE=1`，不会改测试库。

`db push` 仍打印会丢数据的 diff 时，停下来看备份。不要补 `--accept-data-loss`。

## 本地构建与源码对应检查

`gcp-build.sh`（构建机）、`build-and-ship.sh` 与已弃用的 `build-and-ship-win.sh` 都通过 `release-provenance.mjs build` 执行 Next 构建。
构建前要求 Git 工作区干净（含未忽略的新文件）；成功后确认完整提交 SHA 和工作树文件摘要没有变化，
再原子写入 `.next/release-provenance.json`，记录源码摘要、`BUILD_ID` 及构建文件摘要。
Linux 脚本在本地构建成功后才开始同步远端源码。

Windows 的 `SKIP_BUILD=1` 会执行同一工具的 `verify`；没有清单、源码变化、构建 ID 不同、产物字节变化或工作区不干净都会中止。
旧 `.next` 没有清单时应重新构建，不能为旧产物事后补写清单。构建失败会删除旧清单。
本地只读核验可在仓库根目录执行：

```bash
node deploy/tencent-cloud/release-provenance.mjs verify
```

源码摘要覆盖 Git 跟踪文件的实际字节，符号链接记录链接文本。
产物摘要覆盖 `.next` 文件及目录，解引用依赖别名，排除根目录的 `cache`、清单和清单临时文件；
同一 `BUILD_ID` 下文件被新增、删除或改写也会拒绝复用。旧版清单需通过重新构建升级。
发送前核验的是解引用并打包后的暂存目录，而非原始 `.next`；打包只排除根 `cache`，保留嵌套同名目录。
也可从仓库根目录执行 `node deploy/tencent-cloud/release-provenance.mjs verify <暂存目录>` 核对实际发送内容。
忽略的 `.env`、依赖目录和外部链接目标不属于这份源码摘要。
此检查用于识别本地源码与旧构建错配；Windows 脚本仍只传输 `.next`，
因此清单本身不能证明远端源码、运行配置或最终部署 SHA 与本地一致；清单不是签名证明，也不校验文件权限。

## 参考基因组（易错）

物种索引放在 `/vol8/home/hnyy_lc/zhisheng-test/ref/<species>/<build>/`，以该目录的 `manifest.json` 为准（`star` 与 `gtf`）。作业从计划/项目的 `species` 与 `genomeBuild` 选择，缺 manifest 就失败，不会改用别的物种。

当前已经能用的仍是根上的大肠杆菌 K-12（`star_index` + `genes.gtf`）。只有物种明确为 `ecoli` 且新 manifest 还不存在时，STAR 脚本才读这套旧路径。`scripts/rebuild-star-index.sh` 里的 `plentiCRISPR.fa` 是历史残留。仓库里的 FASTQ 演示读段来自这套大肠杆菌序列；`SRR390728` 是人类 36 bp，不能拿去对大肠杆菌索引。

脚本同步、micromamba 环境变量和轮询见 `docs/phase1-tianhe-deploy.md`。能力矩阵见 `docs/sku-capability-matrix.md`。

## 回滚

**当前状态（2026-12-05 实测）：一键发版路径没有可用的「一条命令回滚」。**

`release-gcp.sh` → `prod-apply.sh` 这条路只产出 `releases/pre-<short>-<ts>/`，内容是本次切换前的
`.next`，外加 `source-sha`（这个回滚点对应的源码版本）和一个指向产机唯一那份 `node_modules`
的软链。它**不产出** `rollback-release.sh` → `activate-release.sh rollback` 要求的
`releases/previous-release/{.next,node_modules,source-sha}`：

- `activate-release.sh:242` 要求 `.next`、`node_modules`、`source-sha` 三者齐全，而一键路径只保留 `.next`；
- 即使补齐，`activate-release.sh:181` 还会在切服前跑 `git diff --quiet HEAD`；一键路径是 `tar`
  覆盖式解压、从不更新 `app/.git`，工作区永远「有 tracked 改动」，于是在停服之前就 die。

所以现在能说清楚的是：

| | 能不能退 |
|---|---|
| `.next` | 能。用回滚点 rsync 回去（命令见下） |
| 数据库 | 能。`/opt/biomni/backups/pre-deploy-*.db.gz`，先停服再还原 |
| `node_modules` | **不能**。产机上只有一份，本路径从不更新也从不切换它；`package-lock.json` 变了以后，回退 `.next` 不会把依赖退回去 |
| `releases/previous-release` | **不存在**。这个格式在一键路径上从未被创建过 |

`ROLLBACK.md` 描述的是另一条链（`build-and-ship.sh` / `activate-release.sh` 的候选 worktree +
依赖整体切换），不是一键路径。那条链的说明可以看，但别以为一键路径也有同样能力。

手工回退 `.next`（发版失败后最常用的一条）：

```bash
RP=$(ls -dt /opt/biomni/releases/pre-*/ | head -1); RP=${RP%/}   # 按 mtime 取最新，别用名字排序
sudo test -f "$RP/source-sha" && sudo cat "$RP/source-sha"       # 没有 source-sha = 旧格式回滚点，别用
sudo rsync -a --delete --exclude '/cache/' --exclude '/node_modules' --exclude '/source-sha' \
  "$RP/" /opt/biomni/app/.next/
sudo chown -R biomni:biomni /opt/biomni/app/.next
sudo cp "$RP/source-sha" /opt/biomni/app/VERSION
sudo systemctl restart biomni biomni-mcp        # mcp 也要重启，理由见上文
```

> `/opt/biomni/releases/` 里混着历史遗留（实测有 `pre-1c499d4c-20261113-215114`、`previous-release`、
> `current.json`、`previous.json`、`service-mode`、`web-session-*`），其中只有本次发版新产出的
> `pre-<short>-<ts>/` 带 `source-sha`。回滚前先 `ls -lt /opt/biomni/releases` 看清楚，
> 别拿 11-13 那份当"上一版"。

发版前额外做一次兜底快照（`prod-apply.sh` 的失败提示里也是这两条）：

```bash
sudo cp -a /opt/biomni/app/.next "/opt/biomni/releases/manual-$(date +%Y%m%d-%H%M%S)"
sudo gzip -c /opt/biomni/app/prisma/dev.db > "/opt/biomni/backups/pre-manual-$(date +%Y%m%d-%H%M%S).db.gz"
```

> 补齐 `previous-release` 格式（让 `rollback-release.sh` 真能用）是结构性改动，需要在产机上演练，
> 没有演练不上台。见 `ROLLBACK.md` 的现状说明。
