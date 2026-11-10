# BioAgent 生产发布记录（2026-11-10）

目标：`https://bioagent.cloud`（腾讯云 `1.117.65.211`，`/opt/biogenius/app`），把线上从
`3e3aab77`（2026-11-05）升到当时 `main` 的最新提交。

## 发布版本

| 项 | 值 |
|---|---|
| 部署提交 | `d661d52cb76c757994a6932e45c952da5d5033f9`（`fix(atlas): repair GBK-encoded middot in atlas-app.css so UTF-8 builds pass`，PR #571） |
| 基线提交 | `513d1b86`（PR #569 合并后的 `main`）；`3e3aab77` 是线上一版 |
| `BUILD_ID` | `JYODivcuv0A0XV7wnb-W5` |
| 包版本 | `0.2.5` |
| 构建机 | Windows 本机，`deploy/tencent-cloud/release-provenance.mjs build`（Turbopack，Node 24.19.0，Next 16.3.4） |
| 产物 | 271.3 MB，压缩后 64.9 MB；`stage` 内 0 个软链 |

## 为什么先合并 #571

`src/components/workbench/biomni/atlas/atlas-app.css` 里 `content: " · "` 的分隔符被以 GBK
字节（`A1 A4`）提交，不是合法 UTF-8。Turbopack 在本机直接终止整个构建：

```
TurbopackInternalError: ... atlas-app.css [app-client] (css)
failed to convert rope into string
invalid utf-8 sequence of 1 bytes from index 61238
```

Linux CI 没有暴露它（lossy 解码），但 Windows 发布构建必挂。替换为同一字符的 UTF-8
编码（`C2 B7`）后构建通过；仓库内其余 `.ts/.tsx/.css/.json/.md/.py/.sql` 全量扫描
无非法 UTF-8（另两份是文档，未动）。

## 步骤

1. 备份（发布前）：
   - 数据库 `/opt/biogenius/backups/pre-deploy-20261110-090253.db.gz`（673 KB）
   - 旧构建 `/opt/biogenius/backups/next-before-20261110-090257.tgz`（4.7 MB）
2. 代码：`git fetch --tags --prune origin` → `git reset --hard d661d52c`（线上 `main`）。
   旧工作区因历史 Windows 检出带 9 千余个 CRLF 差异，重置后只剩 `docs/` 的换行差异和
   未跟踪的 `.env.bak-*`；`docs/` 不参与构建。
3. 依赖：`npm ci --registry=https://mirrors.tencentyun.com/npm` → **912 packages / 48s**。
4. Prisma：`npx prisma generate` 成功；以 `PrismaClient.scheduledTask.count()` 验证新
   schema 的模型在线上可查（返回 0）。
5. 发布 `.next`：`rsync -a --delete --exclude '/cache/' ~/next-ship/ /opt/biogenius/app/.next/`，
   `chown -R biogenius:biogenius`，`systemctl restart biogenius biogenius-gateway`。

## 数据库

线上 `BIOGENIUS_SKIP_DB_PUSH=1`，本次**没有**执行 `prisma db push`。

发布前把线上库（4.0 MB）拷回本机，用
`prisma migrate diff --from-url <线上库副本> --to-schema-datamodel prisma/schema.prisma --script`
核对：**没有任何 CREATE TABLE / ALTER TABLE ADD COLUMN**。差异只有两类，均未执行：

- 22 张 `A1*` / `Runtime*FinancialClose*` 表的 `DROP TABLE`（这些表由评审 SQL 建立、不在
  Prisma schema 里，正是 `BIOGENIUS_SKIP_DB_PUSH=1` 要保护的对象）；
- `AgentModelRegistrationReceipt` 的重建（Prisma 认为索引集合不同）。重建会丢 CHECK
  约束与触发器，因此不动。

结论：线上库的表/列已经满足 11-10 的 schema，本次发布不需要迁移。11-05 之后新增的
`ApiKey`、`ModelProfile`、`ScheduledTask`、`SubagentTask`、`OrganizationInvitation`、
`UserProfile`、`CustomConnector` 等表在线上都已存在（上次发布或后续补列时建立）。

## 验收（发布后实测）

| 检查 | 结果 |
|---|---|
| `https://bioagent.cloud/` | 200 |
| `/login` | 200 |
| `/pricing` | 200 |
| `POST /api/auth/login`（演示号） | 200，返回 user |
| `http://127.0.0.1:43128/health`（网关） | 200 |
| `/workbench/settings/profile`、`/workbench/skills` | 200（不再是 404） |
| `journalctl -u biogenius` | 2 分钟内 0 条 `Cannot find module` / `PrismaClientInitializationError`；启动日志 `✓ Ready in 255ms` |
| `systemctl is-active biogenius biogenius-gateway` | active / active |

## 回滚

1. 代码：`sudo -u biogenius git -C /opt/biogenius/app reset --hard 3e3aab77`，`npm ci`，
   `npx prisma generate`。
2. 构建：`sudo tar xzf /opt/biogenius/backups/next-before-20261110-090257.tgz -C /opt/biogenius/app`
   然后 `chown -R biogenius:biogenius /opt/biogenius/app/.next`。
3. 数据库：`sudo systemctl stop biogenius`，`gunzip -c backups/pre-deploy-20261110-090253.db.gz > app/prisma/dev.db`，
   再启动。
4. 每次回滚后按上表重新冒烟。

## 未声称

- 发布时 `main` 的 CI 不是全绿（`agent-guards` 仍红，见 PR #572 修复的
  `close_schema_not_ready` 族），本次上线依据的是本地构建 + 冒烟，不是远端 CI 绿色。
- 没有跑全量 `npm test`；没有做浏览器端回归；没有覆盖真实模型调用与支付链路。
- 没有清理线上旧的 `.env.bak-*` 与 `~/next.tgz` 暂存文件。
