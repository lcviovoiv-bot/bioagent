# BioAgent 全服务器升级记录（2026-11-17）

目标版本：`f940dc6076981084f03c7b7b5751cfc236cd5e82`（升级当时 `origin/main` tip，PR #665 合并提交，2026-11-17 00:23Z）。

本轮只有 GCP 落后，腾讯云本来就在目标版本上。**升级完成不等于代码态对齐**：`main` 随后合并了 PR #666（计划层清除），生产仍停在 `f940dc607`，落差见 [`docs/a1-execution-status-20261117.md`](../a1-execution-status-20261117.md)。

## 一、三节点结论

| 节点 | 角色 | 升级前 | 升级后 | 动作 |
|---|---|---|---|---|
| 腾讯云 `1.117.65.211` | 前门 Next + `biogenius-agent-worker` + broker | `f940dc607`，`BUILD_ID=Q2Df9BDC…`，`.next` 建于 08:34 | 不变 | 只核对 |
| GCP `35.201.147.195`（`biomni-a1`） | `a1-chat` / `a1-kernel-proto` / `biomni-rpc-a1` / `a1-controller` / `a1-guardian` / `biogenius` / `biogenius-agent-worker` | `f1a41a6`（11-03），`.next` 建于 11-12，`BUILD_ID=VouScAph…`，272 处热补丁 | `f940dc607`，`BUILD_ID=Q2Df9BDC…` | 全量对齐 |
| 天河 `ln2` `25.8.100.22` | HPC 计算节点 | 无产品代码 | — | 不适用 |

GCP 登录用 `ubuntu@` + `~/.ssh/id_ed25519`（`root@` 与 `~/.ssh/google_compute_engine` 均已不被授权）。

## 二、GCP 全量对齐做了什么

关键捷径：GCP 本机 `/opt/biogenius/builds/f940dc607…/src` 是 CI 留下的干净 checkout —— `git HEAD` 一致、`git status` 干净、自带已构建 `.next`，且 `BUILD_ID` 与腾讯云生产完全相同。因此**不需要重新 `next build`**，源 + `node_modules` + `.next` 三件套同步即可，停服窗口约 3 分钟。

1. **备份** `/opt/biogenius/backups/upgrade-20261117/`：`app-src-f1a41a6.tar.gz`（236M）、旧 `.next`（683M）、`VERSION.old`、`env.old`、`dev.db.old`。
2. **停服**：`biogenius`、`biogenius-agent-worker`、`a1-chat`、`biomni-rpc-a1`。
3. **同步**（源 = `builds/f940dc607/src`）：
   - `node_modules/`、`.next/` 用 `rsync -a --delete` 精确对齐（避免新旧构建产物混合）；
   - 源码用 `rsync -a`（不带 `--delete`），排除 `.env*`、`.data`、`*.db`、`VERSION`、`.git`；
   - `.git` 取自 build 树（HEAD 即 `f940dc607`，工作区干净）。
4. `prisma generate` 成功（v5.22.0）。
5. **数据库对齐**（sqlite `prisma/dev.db`，2.3MB）—— 见下节，`prisma db push` 在这台库上不可用。
6. `VERSION` 改写为 `f940dc607…`，重启四个服务。

## 三、sqlite 结构推进：只能加、不能重建

`prisma db push` 与 `prisma migrate diff --script` 都走「重建表」路线，在这台库上必然失败：

- `DROP INDEX` 打到 PK/UNIQUE 隐式索引 → `index associated with UNIQUE or PRIMARY KEY constraint cannot be dropped`；
- 过滤掉 `DROP INDEX` 继续跑 → 触发器 `AgentPlanRevision_financial_no_insert` 引用的 `RuntimeFinancialCloseSeal` 先被 `DROP`，INSERT 全挂，最后 `User` 被删而 `RENAME` 未执行，库半废（当时是副本，未伤生产）。

正解是 [`scripts/align-sqlite-additive.py`](../../scripts/align-sqlite-additive.py)：用 `db push --force-reset` 造一个干净库取 DDL，再对目标库**只补缺的表 / 列 / 索引**，绝不 `DROP` / 重建。

实跑结果：

| 项 | 数量 | 说明 |
|---|---|---|
| 新增表 | 21 | `ApiKey` / `ModelProfile` / `ScheduledTask` / `SubagentTask` / `OrganizationInvitation` / `ProSubscription` / `SubscriptionUsage` / `ProCheckout` / `ShareLink` / `UserPreference` / `UserProfile` / `JobPriority` / `BiomniTask` 等 |
| 新增列 | 3 | `User.email`、`Project.description`、`Message.aiDisclosure` |
| 新增索引 | 51 | — |
| 完整性 | `integrity_check=ok` | — |
| 数据 | `User=1 / Job=38 / Message=62 / Project=1` | 无损；8 张新表可 `count`，均 0 行 |

## 四、验收（发布后实测）

| 项 | 结果 |
|---|---|
| 服务 | 7 个 unit 全 `active`（a1-chat / a1-kernel-proto / biomni-rpc-a1 / a1-controller / a1-guardian / biogenius / biogenius-agent-worker） |
| 页面 | `/` 200、`/login` 200、`/api/auth/me` 401（未登录，符合设计） |
| A1 通道 | python 200（退出码 42）、bash 200、cli 200、ruby 422（按设计拒绝） |
| a1 健康 | `127.0.0.1:18792/healthz` 200；nginx `:8443/healthz` 200 |
| 跨机 | 腾讯云 → GCP `:8443/healthz` 200；腾讯云本地 `/` 200 |
| 日志 | 近 6 分钟 err 级 0 条 |
| 文件一致性 | 两台 `offline_tools.py` md5 均 `d8c2acd6`、`package.json` 均 `ea8d65b5`、`prisma/schema.prisma` 均 `dff25d1a`、`BUILD_ID` 均 `Q2Df9BDC…` |
| 13:11 复核 | 腾讯云 `VERSION=f940dc607…`、`git HEAD=f940dc607`、2 服务 active；GCP `VERSION` 同、`git HEAD=f940dc60`、7 服务 active、`offline_tools.py` md5 `d8c2acd6` |

## 五、一个必须说清的行为变化（不是回退）

GCP 旧文件在**模块级**调用 `bind_upstream()`，所以沙箱里 `bound=52`。最新版故意不这么做 —— `9750a78f8`「never bind an upstream mirror that needs the network」的提交说明写明：

> The function is not called at import time: that is what keeps the zero-third-party contract intact.

理由链：

1. 有 5 个工具的上游实现要联网，沙箱无出口 → 绑上游后从「冻结值可答」退化成「等超时」；
2. `offline_tools` 必须保持**导入期零第三方依赖**（沙箱里没有 pandas，且有 AST 级测试守着）。

绑定改为**显式调用**，只服务 parity 回执与测试（`record_oracle_receipts.py`、`scripts/parity-network-tools.py`、`test_a1_languages.py`）。

升级后沙箱实测：`bound=0 / skipped={} / pcr_module=offline_tools / has_net_guard=True`。沙箱里的工具实现仍来自上游本体（`biomni.__file__=/upstream/biomni/__init__.py`，整个上游包只读挂载），`offline_tools` 只是镜像 / 回执侧 —— 所以「绑定数归零」不代表转发丢了，而是**转发不再是运行时的必经层**。腾讯云同版本行为完全一致。

**因此 `bound=52` 不能再当作「M5 生效」的判据。**

## 六、回滚

```bash
B=/opt/biogenius/backups/upgrade-20261117
sudo systemctl stop biogenius biogenius-agent-worker a1-chat biomni-rpc-a1
sudo tar xzf $B/app-src-f1a41a6.tar.gz -C /opt/biogenius/app
sudo rsync -a --delete $B/next-VouScAphQUcVyqFhI5gSg/ /opt/biogenius/app/.next/
sudo cp -a $B/dev.db.old /opt/biogenius/app/prisma/dev.db
sudo chown -R biogenius:biogenius /opt/biogenius/app
sudo systemctl start biomni-rpc-a1 a1-chat biogenius biogenius-agent-worker
```

备份不含 `.git`：回滚后 `git rev-parse HEAD` 仍是 `f940dc607` 而文件是 `f1a41a6`，溯源会短暂失真，需一并回滚 `.git` 或临时以 `VERSION` 为准。

## 七、遗留

- GCP 工作区仍有 271 个 `M` 项，`--numstat` 均为 `add==del`（纯 CRLF 行尾差异），与本轮无关。
- 库里 9 张遗留 A1 运行表（`A1EffectAdmission` 等，约 110 行）与触发器 `AgentPlanRevision_financial_no_insert` 都保留：新 schema 已不定义这些表，属历史包袱，未清理。清理会与计划层退场（S4）撞在同一处，留到 S4 一并处理。
- 天河节点无产品代码可升级；其 R 包仍为 0，属另一条离线工程线。
- 生产比 `main` 少 3 个提交（计划层清除），未部署。见 [`docs/a1-execution-status-20261117.md`](../a1-execution-status-20261117.md)。
