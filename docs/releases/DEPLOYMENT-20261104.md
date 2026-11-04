# 部署记录 · 2026-11-04 · 0.2.0（data-service）

本记录描述一次**真实执行**的生产部署，证据均来自实际命令输出。

## 1. 目标与版本

| 项 | 值 |
|---|---|
| 目标主机 | `ubuntu@1.117.65.211`（VM-0-16-ubuntu） |
| 应用目录 | `/opt/biogenius/app` |
| 域名 | https://bioagent.cloud |
| 版本 | `0.2.0` |
| 提交 | `5837d24670d6b3c3b246fbc57c01c16b79df1f2d` |
| tag | `v0.2.0`（分支 `release/2026-11-04-data-service`） |
| BUILD_ID | `ny0cFNqMpki-XdBAFuAfO` |
| 生产 VERSION | `5837d246` |
| 产物 | 171.8 MB / 3204 文件 / 0 软链；tar.gz 42.5 MB，sha256 `2ec089fd30c00ddcdd73e76bad3b391573b35bcac964a310209bc120bfc5d27d` |

## 2. 本版内容

只含 data-service 接线（见 `docs/releases/RELEASE-20261104.md`）。**钱包单点化未部署**——生产没有控制面，硬切会让每个作业的批准冻结返回 502。

## 3. 为什么用隔离工作树构建

部署时主工作区 `E:\ResDomain\BioGeniusIntegration` 有 **85 处未提交改动**，其中只有 24 处属于本次发布；其余 60 处是**另一个会话正在进行的 ops→admin 迁移**（`src/app/ops/*` 删除、`src/app/admin/*` 新增、chat/dialogue 改动）。直接构建会把别人的半成品一起发上线，因此：

1. 用便携版 git 2.56.0 在 `4ca89eea` 建立独立工作树 `E:\ResDomain\_release_20261104`；
2. 只拷入 data-service 相关的 9 个文件；
3. 在该树提交 `5837d246` 并打 `v0.2.0`，交由 `deploy/tencent-cloud/release-provenance.mjs` 按「干净源码 + 构建清单」配对校验后构建。

## 4. 部署步骤与实测结果

1. `release-provenance.mjs build` → `source=5837d246 build=ny0cFNqMpki-XdBAFuAfO`，exit 0。
2. `stage` → 171.8 MB / 3204 文件 / 0 软链（Prisma 别名已实体化）。
3. `tar czf` → 42.5 MB；`scp` 上传 → 8 秒。
4. 远端 `sha256sum` 与本地一致（`2ec089fd…`）。
5. 回滚点：`/opt/biogenius/releases/pre-0.2.0-20261104-094410`（184 MB，部署前的 `.next` 全量副本）。
6. `rsync -a --delete --exclude '/cache/'` 落位到 `/opt/biogenius/app/.next`，`chown biogenius`，`VERSION=5837d246`。
7. `systemctl restart biogenius` + `biogenius-gateway` → 两者均 `active`。

## 5. 冒烟证据（阻断式）

| 检查 | 结果 |
|---|---|
| `VERSION` / `BUILD_ID` | `5837d246` / `ny0cFNqMpki-XdBAFuAfO` |
| 新代码进入产物 | 含 `data_root_readonly` 的 server chunk 18 个；含 `data_path_escape` 的 35 个 |
| `GET /` | 200 |
| `GET /login` | 200 |
| `GET /api/bioskills` | 200 |
| `POST /api/auth/login` | 200 |
| `GET http://127.0.0.1:3000/`（绕过 nginx） | 200 |
| `Cannot find module` 计数（4 分钟内） | 0 |
| 4 分钟内错误级日志 | 无 |
| nginx 近 3000 行 5xx | 0 |

结论：`SMOKE_PASS`。

## 6. 回滚

```bash
# 在目标机上
sudo rsync -a --delete --exclude '/cache/' \
  /opt/biogenius/releases/pre-0.2.0-20261104-094410/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
sudo systemctl restart biogenius
```

回滚点保留在 `/opt/biogenius/releases/`，确认新版本稳定后再删除。本版无数据库迁移、无环境变量变更，回滚只需切产物。

## 7. 遗留

- 钱包单点化代码留在主工作区，另存一份补丁于 `E:\ResDomain\_wallet-hold\`（`wallet-single-point.patch` + `wallet-authority.ts` + 测试）；待生产具备 biogeniusd（PostgreSQL + 钱包迁移 + 余额对账）后再发。
- 主工作区的 `.next` 因一次被中断的重建已不完整（`BUILD_ID`、`release-provenance.json` 缺失），需要时重新构建即可；生产不受影响，用的是本次产物。
- 主工作区仍被另一会话占用，未提交改动共 60 处，未纳入本次发布。
