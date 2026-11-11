# 腾讯云部署（1.117.65.211 / bioagent.cloud）

`deploy.sh` 在主机上发布。它不在本机跑 `next build`。`BUILD_MODE` 未设置时脚本以状态码 1 退出。`BUILD_MODE=remote` 同样退出。先在构建机运行 `deploy/tencent-cloud/build-and-ship-win.sh`，再以 `BUILD_MODE=skip` 在主机上发布。
流程：生产预检 → 备份数据库 → 拉 `origin/main` → 依赖 → `prisma generate` → 可加列（`AnalysisPlan.species`）→ `db push`（不用 `--accept-data-loss`）→ 跳过本机构建 → 安装/重启 `biogenius-gateway` 与 `biogenius` → 两边健康检查。

本目录只放**脚本与模板**，私钥、token、填好的 `.env` 一律不入库。

## 文件

| 文件 | 作用 |
|---|---|
| `deploy.sh` | 发布脚本（仓库版是唯一权威，见下方「软链」） |
| `ensure-sqlite-additive.sh` | 给已有 SQLite 加 `AnalysisPlan.species` 等列，不重建表 |
| `biogenius.service` | Next.js systemd unit（`/etc/systemd/system/`） |
| `biogenius-gateway.service` | Plan/Execute 网关 systemd unit（只听 `127.0.0.1:43128`） |
| `preflight-env.sh` | 生产门禁：Windows 路径、stub、短信沙箱、支付沙箱、`DATABASE_URL` |
| `backup-db.sh` | 数据库备份（cron 每天 03:00） |
| `build-and-ship.sh` | 异地构建 + 产物同步（无 git 时的兜底路径） |
| `check-domain.sh` | 域名/证书检查 |
| `biogenius.env.example` | **systemd EnvironmentFile 模板** |
| `ssh-config.example` | `biogenius` 用户的 SSH 配置模板 |

## 首次搭建（一次性）

### 1. Deploy key（GitHub，只读）

```bash
sudo -u biogenius ssh-keygen -t ed25519 -f /opt/biogenius/.ssh/id_ed25519_deploy -N '' -C 'biogenius-cloud-deploy'
PUB=$(sudo cat /opt/biogenius/.ssh/id_ed25519_deploy.pub)
# read_only 必须用 JSON body 传布尔，-f read_only=true 会被当字符串 → 实测拿到 false
echo "{\"title\":\"biogenius-cloud-deploy\",\"key\":\"$PUB\",\"read_only\":true}" \
  | gh api repos/lcviovoiv-bot/BioGenius/keys --input - --jq '.id, .read_only'
```

### 2. 把 app 目录变成 git 仓库

```bash
cd /opt/biogenius/app
sudo -u biogenius git init -q -b main
sudo -u biogenius git remote add origin git@github.com:lcviovoiv-bot/BioGenius.git
sudo -u biogenius git fetch origin
sudo -u biogenius git checkout -f main && sudo -u biogenius git reset --hard origin/main
```

两个必踩的坑：

- **`Permission denied` 无法 unlink**：早期从 Windows 拷入的源码属主是 UID 197608，`git checkout -f` 替换不了。
  `sudo find app -not -path '*/node_modules/*' -not -path '*/.next/*' -not -path '*/blobs/*' ! -user biogenius -exec chown biogenius:biogenius {} +`
- **`dubious ownership`**：脚本以 root 跑 `git -C $APP_DIR rev-parse` 会触发 git 安全检查，`set -e` 下直接中断、后续全不执行。
  脚本已改成 `sudo -u $APP_USER git ...`；另外给两个用户都加上：
  `sudo git config --global --add safe.directory /opt/biogenius/app`

### 3. ln2 登录密钥（天河）

云端**无法直连** `25.8.100.22:22`（永远 timeout），只能走 EasyConnect 的 SOCKS5 `127.0.0.1:1080`。
不要复用 `/opt/tianhe-link/keys/id_ed25519` 的副本（biogenius 用它报
`identity_sign: contents do not match public`），直接新生成一把：

```bash
sudo -u biogenius ssh-keygen -t ed25519 -f /opt/biogenius/.ssh/id_ed25519_ln2 -N '' -C 'biogenius-cloud-ln2'
PUB=$(sudo cat /opt/biogenius/.ssh/id_ed25519_ln2.pub)
# 用隧道现有的 root 密钥登录一次，把新公钥追加到 ln2（追加，不覆盖）
sudo ssh -i /opt/tianhe-link/keys/id_ed25519 \
  -o ProxyCommand='nc -X 5 -x 127.0.0.1:1080 %h %p' \
  -o BatchMode=yes -o StrictHostKeyChecking=accept-new hnyy_lc@25.8.100.22 \
  "grep -q biogenius-cloud-ln2 ~/.ssh/authorized_keys || printf '%s\n' '$PUB' >> ~/.ssh/authorized_keys"
```

验证（必须能拿到 `ln2` 和 `hnyy_lc`）：

```bash
sudo -u biogenius ssh -i /opt/biogenius/.ssh/id_ed25519_ln2 \
  -o ProxyCommand='nc -X 5 -x 127.0.0.1:1080 %h %p' -o BatchMode=yes hnyy_lc@25.8.100.22 'hostname; whoami'
```

### 4. 环境变量要**双写**

systemd 读的是 `/opt/biogenius/biogenius.env`，**不是** `app/.env`。
只改 `app/.env` 不会生效（Next 还可能在构建期内联），`HPC_*` 这类运行时变量两份都要有。

```bash
sudo install -o biogenius -g biogenius -m 600 biogenius.env.example /opt/biogenius/biogenius.env
# 然后按实际值填写；同样的 HPC_* 也要写进 /opt/biogenius/app/.env
# 网关 token、作业目录、短信和支付开关以 biogenius.env 为准（两个 systemd unit 都读它）
sudo /opt/biogenius/preflight-env.sh /opt/biogenius/biogenius.env production
```

`DATABASE_URL` 用 `file:./dev.db`。Prisma 相对 `prisma/schema.prisma` 解析 SQLite 路径，不是相对进程的工作目录：

| 取值 | 实际文件 |
|---|---|
| `file:./dev.db` | `/opt/biogenius/app/prisma/dev.db`（正确，`backup-db.sh` / `deploy.sh` 备份这一份） |
| `file:./prisma/dev.db` | `/opt/biogenius/app/prisma/prisma/dev.db`（错误。`install.sh` 旧模板会生成这个） |

如果机器上已经有 `prisma/prisma/dev.db` 而没有 `prisma/dev.db`，先把文件移过去再改 URL，否则 `db push` 会新建一个空库。

## Plan/Execute 网关

`biogenius-v1` 和多步流水线要有本机网关（`scripts/biogenius-gateway.sh` → uvicorn）。`install.sh` 安装 `biogenius-gateway.service` 并 `enable`；`deploy.sh` 每次发布刷新 unit、`restart` 网关和 Next，并请求 `http://127.0.0.1:43128/health`。

- 用户 `biogenius`，`EnvironmentFile=/opt/biogenius/biogenius.env`，`ReadWritePaths=/opt/biogenius`
- unit 里的 `Environment=BIOGENIUS_GATEWAY_HOST=127.0.0.1` 覆盖 env 文件，不会绑到 `0.0.0.0`
- `BIOGENIUS_GATEWAY_TOKEN` 写在 `biogenius.env`（两边进程都能看到）。空 token 时网关拒绝启动，`deploy.sh` 会在构建前失败
- `BIOGENIUS_WORK_DIR_ROOTS=/opt/biogenius/app/blobs`。Windows 路径（`D:\...`）会让每个作业的 workDir 被 400 拒绝
- 这台机器不跑 Go 控制面：`BIOGENIUS_CONTROL_PROXY=0`，不要为了网关去装 biogeniusd
- 依赖：`python3-venv`（`install.sh` 会装）。首次启动要装 Python 依赖，健康检查最多等约 5 分钟

```bash
systemctl status biogenius-gateway
curl -sS http://127.0.0.1:43128/health
journalctl -u biogenius-gateway -n 80
```

## 生产短信与支付

`install.sh` / `deploy.sh` 在 `NODE_ENV=production`（Next 的 unit 写死了这个值）时拒绝下面几项：

| 配置 | 为什么不能留在生产 |
|---|---|
| `BIOGENIUS_WORK_DIR_ROOTS` 含 Windows 路径，或没有 `/opt/biogenius/app/blobs` | 所有 BioGenius 作业失败 |
| `BIOGENIUS_ALLOW_STUB_PRODUCTION=1` | 未接线的 stub/hybrid 流水线可以计费提交（tme-immune） |
| `SMS_SANDBOX` 不是 `0`，或 `SMS_PROVIDER` 不是 `tencent` | 沙箱把验证码放进 API 响应，找回密码即可接管账号 |
| `PAYMENT_SANDBOX=1` | 用户可以给钱包充入虚假余额 |
| `PAYMENT_NOTIFY_SECRET` 缺少专用值、与上传密钥相同，或配置使用种子默认值 | 预检拒绝发布。回调签名必须使用独立的生产密钥 |
| SQLite 里仍有演示用户，或管理员口令仍是种子默认值 | 预检拒绝发布。已有会话同样经过生产校验 |

上线后，生产后台浏览器和 CLI 的旧格式会话需要重新登录。旧记录没有保存签发时的凭据状态，改掉默认口令后也无法判定旧令牌来源。
| `BIOGENIUS_GATEWAY_HOST` 不是 `127.0.0.1` | 网关 token 没有 TLS |
| `DATABASE_URL=file:./prisma/dev.db` | 库文件落到 `prisma/prisma/dev.db` |

短信目标：`npx tsx scripts/sms-preflight.ts` 退出码为 0 之后，`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`SMS_REQUIRED=1`，并填上真实腾讯云密钥、签名和三个模板 ID。密钥只放在服务器上的 `biogenius.env`，不要写进仓库。

凭据还没有时的过渡（模板里的默认值）：`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`SMS_REQUIRED=0`。注册和重置密码返回 503，响应里没有验证码；已有账号仍可用密码登录。不要为了“先能注册”把 `SMS_SANDBOX` 改回 `1`。

`PAYMENT_SANDBOX` 生产默认 `0`。这台机器的 unit 固定 `NODE_ENV=production`，不要在这里开支付沙箱做演示。

### 启用天河 pull-agent 派发

生产默认：`HPC_ADAPTER=hpc-agent` + `BIOGENIUS_AGENT_PIPELINES=bulk-rnaseq-fastq-v1`
（白名单走出站 Agent；其余集群 SKU 回落 `tianhe-yh` SSH）。凭证已在
`app/.env` 里时，一键双写并重启：

```bash
# 当前 main 可直接跑：白名单 → pull-agent，其余集群 SKU → tianhe-yh SSH
sudo bash /opt/biogenius/app/deploy/tencent-cloud/enable-hpc-agent-dispatch.sh
# 部署 approve-adapter 回落后，主路径改为 hpc-agent：
sudo USE_HPC_AGENT=1 bash /opt/biogenius/app/deploy/tencent-cloud/enable-hpc-agent-dispatch.sh
```

超算侧 Agent 须使用同一 `BIOGENIUS_AGENT_ID` / `BIOGENIUS_AGENT_TOKEN`，且
`BIOGENIUS_CLOUD_URL=https://bioagent.cloud`。

## 让仓库版成为唯一权威（软链）

服务器上历史遗留了两份脚本（`/opt/biogenius/deploy.sh` 与 `app/deploy/tencent-cloud/deploy.sh`），
很容易改错一份。把运行那份指向仓库版本，拉码即同步：

```bash
sudo ln -sf /opt/biogenius/app/deploy/tencent-cloud/deploy.sh /opt/biogenius/deploy.sh
sudo bash -n /opt/biogenius/deploy.sh && echo ok
```

## 日常部署

```bash
sudo SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh             # 依赖未变
sudo BUILD_MODE=skip /opt/biogenius/deploy.sh                       # package.json 变了
sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh # 产物已由 build-and-ship-win.sh 同步
```

不要省略 `BUILD_MODE=skip`。省略或写成 `BUILD_MODE=remote` 时，`deploy.sh` 以状态码 1 退出，并且不在这台 2G 主机上跑 `next build`。产物由 `deploy/tencent-cloud/build-and-ship-win.sh` 在构建机生成。

发布前确认 `biogenius.env` 里已有 `BIOGENIUS_GATEWAY_TOKEN`。`deploy.sh` 会同时重启 `biogenius` 和 `biogenius-gateway`。

## 离线发布与 AnalysisPlan.species

`AnalysisPlan.species` 已在 `prisma/schema.prisma` 里（`TEXT NOT NULL DEFAULT ''`）。旧生产库没有这一列时，Prisma 客户端一查计划就会报 `no such column: species`。

补列只用加列，不用 `prisma db push --accept-data-loss`。SQLite 对「常量默认值的 `ADD COLUMN`」不会重写已有行；旧行的 `species` 是空字符串，物种仍留在 `paramsJson`。同一次补上的还有 `AnalysisPlan.genomeBuild`、`Project.species`、`Project.genomeBuild`（当前客户端会把这四列一起读出来）。语句在 `prisma/sql/20261009_analysis_plan_species.sql`。

> **自定义迁移库（当前生产）**：生产库里有一批由评审 SQL 建立、不在 Prisma schema 中的运行表（`A1*`、`Runtime*FinancialClose*` 等，A1 运行时/收尾用）。`prisma db push` 会把它们当成多余表并要求 `--accept-data-loss` 删除，因此生产用 `BIOGENIUS_SKIP_DB_PUSH=1` 跳过 db push：加列仍由 `ensure-sqlite-additive.sh` 完成，新表由 `prisma/sql/*.sql` 评审产物创建。不要用 `--accept-data-loss` 让 db push 删掉这些表。
>`deploy.sh` 在 `prisma db push` 之前跑 `ensure-sqlite-additive.sh`。`db push` 如果自己退出（它认为要删数据），脚本会停，不再自动加上 `--accept-data-loss`。

### 异地构建（build-and-ship）

构建机执行 `deploy/tencent-cloud/build-and-ship.sh` 时，源码同步之后云端跑的是：

```bash
sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh
```

这条命令会备份库、跑可加列脚本、再 `prisma db push`（不带 `--accept-data-loss`），然后才重启。不要改成手动 `db push --accept-data-loss`。`node_modules` 里没有 `tsx` 也没关系：可加列脚本只依赖系统的 `sqlite3`。

### 只补列、不发版

在生产机上先备份，再对正在使用的库执行（可重复跑；列已在就打印 `ok`）：

```bash
sudo /opt/biogenius/backup-db.sh

set -a; . /opt/biogenius/biogenius.env; set +a
sudo -u biogenius env APP_DIR=/opt/biogenius/app DATABASE_URL="${DATABASE_URL}" \
  bash /opt/biogenius/app/deploy/tencent-cloud/ensure-sqlite-additive.sh
```

`DATABASE_URL=file:./dev.db` 对应 `/opt/biogenius/app/prisma/dev.db`（相对 `prisma/schema.prisma`，不是进程工作目录）。也可以直接把文件路径当参数。

核对：

```bash
sqlite3 /opt/biogenius/app/prisma/dev.db \
  "SELECT COUNT(*) FROM pragma_table_info('AnalysisPlan') WHERE name='species';"
# 期望 1

sqlite3 /opt/biogenius/app/prisma/dev.db "SELECT COUNT(*) FROM AnalysisPlan;"
# 与备份前的行数一致
```

没有 `AnalysisPlan` 表时脚本跳过该列（空库交给不带 `--accept-data-loss` 的 `prisma db push` 建表）。若漏跑脚本，Next 进程第一次访问数据库时会执行同一份加列语句（`src/lib/db.ts`）。测试里 `BIOGENIUS_TEST_MODE=1`，不会改测试库。

`db push` 仍打印会丢数据的 diff 时，停下来看备份。不要补 `--accept-data-loss`。

## 本地构建与源码对应检查

两个 `build-and-ship*.sh` 脚本都通过 `release-provenance.mjs build` 执行本地 Next 构建。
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
