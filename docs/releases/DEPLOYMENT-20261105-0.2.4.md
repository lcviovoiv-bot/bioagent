# 部署记录 · 2026-11-05 · 0.2.4（恢复被回退的 admin 修复 + A1 收据）

## 1. 为什么要发这一版

15:00 有一次从 `c66712d3` 直接构建的部署。`c66712d3` 的父提交是 `a337e54a`，**不在** `ffc5e51d`（0.2.3 的 admin cookie 修复）之上，于是那次部署把上线不到 5 小时的修复整块回退了。

实测证据（部署前，线上 `VERSION=c66712d3`）：

```
GET /admin/dashboard                                  -> 200   （无 cookie，只是登录屏）
GET /admin/dashboard  Cookie: stray=%E7%9B%B4%E6%8E%A5   -> 500   ← 0.2.3 修掉的故障复现
GET /admin            Cookie: zs_ops=abc; stray=%E7%9B%B4 -> 500
产物里 internal.invalid 出现 2 个 chunk（旧代码特征）
journalctl 近 2 小时 ByteString 报错 2 条
```

根因不是代码，是**两条线各自发版**：`origin/main`（A1 收据）与 `release/20261105-0.2.3-admin-cookie`（admin 修复）各走各的，谁后部署谁覆盖。

## 2. 本版内容

`main` 上把两条线合并（`f770ec7b`，无冲突），再打版本号 `77d03382`：

| 来源 | 内容 |
|---|---|
| `ffc5e51d` | `src/lib/auth.ts` 抽出 `resolveAdminToken(token)`；`app/admin/layout.tsx` 只读 `zs_ops` 值，不再拼 cookie 头，消除 ByteString TypeError |
| `c66712d3` | A1 收据绑定审批快照 + 幂等签发、`a1_registration_refused` 事件、运维 CLI（`npm run a1:receipt`）、runbook |
| 文档 | Start 流程报告、源码摘录、索引、0.2.3 部署记录 |

A1 那部分在线上是**关闭态**：`BIOGENIUS_A1_MODEL_REGISTRATION_*` 四个变量都没有设置，按文档说明「留在未设置即保持 A1 dispatch 关闭」，因此本版对线上行为的影响只有 admin 修复。

## 3. 版本与产物

| 项 | 值 |
|---|---|
| 版本 / tag | `0.2.4` / `v0.2.4`（`77d033823fe95e41b6c574a5f045a5f00e0adeea`） |
| BUILD_ID | `H4eqv1qAbhNrV5ZqldWeq` |
| 产物 | 188.1 MB / 3225 文件 / 0 软链；tar.gz 46.6 MB，sha256 `59f22507995e42c401d60669775e287a483de7c41855409903c95e567fe2243d` |
| 回滚点 | `/opt/biogenius/releases/pre-0.2.4-20261105-152028`（125M，`c66712d3` 的产物） |
| worker 发布 | `/opt/biogenius/worker-releases/77d03382…`（947 文件 / 7.9 MB，manifest 记录同一个 sha） |
| 数据库 / 环境变量 / 依赖 | 无变更（`package.json` 只新增了两个 npm script，依赖未动） |

## 4. 门禁

| 门禁 | 结果 |
|---|---|
| `tsc -p tsconfig.json --noEmit` | exit 0（先删掉工作区里 10-26 留下的过期 `.next`，否则 `.next/types/validator.ts` 会引用已删除的 `src/app/ops/*`，报 25 条假错） |
| `production-gates` + `geo-public` | 全通过 |
| 管理台相关（`admin-contract`、`ops-admin-authz`、`bioagent-admin-navigation`） | 22 例 22 通过 |

## 5. 落位

1. `release-provenance.mjs build` → `source=77d03382… build=H4eqv1qAbhNrV5ZqldWeq`。
2. `stage` → 0 软链 / 3225 文件 / 188.1 MB；`tar czf` 46.6 MB。
3. 上传后远端 `sha256sum` 与本地一致。
4. 回滚点 `pre-0.2.4-20261105-152028` 先建好；落位前确认没有别的 rsync 在跑。
5. `rsync -a --delete --exclude '/cache/'` → `BUILD_ID=H4eqv1q…`、3225 文件、0 软链；`VERSION=77d03382…`。
6. `systemctl restart biogenius` → active。
7. `scripts/install-worker-release.sh --sha 77d03382…` → 一次性库冒烟 `SMOKE_OK` → 切 `/opt/biogenius/worker` → 重启 broker 与 agent-worker；两者 cwd 落在新发布目录，`[agent-worker] started pollMs=2000`。

## 6. 冒烟（阻断式）

| 检查 | 结果 |
|---|---|
| `/`、`/login`、`/api/bioskills` | 200 / 200 / 200 |
| `POST /api/auth/login`（demo） | 200 |
| `/admin/dashboard`（无 cookie） | 200 |
| **`/admin/dashboard` + `stray=%E7%9B%B4%E6%8E%A5`** | **200**（部署前 500） |
| **`/admin` + `zs_ops=abc; stray=%E7%9B%B4`** | **200**（部署前 500） |
| 产物 `internal.invalid` chunk 数 | 0（旧代码已消失） |
| 产物 A1 收据标记 `a1_model_registration_binding_incomplete` | 2 个 chunk（新代码在） |
| `Cannot find module` / `ByteString` / 错误级日志（10 分钟） | 0 / 0 / 0 |
| nginx 近 3000 行 5xx | 0 |
| worker / broker 错误级日志 | 0 / 0 |

结论：`SMOKE_PASS`。

## 7. 回滚

```bash
sudo rsync -a --delete --exclude '/cache/' \
  /opt/biogenius/releases/pre-0.2.4-20261105-152028/ /opt/biogenius/app/.next/
sudo chown -R biogenius:biogenius /opt/biogenius/app/.next
echo c66712d3bf2deb5c9993eafe4566259fab4a6b35 | sudo tee /opt/biogenius/app/VERSION
sudo systemctl restart biogenius
# worker 一起回
sudo ln -sfn /opt/biogenius/worker-releases/c66712d3bf2deb5c9993eafe4566259fab4a6b35 /opt/biogenius/worker
sudo systemctl restart biogenius-broker biogenius-agent-worker
```

注意：回滚到 `c66712d3` 会把 admin 的 500 一起带回来。

## 8. 遗留 / 流程教训

- **发版必须从 `main` 构建，且 `main` 必须先合并所有已上线分支。** 这次的事故不是代码问题：一个会话在 `release/20261105-0.2.3-admin-cookie` 上修了 admin，另一个会话从 `origin/main`（不含该修复）构建并部署，覆盖了前者。建议发版前固定执行：
  ```bash
  git fetch origin && git log --oneline HEAD..origin/main   # 必须为空
  git branch --contains <已上线分支>                        # 必须全部包含
  ```
  这道断言已经写进 `release-provenance.mjs`（`build --deployed ssh` / `verify-lineage`），见 §10。
- 工作区里的 `.next` 过期会让 `tsc` 报出与代码无关的错误（本次 25 条）。构建前先清 `.next`。
- worker 发布目录现存三份（`946c32b9`、`c66712d3`、`77d03382`），每份约 8 MB；确认稳定后可删最旧。
## 9. 事后：把两条线推到同一条远线上

0.2.4 上线后，`main` 先合并了当时的 `origin/main`（含 1 个 A1 CLI 修复 `ca542fc5` 与 6 个截图/归档文档），再推送到远端：`ca542fc5..fac1ba85  main -> main`。

这一步是本次事故的**结构性补丁**：只要 `origin/main` 里没有 admin 修复，任何「从远端主线构建」的会话都会再次把它覆盖。现在远端主线已包含 `ffc5e51d`，这个坑堵上了。

线上还剩的差异只有 `scripts/a1-registration-receipt.ts`（运维 CLI）+ 文档；它不由任何 unit 执行，因此没有为它单独发版。

## 10. 把断言写进脚本

`deploy/tencent-cloud/release-provenance.mjs` 新增：

| 能力 | 用法 |
|---|---|
| 构建前断言 | `build --deployed <40位sha>`，或 `BIOGENIUS_RELEASE_DEPLOYED_SHA=<sha>`；值写 `ssh` 则读 `/opt/biogenius/app/VERSION`（可配 `BIOGENIUS_RELEASE_HOST`、`BIOGENIUS_RELEASE_SSH_IDENTITY`） |
| 只查不构建 | `verify-lineage --deployed ssh` |
| 失败码 | `release_lineage_diverged`（并列出「线上有、本次会丢」的提交）、`release_deployed_sha_unknown`、`release_deployed_sha_invalid`、`release_deployed_sha_unreadable`、`release_deployed_sha_required` |

不传 `--deployed` 时只打印 warning（保持向后兼容），所以**发版流程必须显式传**；已写进 `skills/biogenius-release-to-prod/SKILL.md` §2.4。

实测：

```
$ node ... verify-lineage --deployed ssh
[release] lineage=ancestor deployed=77d033823fe95e41b6c574a5f045a5f00e0adeea head=1cbe5bcc…

$ BIOGENIUS_RELEASE_DEPLOYED_SHA=5837d246… node ... verify-lineage      # 0.2.0 那条分支
[release] release_lineage_diverged:deployed 5837d246… is not an ancestor of HEAD;
 this build would drop commits that are live now:
  5837d246 feat(data-service): unify four data roots on data:// (0.2.0)
```

`tests/release-provenance.test.ts` 新增 4 例（祖先通过、分裂拒绝并列出被丢提交、非法/未知 sha、`verify-lineage` 只查不构建），全套 16 例：15 通过、1 跳过（Windows 不支持文件软链）、0 失败。

顺带把 `skills/biogenius-release-to-prod/`（SKILL.md + reference.md）收进仓库：此前只作为未跟踪文件存在于 `_wt-prod`，和那个未入库的 worker 入口脚本一样，一次 `git clean` 就会丢。
