# 回滚上一版

> **现状（2026-12-05 实测）：本文描述的是 `build-and-ship.sh` / `activate-release.sh` 那条链。**
> 一键发版路径（`release-gcp.sh` → `prod-apply.sh`）**不产出**本文要求的
> `releases/previous-release/{.next,node_modules,source-sha}`，它只留
> `releases/pre-<short>-<ts>/`（`.next` + `source-sha` + `node_modules` 软链）。
> 因此在一键路径上直接跑 `rollback-release.sh` 会在 `activate-release.sh:242`
> 因为「没有完整的上一版源码、依赖和产物」而 die，**即使**手工补齐，`:181` 的
> `git diff --quiet HEAD` 也会因为 app 目录是 tar 覆盖解压（`.git` 从不更新）而必然失败。
> 一键路径能做的回退只有 `.next` + 数据库，命令见 `README.md` 的「回滚」一节。

云主机不跑 `next build`。回滚切换已保留的 Git 源码、Node 依赖、`.next` 和发布标识。

## 发版时记下什么

先在服务器上准备同一个 Git 仓库的独立候选 worktree 和 Linux Node 依赖。以下命令中的 `SHA` 是已通过 CI 的完整发布提交：

```bash
sudo install -d -o biomni -g biomni /opt/biomni/release-candidates
sudo -u biomni git -C /opt/biomni/app fetch origin main
sudo -u biomni git -C /opt/biomni/app worktree add --detach "/opt/biomni/release-candidates/$SHA" "$SHA"
sudo -u biomni npm --prefix "/opt/biomni/release-candidates/$SHA" ci --include=dev
sudo -u biomni npm --prefix "/opt/biomni/release-candidates/$SHA" exec -- prisma generate
```

从与服务器候选字节一致的干净 checkout 运行构建脚本。Windows 使用新 checkout，签出前设置 `core.autocrlf=false`。服务端在发布锁内核验候选 Git SHA、源码字节摘要、Prisma 客户端和产物摘要，并运行候选生产预检。预检通过后停止应用和网关，切换 Git tracked 源码、`node_modules` 和 `.next`，再备份、迁移 SQLite 并启动已安装的 systemd 单元。

服务启动、健康探针和 HTTP 冒烟通过后，`record-release.sh commit` 更新发布标识。HTTP 冒烟检查首页、登录页和未认证访问 `/api/auth/me` 得到 401。

- `/opt/biomni/releases/current.json` 和 `previous.json` 记录产物的 SHA、摘要和 `BUILD_ID`
  （**实测已过期**：`current.json` 停在 `gitSha=b1af83cd` / `2026-11-22T06:49:11Z`，而 `app/VERSION`
  是 `08d138f5`（12-03），且没有任何脚本更新它 —— 版本判据只看 `/opt/biomni/app/VERSION`）
- `/opt/biomni/releases/previous-release` 保留刚换下的源码 SHA、`node_modules` 和 `.next`
  （一键路径从不写它；产机上那份是 11-22 的遗留）
- `/opt/biomni/app/VERSION` 写入 40 位 git SHA。`release-provenance.mjs` 的 `--deployed ssh` 读的就是这个文件

切换后的失败会恢复原来的源码、依赖、产物和发布标识，然后重新启动并检查应用和网关。恢复失败时日志会提供保留的事务目录。应用、候选依赖和发布目录须在同一文件系统。

## 一条命令

在云主机上：

```bash
sudo bash /opt/biomni/app/deploy/tencent-cloud/rollback-release.sh
```

脚本先验证上一版发布，再切换、启动服务并检查应用和网关健康。成功时交换两个完整版本。失败时恢复切换前的版本，以非零状态退出。仅保存 `.next` 的旧版回滚目录不能用于完整回滚。

保留发版本次的候选 worktree。若退回到没有新版回滚脚本的源码，仍可用该 worktree 中的控制脚本反向切换：

```bash
sudo bash "/opt/biomni/release-candidates/$SHA/deploy/tencent-cloud/rollback-release.sh"
```

SQLite、`blobs`、系统服务单元和网关 Python 环境保留各自路径。代码回滚不撤销 SQLite 迁移，前一版必须兼容迁移后的结构。发版前的库备份由 `deploy.sh` 写到 `/opt/biomni/backups/pre-deploy-*.db.gz`。

## 已退役旧网关的主机

完成首次切换并停用旧网关开机启动后，为两个构建发布脚本和回滚命令显式设置 `BIOMNI_RELEASE_RETIRE_LEGACY_GATEWAY=1`。发布锁内会根据生产环境的 `DATABASE_URL` 检查旧网关任务和账单，停止服务前后均须为零。候选只启动和探测 Web 服务，源码、Prisma、产物和 HTTP 验收继续执行。切换失败按操作前的活动状态恢复服务。

```bash
sudo BIOMNI_RELEASE_RETIRE_LEGACY_GATEWAY=1 bash /opt/biomni/app/deploy/tencent-cloud/rollback-release.sh
```

首次切换会在 `/opt/biomni/releases/service-mode` 写入 `web-only`，后续仅 Web 发布和回滚都要求这条当前记录。回滚还要求上一版有自己的 `web-only` 记录。

## 健康检查

`deploy.sh` 在原有页面检查通过之后再跑 `health-gate.sh`。`/health` 不是 200 就让这次发布失败。构建里还没有 `/health`（返回 404）时，才改探已经存在的 `/api/health`，并在日志里写明这是过渡。连不上、超时、或两个地址都不是 200，发布失败。

如果当前 checkout SHA、源码字节摘要与已运行产物的 provenance 不符，切换会在停服前中止。先只读记录当前 Git SHA、`VERSION`、产物清单与摘要，再单独保全现有源码、依赖和产物。经核对确认一个一致的恢复版本后再继续，避免先改动 live checkout 来掩盖旧态差异。
