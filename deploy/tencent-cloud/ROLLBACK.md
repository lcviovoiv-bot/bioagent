# 回滚上一版

云主机不跑 `next build`。回滚换回上一份已经同步好的 `.next`，不改 SQLite。

## 发版时记下什么

`build-and-ship.sh` 和 `build-and-ship-win.sh` 在覆盖远端 `.next` 之前会执行 `record-release.sh snapshot`：

- 正在跑的 `.next` 改名为 `/opt/biogenius/releases/previous-next`（去掉 `cache`，同一块磁盘上是改名，不复制一整份）
- `/opt/biogenius/releases/previous.json` 记下那一版的 git SHA、产物摘要、`BUILD_ID`

覆盖完成、`deploy.sh` 重启前会执行 `record-release.sh commit`：

- `/opt/biogenius/releases/current.json` 记下新版本的 git SHA 和产物摘要
- `/opt/biogenius/app/VERSION` 写入 40 位 git SHA。`release-provenance.mjs` 的 `--deployed ssh` 读的就是这个文件

只保留一版上一份产物。再发一次会丢掉更早的那份。

## 一条命令

在云主机上：

```bash
sudo bash /opt/biogenius/app/deploy/tencent-cloud/rollback-release.sh
```

脚本停掉 `biogenius`，把 `previous-next` 放回 `app/.next`，有 `biogenius-gateway` 单元才重启它，然后请求 `http://127.0.0.1:3000/health`。健康检查失败就把刚换下的版本移回去，并以非零状态退出。

数据库不在这次回滚里。发版前的库备份仍是 `deploy.sh` 写到 `/opt/biogenius/backups/pre-deploy-*.db.gz` 的那一份。

## 健康检查

`deploy.sh` 在原有页面检查通过之后再跑 `health-gate.sh`。`/health` 不是 200 就让这次发布失败。构建里还没有 `/health`（返回 404）时，才改探已经存在的 `/api/health`，并在日志里写明这是过渡。连不上、超时、或两个地址都不是 200，发布失败。

## 和另一份 deploy.sh 改动的顺序

去掉网关步骤的改动会改 `deploy.sh` 里安装和重启 `biogenius-gateway` 的那一段。本改动只在重启前加了 `record-release.sh commit`，并在成功分支里加了 `health-gate.sh`。合并时保留这两处调用。网关单元不存在时，回滚脚本不会重启它。

建议先合并提供 `GET /health` 的改动，再在生产上依赖这个门禁。在那之前，404 会落到 `/api/health`，进程没起来仍然会失败。
