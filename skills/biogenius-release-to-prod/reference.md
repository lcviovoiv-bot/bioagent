# reference — BioGenius 发版细节

配套主文档：[SKILL.md](SKILL.md)。本文件只在需要查细节时读：provenance 机制、门禁全表、deploy.sh 用法、首装、SQLite 加列、网关、证据模板。

## A. release-provenance 机制

清单落在 `.next/release-provenance.json`（version 2）：

```json
{ "version": 2,
  "source":  { "gitSha": "<40位>", "digest": "<sha256>" },
  "buildId": "<BUILD_ID>",
  "payload": { "digest": "<sha256>", "files": 3204 } }
```

- **source 身份**：先要求 `git status --porcelain` 为空，再对 `git ls-files --cached --others --exclude-standard` 的文件逐一哈希实际字节；符号链接只记链接文本；`.next/**` 若被跟踪直接报 `build_output_tracked`。忽略的 `.env`、`node_modules`、外部链接不在其中。
- **payload 身份**：遍历 `.next`，排除**根** `cache/` 与清单自身，解引用软链；文件新增/删除/改写都会改变 digest。
- **三个子命令**
  - `build`：删旧清单 → 记录 source → （必要时 prisma generate）→ `next build` → 核对 source 前后未变 → 原子写清单。失败删清单。
  - `verify [dir]`：重算 source/payload 与清单比对；dir 省略即 `.next`。`SKIP_BUILD=1` 走的就是它。
  - `stage <empty-dir>`：先 verify → 以 `dereference` 复制到空目录（于是 Prisma 别名实体化）→ 对暂存目录再 verify。
- 开关：`BIOGENIUS_RELEASE_WEBPACK=1` 用 webpack 构建；`BIOGENIUS_RELEASE_REUSE_PRISMA_CLIENT=1` 复用 schema 相同的已安装 client（schema 文本按块归一化比对，不一致即失败）。
- **边界**：清单只证明「本地源码 ↔ 这份产物」配对，不是签名，也不证明远端运行配置或最终部署 SHA。

## B. 门禁与 CI 全表

本地必跑（构建前，全部在仓库根执行）：

| 门禁 | 命令 | 拦什么 |
|---|---|---|
| Prisma Client | `npm run prisma:generate` | 新克隆没有生成的 client，后面 tsc/测试全崩；**必须早于 tsc** |
| 类型 | `npx tsc -p tsconfig.json --noEmit` | 类型错误 |
| 目录漂移 | `npm run check:catalog-drift` | `skus.json` 的 id/价格/资源/成熟度与 `PIPELINES` 漂移 |
| 四套 guard | `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 --test-skip-pattern "public capability catalog" tests/geo-public.test.ts tests/production-gates.test.ts tests/sqlite-additive.test.ts tests/formal-use.test.ts` | 公开 GEO 文案、生产可提交与沙箱钱、SQLite 可加列、formalUse 诚实度 |
| 品牌 / SKU | `node scripts/check-public-brand.mjs`；`node scripts/check-sku-matrix.mjs` | 退役品牌残留；能力矩阵重渲染不一致 |
| 后台隔离 | `python -B scripts/check-admin-console-isolation.py` | admin 测试写了继承的 `DATABASE_URL` 或污染 sentinel 目录 |
| 本次改动测试 | `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/<file>.test.ts` | 回归 |

注意：
- 本地四套 guard 带 `--test-skip-pattern`，CI 的 `agent-guards` 不带。发版前把 skip 去掉再跑一次，否则本地绿 ≠ CI 绿。
- 并发固定 `1`、必须在仓库根跑：`production-gates` 会在运行中改 `NODE_ENV`/`PAYMENT_SANDBOX`，`geo-public`/`sqlite-additive` 按 `process.cwd()` 读相对路径。
- Windows 下测试内部调用 `spawnSync npx` 会 `ENOENT`，统一用 `node node_modules/tsx/dist/cli.mjs`；`sqlite-additive` 还依赖真实的 `bash.exe` 与 `sqlite3.exe`（可用 `BIOGENIUS_TEST_BASH` 指定）。

CI（self-hosted Windows runner，`pull_request` + `push: main` + `workflow_dispatch`，无 paths 过滤）：

| workflow | job 内容 |
|---|---|
| `ci.yml` | catalog-drift；settle-and-figures（结算/出图 7 套 + 支付 4 套 + `python tests/figure-publication.test.py`）；go-owned-postgres（`scripts/ci-owned-postgres.py` 起临时 PG 跑 Go 回归，缺 `BIOGENIUS_CI_PG_BIN` 直接失败） |
| `agent-guards.yml` | 单 job 串行 60 步：shell-tools 预检 → `prisma:generate` → 品牌 → `tsc` → 十余组 node test → 管理台隔离 → Plan V2 生成物 `git diff --exit-code` → `check-reviewed-ci-coverage.mjs --strict` |
| `biomni-integration.yml` | linux-contracts（票据向量、沙箱/账本契约、worker RPC）+ node-integration（A1 审批/凭证/工件） |
| `public-brand.yml` / `sku-matrix.yml` | 品牌脚本 + 身份测试；SKU 矩阵脚本 |

三条与发版直接相关的事实：
1. **仓库没有 deploy job**。合并门禁 ≠ 发布门禁；发布前最后一道是 `preflight-env.sh` + `deploy.sh`（见 §C/§E）。
2. **基线不是绿的**：`docs/VERIFICATION-20261010.md` 记录过 795 例 46 失败（python3 是 MS Store 占位、缺 matplotlib/Rscript、EPERM）。发版说明必须区分「既有红」与「本次引入」。
3. `scripts/check-organization-matrix-isolation.py` 与 `scripts/biomni-tool-matrix.ts` **没有接入任何 workflow**，属于手工门禁。


## C. deploy.sh 用法矩阵（服务器侧，sudo）

| 场景 | 命令 |
|---|---|
| 依赖没变，产物已传 | `sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh` |
| 依赖没变，要拉码 | `sudo SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh` |
| package.json 变了 | `sudo BUILD_MODE=skip /opt/biogenius/deploy.sh` |

`deploy.sh` 的固定顺序：生产预检 → 备份库 → （git fetch/reset，可跳过）→ `npm ci` → `prisma generate` → `ensure-sqlite-additive.sh` → `prisma db push`（不带 `--accept-data-loss`，要删数据就停）→ 重写网关 unit → 重启 `biogenius-gateway` 与 `biogenius` → 双健康检查（`HEALTH_TRIES=150`，每 2s 一次）→ 退出 0 才算成功。

它**从不构建**：`BUILD_MODE != skip` 在开头就 `die`。它也**不搬运产物**——产物必须先由构建机同步到 `.next`。

## D. 首次搭建要点（一次性）

- **deploy key**：`read_only` 必须用 JSON body 传布尔（`-f read_only=true` 会被当字符串）。
- **app 目录变 git 仓库**：两个坑——早期从 Windows 拷入源码属主是 UID 197608，需 `chown`；root 跑 `git -C` 触发 dubious ownership，脚本已改 `sudo -u biogenius git`，并给两个用户加 `safe.directory`。
- **天河 ln2 密钥**：云端连不上 `25.8.100.22:22`，只能走 EasyConnect SOCKS5 `127.0.0.1:1080`；新生成一把，用隧道 root 密钥登录一次把公钥**追加**到 ln2。
- **env 双写**：`/opt/biogenius/biogenius.env`（systemd 读）与 `/opt/biogenius/app/.env`（Next 构建期可能内联）。`DATABASE_URL=file:./dev.db` → 实际文件 `app/prisma/dev.db`（Prisma 相对 schema 目录解析）；写成 `file:./prisma/dev.db` 会落到 `prisma/prisma/dev.db`。
- **唯一权威**：`sudo ln -sf /opt/biogenius/app/deploy/tencent-cloud/deploy.sh /opt/biogenius/deploy.sh`，避免改错副本。

## E. preflight 生产门禁（preflight-env.sh）

`deploy.sh`/`install.sh` 强制按 production 校验；手工跑 `preflight-env.sh <env> production`。

| 规则 | 失败含义 |
|---|---|
| 任何值含 Windows 盘符或反斜杠 | 生产只接受 Linux 路径 |
| `BIOGENIUS_WORK_DIR_ROOTS` 缺 `/opt/biogenius/app/blobs` | 每个作业的 workDir 都会被 400 |
| `BIOGENIUS_ALLOW_STUB_PRODUCTION=1` | 未接线的 stub 流水线可以计费提交 |
| `SMS_SANDBOX != 0` 或缺省 | 验证码回显到 API，可接管账号 |
| `SMS_PROVIDER != tencent` | 同上（sandbox 即使 `SMS_SANDBOX=0` 也回显） |
| `PAYMENT_SANDBOX=1` | 可给钱包充虚假余额 |
| `DATABASE_URL` 解析到 `prisma/prisma/dev.db` | 库文件错位，`db push` 会新建空库 |
| `BIOGENIUS_GATEWAY_HOST != 127.0.0.1` | 网关 token 无 TLS 暴露 |
| `BIOGENIUS_CONTROL_PROXY=1` | 只是警告：这台机器没有 biogeniusd |

凭据未就绪时的过渡写法：`SMS_SANDBOX=0`、`SMS_PROVIDER=tencent`、`SMS_REQUIRED=0`（注册/重置返回 503，不回显验证码）。**不要**为了让注册能用把 `SMS_SANDBOX` 改回 1。

## F. 网关（biogenius-gateway）

- 只听 `127.0.0.1:43128`；`BIOGENIUS_GATEWAY_TOKEN` 为空则拒绝启动，`deploy.sh` 在构建前就会失败。
- `Environment=BIOGENIUS_GATEWAY_HOST=127.0.0.1` 在 unit 里覆盖 env 文件。
- 首次启动会建 venv 装 Python 依赖，健康检查最多等约 5 分钟；之后 `curl http://127.0.0.1:43128/health`。
- 这台腾讯云不跑 Go 控制面：`BIOGENIUS_CONTROL_PROXY=0`。

## G. SQLite 可加列

- `AnalysisPlan.species`、`AnalysisPlan.genomeBuild`、`Project.species`、`Project.genomeBuild` 都是 `TEXT NOT NULL DEFAULT ''`，只加列、不重建表（语句在 `prisma/sql/20261009_analysis_plan_species.sql`）。
- 脚本幂等：列已在就打印 `ok`。`deploy.sh` 在 `db push` 之前自动跑。
- 手工补列：先 `sudo /opt/biogenius/backup-db.sh`，再

```bash
set -a; . /opt/biogenius/biogenius.env; set +a
sudo -u biogenius env APP_DIR=/opt/biogenius/app DATABASE_URL="${DATABASE_URL}" \
  bash /opt/biogenius/app/deploy/tencent-cloud/ensure-sqlite-additive.sh
```

- 核对：`sqlite3 /opt/biogenius/app/prisma/dev.db "SELECT COUNT(*) FROM pragma_table_info('AnalysisPlan') WHERE name='species';"` 期望 1；行数与备份前一致。

## H. 证据模板（docs/releases/DEPLOYMENT-<date>.md）

```markdown
# 部署记录 · <YYYY-MM-DD> · <version>

| 项 | 值 |
|---|---|
| 目标主机 | ubuntu@1.117.65.211 |
| 应用目录 | /opt/biogenius/app |
| 版本 / tag | <version> / v<version> |
| 提交 | <40 位 SHA> |
| BUILD_ID | <id> |
| 产物 | <N> 文件 / <size>；tar.gz <size>，sha256 <hash> |
| 回滚点 | /opt/biogenius/releases/pre-<version>-<ts> |
| 数据库/环境变量变更 | 无（或逐条列出） |

## 步骤与实测
1. `release-provenance.mjs build` → `source=<sha> build=<id>`，exit 0
2. `stage` → <N> 文件 / <size> / 0 软链
3. 上传 → 远端 sha256 与本地一致
4. 回滚点已建 → `rsync --delete` 落位 → `chown`
5. 重启两服务 → 均 active

## 冒烟（阻断式）
| 检查 | 结果 |
|---|---|
| / 、/login 、/api/bioskills | 200 |
| POST /api/auth/login | 200 |
| Cannot find module（5 分钟内） | 0 |
| nginx 5xx（近 3000 行） | 0 |

结论：SMOKE_PASS / 失败项与处置

## 回滚
（快照路径 + 命令）

## 遗留
（未部署内容、既有红、风险）
```

实战样本：`docs/releases/DEPLOYMENT-20261104.md`（0.2.0，含逐步实测、冒烟表、回滚点）。

## I. 服务器命令速查

```bash
systemctl status biogenius biogenius-gateway
journalctl -u biogenius -n 80 --no-pager
journalctl -u biogenius-gateway -n 80 --no-pager
curl -s http://127.0.0.1:43128/health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/login
sqlite3 /opt/biogenius/app/prisma/dev.db "SELECT COUNT(*) FROM AnalysisPlan;"
sudo ls -lh /opt/biogenius/releases/ /opt/biogenius/backups/
sudo tail -n 3000 /var/log/nginx/access.log | awk '$9 ~ /^5/' | wc -l
```
