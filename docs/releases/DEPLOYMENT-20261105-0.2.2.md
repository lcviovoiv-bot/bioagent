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

## 8. 遗留

- **worker 主机未部署**：`bdf8b1de`、`ebd9c98d` 只影响 `services/biomni-worker/**`，生产这台机器只跑 `biogenius` 与 `biogenius-gateway`，不承载 worker；要让 staging/worker 主机也用上，需要按那里的 unit 定义单独落位。
- **服务器源码树仍落后于产物**：`/opt/biogenius/app` 的 git HEAD 还是 `9978dfdb`（且 `package.json`、`prisma/schema.prisma` 有本地改动），`.next`/`VERSION` 已是 `9a17fa3c`。本次仍是产物-only 落位。
- **`origin/main` 落后 3 个本地提交**（`02278f6b`、`1ce3148f`、`9a17fa3c` 与合并 `62882bcd`），tag `v0.2.1`、`v0.2.2` 只在本地。
- 回滚点已累积 3 份（`pre-0.2.0`、`pre-0.2.1`、`pre-0.2.2`），`/` 剩余 3.1G；确认 0.2.2 稳定后可删最旧一份。
