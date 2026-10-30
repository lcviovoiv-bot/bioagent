# 2026-10-30 合并与生产切换请求复核

用户最新明确授权合 main、部署、启用 A1、切换 GO，取代此前“不得切换”的授权边界。授权已具备；验收结论仍由实际证据决定，不能用授权替代技术结果。

## 已执行

PR #400 已正常 squash 合并，无 admin 绕过：main c34cb44e0ea82cf8ed7b9ac3f6135dd44d61a0ff，GitHub mergedAt 2026-10-30T14:09:07Z。其 Git tree 70d24020159c46c7aa1e1145310d451434240c6d 与天河测试候选 a6eec6e363f0e3e422cf654ce573d5697d0c13c3 完全一致。96/96 合成/隔离测试与完整 tsc 通过，见 LLM_ALIGNMENT_PHASE2_20261030.md。代码合并不表示已部署，也不表示 main SHA 的 GitHub 必需检查已全绿。

## 生产只读实查

- SSH biogenius：x86_64，内存 1967 MiB，根盘使用 92%，可用 3,341,608 KiB。
- /opt/biogenius/app/VERSION = 3a130943f646329f5c415c9ff8d3b327dc5850ff。
- biogenius / biogenius-gateway / biogenius-broker 均 active；A1/biomni 名称的 Worker systemd 服务清单为空。未以此排除所有其他编排方式，但没有已就绪 Worker 的正面证据。
- 应用 env 内 BIOGENIUS_A1_ENABLED/BROKER_ENABLED/MODEL_CLOSE 均未设置，且无 A1 连接配置键。仅检测存在与白名单开关，未输出任何秘密值。
- broker env 中控制器 token、OIDC issuer/signing key/kid、WIF audience 等配置存在；存在不等于真实签发、撤权、用量结算及 Worker 生命周期可用。回环 18791/healthz 返回 broker_route_not_found，不能将该路径作为上游健康通过证据；不否认服务进程存在。
- 已部署生产 preflight 返回 0；SMS_SANDBOX=0、SMS_PROVIDER=tencent、PAYMENT_SANDBOX=0。该检查不是 A1 门禁或公开账户真实送达验收。
- 当前工作树无 .next/release-provenance.json；GitHub 最近 100 个 artifact 中没有 c34cb44e/a6eec6e3 对应产物。仅证明本次查询范围未找到，不能绝对排除其他存储中的产物。

## 判定和执行顺序

合并完成。部署未执行，A1 未启用，生产判断仍 NO-GO。没有修改生产 env、服务、凭据权限或全局配置。

1. 构建并验证新版本 x86_64 产物、来源与依赖；天河 ARM64 测试不能充当 x86 启动验收。产物传输/解压前核对现存磁盘空间和保留旧版本，不按目录名删除数据。
2. 完成实际 Web DB + blobs/artifacts 备份恢复及同版本回滚，取得可执行演练证据；旧本机 SQLite 快照不够。
3. 安装/接线真实 Worker 及 broker 门禁：受控配置、真实签发/kid/撤权/close/usage、在途撤权和账实一致；验证进程/网络/资源隔离、取消与清理，不能用容器探针或仅切 env 替代。
4. 将公开账户并发验证码、个人预算门禁、上传内存限制等当前 owner 的下一批变更整合并验收。对应会话已推进，不能因新授权改记为已完成。
5. 新候选真实最小业务闭环、适用 CI/发布检查和监控回滚满足后，按已获授权执行切换并基于证据更新 GO，无需重复索要同一授权。

SSM/KMS 产品采购不是关闭 A1 的受限首版必选项；但本次要求启用 A1，不能继续援引“首版不启用 A1”来豁免执行隔离及 broker 真实闭环。

## 发布溯源补充

继续实查发现运行目录 Git HEAD 实为 252dfada7fa54a3ce8274fd1cc6b724602ca6ec0，VERSION 文件仍为 3a130943；因此此前 VERSION 观测不能升级为“完整实际运行 SHA”。唯一已跟踪修改 services/biomni-worker/worker.ts 为 6 加/1 删，服务器文件 SHA256 d000013ed7a16a3dee431b87bb3889c808e14396eda325bcffe26911da7ec381，与新候选同文件 LF 字节哈希一致。回滚必须保存实际运行目录，不可直接 checkout VERSION 所列提交冒充恢复。

生产目录测量：blobs 2500 KiB、prisma 2564 KiB、.next 16664 KiB、node_modules 1155824 KiB、旧 releases 3683080 KiB、backups 185836 KiB。目录大小是空间输入，不是备份一致性验证。

本机 Docker 为 Linux x86_64，有既有 Node22.22.2 构建镜像；daemon 约 1.92 GiB RAM、2 GiB swap。正在准备独立容器受限构建（2CPU/1536MiB RAM/3GiB含swap，Node heap1152，限时15分钟），不改 daemon 全局配置或线上服务。不将容器命令已发出误记为构建成功；需要实际产物和日志。
