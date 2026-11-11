# 回滚上一版

云主机不跑 `next build`。回滚换回上一份已经同步好的 `.next`，不改 SQLite。

## 发版时记下什么

`build-and-ship.sh` 和 `build-and-ship-win.sh` 先上传到独立的远端暂存目录。服务端在发布锁内重新计算文件摘要，核对 `BUILD_ID` 和候选 SHA，并以应用用户权限准备产物。生产预检、数据库备份和迁移成功后才停止 Next 服务并切换 `.next`。

服务启动、健康探针和 HTTP 冒烟通过后，`record-release.sh commit` 更新发布标识。HTTP 冒烟检查首页、登录页和未认证访问 `/api/auth/me` 得到 401。

- `/opt/biogenius/releases/current.json` 和 `previous.json` 记录产物的 SHA、摘要和 `BUILD_ID`
- `/opt/biogenius/releases/previous-next` 保留刚换下的 `.next`
- `/opt/biogenius/app/VERSION` 写入 40 位 git SHA。`release-provenance.mjs` 的 `--deployed ssh` 读的就是这个文件

切换后的失败会移回原来的产物、恢复原发布标识并重新启动 Next。恢复失败时日志会提供保留的事务目录。应用目录和发布目录须在同一文件系统。

## 一条命令

在云主机上：

```bash
sudo bash /opt/biogenius/app/deploy/tencent-cloud/rollback-release.sh
```

脚本先验证上一版产物，再切换、启动 Next 并检查健康。成功时交换两个已验证的版本。失败时恢复切换前的产物和标识，以非零状态退出。

数据库不在这次回滚里。发版前的库备份仍是 `deploy.sh` 写到 `/opt/biogenius/backups/pre-deploy-*.db.gz` 的那一份。

## 健康检查

`deploy.sh` 在原有页面检查通过之后再跑 `health-gate.sh`。`/health` 不是 200 就让这次发布失败。构建里还没有 `/health`（返回 404）时，才改探已经存在的 `/api/health`，并在日志里写明这是过渡。连不上、超时、或两个地址都不是 200，发布失败。

两种构建脚本都只传输 `.next`。发版前须在远端准备同一 SHA 的干净 Git 工作树、发布脚本和匹配的依赖及 Prisma 客户端。切换事务会验证这些前置条件。需要更新源码或依赖的版本先走独立维护窗口，按兼容版本准备回退。产物回滚的范围是 `.next` 和发布标识，独立部署的源码、系统服务和数据库有各自的回滚流程。
