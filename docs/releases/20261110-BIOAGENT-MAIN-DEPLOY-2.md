# BioAgent 生产发布记录（2026-11-10，第二批）

目标：`https://bioagent.cloud`（腾讯云 `1.117.65.211`，`/opt/biogenius/app`）。
本批把线上从 `d661d52c` 升到 `d12dd9c0`（B6-6、B1-3 合并后的 `main`）。

## 发布版本

| 项 | 值 |
|---|---|
| 上一版 | `d661d52c`；`.next/BUILD_ID` = `JYODivcuv0A0XV7wnb-W5`；`VERSION` 误留 `d3d48aa9` |
| 本次部署提交 | `d12dd9c092f3fae809b5eb13ec80a4ce25ff8f99`（`feat(runtime): gate the enterprise external integrations entry (B6-6) (#582)`） |
| `BUILD_ID` | `ZVKNjaZ9hJFD1JiA5GGjw` |
| 构建源摘要 | `b09c96d431ad8ccfe56dbfa84811839c1fcc070ca4d35d204d0c0a8810dcf9f3` |
| 产物摘要 | `9326e1d3ccb867a4c6a16ecfb77e4fa0abf6997d3fb9997fb6bb52336bd80355`（4154 files） |
| 构建机 | Windows 本机，`deploy/tencent-cloud/release-provenance.mjs build`（Turbopack，Node 24.19.0，Next 16.3.4，56s） |
| 暂存/压缩 | 271.4 MB / 65 MB（0 个软链） |
| 线上 git HEAD | `d12dd9c0`（发布后已 `git reset --hard` 对齐） |

本批包含：

- `#582` B6-6：`ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS` 开关与 connectors 入口（默认关闭，无具体集成）。
- `#583` B1-3：`/pipelines` 首屏加载态，外壳移入 layout，加载时保留页面框架。
- 同期已合入 `main` 的 `#584` `/pipelines` 布局对齐、`#585` worker oracle CI、`#586` B6-1 子代理嵌套 trace、`#587` 文档清理。

## 备份（发布前）

- 数据库：`/opt/biogenius/backups/db-20261110-112715.db.gz`（681 KB，`sqlite3 .backup` 热备）
- 旧构建：`/opt/biogenius/backups/next-before-20261110-112716.tgz`（66 MB，排除 `.next/cache`）
- 发布前线上库 sha256：`ee4924b505fa97a43deeeaad170cf3e94c361f013417b642509a011a15cb9eec`（运行中会随会话写入变化，仅作当时记录）

## 依赖与 schema 差异

- `npm ci --no-audit --no-fund`：57s；随后 `npx prisma generate` 成功。
- 从线上库副本执行：
  `npx prisma migrate diff --from-url file:./prisma/prod-snapshot.db --to-schema-datamodel prisma/schema.prisma --script`
- 差异与上一份发布记录一致，**没有执行**：
  - 22 张 `A1*` / `Runtime*FinancialClose*` / `RuntimeChargePolicy` 等表的 `DROP TABLE`；
  - `AgentModelRegistrationReceipt` 的 Prisma 重建（`CREATE new_…` + `DROP` + `RENAME`）。
- 没有 `ALTER TABLE … ADD COLUMN`，也没有其他新表。本次没有运行 `prisma db push`，没有迁移。

## 发布步骤

1. 构建前确认 `git status` 干净，`HEAD = d12dd9c0`；`tsc --noEmit` 通过。
2. `CODEBUDDY_SAFE_DELETE_ENABLED=0 BIOGENIUS_RELEASE_DEPLOYED_SHA=d661d52c… node deploy/tencent-cloud/release-provenance.mjs build`
   - 输出 `source=d12dd9c0… build=ZVKNjaZ9hJFD1JiA5GGjw`，`lineage=ancestor deployed=d661d52c…`。
3. `release-provenance.mjs stage`：4155 个文件（含清单自身），0 reparse point；打包上传 `~/next-ship.tgz`。
4. 线上：
   - `sudo rsync -a --delete --exclude '/cache/' ~/next-ship/ /opt/biogenius/app/.next/`
   - `printf '%s\n' d12dd9c0… | sudo tee /opt/biogenius/app/VERSION`
   - `sudo chown -R biogenius:biogenius /opt/biogenius/app/.next /opt/biogenius/app/VERSION`
   - `sudo systemctl restart biogenius && sudo systemctl restart biogenius-gateway`
5. `git -C /opt/biogenius/app fetch` 后 `reset --hard d12dd9c0`，使 git、`VERSION`、`.next` 三者一致。
6. 清理 `~/next-ship` 与 `~/next-ship.tgz`。

## 验收（发布后实测）

| 检查 | 结果 |
|---|---|
| `/`、`/login`、`/pricing`、`/pipelines` | 200 / 200 / 200 / 200 |
| `POST /api/auth/login`（演示号） | 200，返回 user 与 token |
| 网关 `http://127.0.0.1:43128/health` | 200 |
| `/api/about` | `version=d12dd9c0…`，`buildId=ZVKNjaZ9hJFD1JiA5GGjw` |
| `.next/release-provenance.json` | 与本地构建的 source/payload 摘要逐项一致 |
| `journalctl -u biogenius` | 4 分钟内 0 条 `Cannot find module` / `PrismaClientInitializationError` |
| `systemctl is-active biogenius biogenius-gateway` | active / active |
| 行数（发布后） | User=6，Project=6，AnalysisPlan=30，Conversation=58 |

## 回滚

1. 构建：
   ```bash
   sudo rm -rf /opt/biogenius/app/.next
   sudo tar xzf /opt/biogenius/backups/next-before-20261110-112716.tgz -C /opt/biogenius/app
   sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
   ```
2. 代码与版本：
   ```bash
   echo d661d52cb76c757994a6932e45c952da5d5033f9 | sudo tee /opt/biogenius/app/VERSION
   sudo -u biogenius git -C /opt/biogenius/app reset --hard d661d52c
   sudo systemctl restart biogenius biogenius-gateway
   ```
3. 数据库（仅在确认数据损坏时）：
   ```bash
   sudo systemctl stop biogenius
   gunzip -c /opt/biogenius/backups/db-20261110-112715.db.gz > /opt/biogenius/app/prisma/dev.db
   sudo chown biogenius:biogenius /opt/biogenius/app/prisma/dev.db
   sudo systemctl start biogenius
   ```
4. 按上表重新冒烟。

## 未声称

- 没有跑全量 `npm test`；没有做浏览器端回归；没有覆盖真实模型调用与支付链路。
- CI 并非全绿。`#582` / `#583` 的 `agent-guards`、`go-owned-postgres`、`settle-and-figures` 是 `main` 上已有的红项（`d661d52c` 的 `go-owned-postgres` / `settle-and-figures` 同样失败）；本次发布的准入门是 `release gate (biomni-a1)`、`node-integration`、`tsc`、本地构建与冒烟。
- 发布前线上 `VERSION` 为 `d3d48aa9`，与 git HEAD `d661d52c` 不一致；本批已把 `VERSION` 写为 `d12dd9c0`，之后每次发布都应同步这一文件。
