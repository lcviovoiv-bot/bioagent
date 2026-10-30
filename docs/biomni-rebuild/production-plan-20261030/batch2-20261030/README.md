# 第二批：集成、竞态修复与天河验收

本批不切换生产，A1 保持关闭。完整状态和版本绑定见 [progress.json](progress.json)。

基于 main `252dfada`，PR #379/#381/#382 已无冲突整合到草稿 [PR #383](https://github.com/lcviovoiv-bot/BioGenius/pull/383)，并加入 A1 修复 #384 和工作台补交 #385；候选 `0ae087a7` 已 push，尚未合入 main。6 份新增回归已接入显式 CI 必需清单；结构校验 38 covered、pending=0，不等于执行通过。

A1 原会话在双 Prisma 连接 SQLite 上 10/10、既有 receipt 测试 11/11，通过独立审查。修复的是 receipt 存储 helper 的两处竞态：主控组合审查未找到 src/scripts 生产 consumeReceipt 调用点，不能说真实 dispatch 已受保护；CAS 成功后到真实远端执行之间的撤权仍需端到端保障。

工作台本批已有实际 PR #385，runtime 6/6、SSE 24/24、检索 9/9 为该会话提交的局部结果；revision 2 直接写入测试库，尚非完整澄清链路；检索完整来源持久化未证实。

本机早期组合（9c310cd1，之后 d088e210 仅改 CI）Nextflow 39 项通过，后台一个父测试通过并调用 137 次 handler；组织 9 项因 python 命令不可用而在 setup 失败。没有把它们移算成新增 A1/工作台后的候选全绿。按用户最新指令，后续重型验证转往天河；manifest、调度脚本、日志和实际作业回执会单独保存。Windows依赖不能直接作为ARM64运行环境；使用锁文件完整性校验过的离线npm cache及官方Prisma ARM64引擎，在计算节点安装。

CI 根因修正：`not our ref` 对应本地镜像落后，不应笼统归因 GitHub 临时合并引用消失。已定向同步 main 与 PR383 head/merge；未修改凭据或全局配置。按此前授权，只取消卡住的 run41025174990 并重启 runner7，其后已在线并领取作业；runner8未动。托管Linux账单限制仍未解除，未购买或增加额度。

新增身份材料也已纳入：`../next/WIF_LIVE_EVIDENCE_20261030.md` 记录工作站 OIDC→STS→KMS 成功，`BROKER_EGRESS_DIAG_20261030.md` 记录 broker 主机访问 Google 超时。旧的 discovery/JWKS 404 仅保留为历史；当前阻塞是 broker 内网络、实际 signer 接线和完整生命周期，并非所有 WIF 组件均未建立。

整项验收计数暂不升级：0 已验收、31 部分完成、2 未完成、8 受阻；1686 工作项仍需逐条件证据审定。后续 #386 的普通HPC Nextflow拒绝策略和后台/文件新证据不自动混入此冻结候选，须各自测试和审查后再整合。

## 天河首轮结果

作业 7276775 在 cn6207 执行候选 0ae087a7，8/8 传输摘要验证通过。离线依赖安装、Prisma 生成、A1 receipts、Nextflow、归档、TypeScript 和模型账本组退出码为 0。后台组织与工作台组退出码为 1，完整日志见 hpc/results/summary.json 及各组日志。工作台 39 项中 33 通过，6 项 session_create_failed；后台组织含 SQLite disk I/O error 与缺失审计迁移预期 503 实际 200。已交由对应会话定位，不将其标为验收通过。天河 ARM64 集成测试不替代 GitHub 必需检查或真实生产隔离验收。生产不切换。
