# 下一阶段执行决定与现状（2026-10-30）

## 1. Linux CI

用户决定：`biomni-integration` 合同/集成测试迁到 GitHub-hosted；真实 cgroup 隔离在独立 Linux Worker 验收。

额度核对：

- 仓库 `lcviovoiv-bot/BioGenius` 为 **private**
- GitHub billing usage 显示：
  - 2026-10 `Actions Linux`：quantity **2,000 Minutes**
  - grossAmount `$12.00`
  - discountAmount `$12.00`
  - netAmount `$0.00`
  - repository `BioGenius`
- 未查到剩余免费分钟数；当前可见额度已用满 2,000 分钟。

结论：

- 不擅自启用付费超额。
- 迁移 patch 可以准备，但在额度/授权明确前不运行 GitHub-hosted job。
- 需要用户确认：购买/增加 minutes 或明确允许小额 overage；否则继续用独立 Linux 主机。

预计成本（若付费）：

- `linux-contracts` 15 min + `node-integration` 20 min ≈ 35 min/run
- 按 `$0.006/min`，约 **$0.21/run**
- 不含 setup/缓存超时

## 2. Broker

用户决定：使用我们控制的独立服务，先接预生产；不使用 Biomni 内部端点/凭据；密钥放 KMS，受控身份注入；`kid`/非敏感元数据版本化分发；HMAC 共享密钥也必须受控。

现状：

- #363–#366 已实现 receipt/消费/撤权/close/usage/v2 绑定
- 接口合同：`next/BROKER_INTERFACE_CONTRACT_20261030.md`
- 缺：真实 base URL、控制器 token、签发/kid/撤权/close/usage 端点、KMS/受控身份注入、能力表
- 未使用 mock/本地模拟冒充真实接入

## 3. Airway

用户决定：790 为当前验收基线；823 限时一个工作日追查；找不到则保留“历史参照、未复现”；不调参；790 仍需真实 A1 端到端验收。

现状：

- 790 证据包：`next/AIRWAY_790_EVIDENCE_AND_823_DECISION.md`
- 790 输入/环境/结果 hash/790-436-354 已固定
- 823 归档已有：
  - `PLAN.md`
  - 22,369 基因 `deseq2_results_annotated.csv`
  - `deseq2_significant.csv`（823 行，454/369）
  - normalized counts、图件
- 823 缺失：
  - 原始 64,102 上传件
  - R 4.4.2 的 DESeq2/apeglm 版本锁
  - 运行脚本/sessionInfo
  - dds RDS（非必需）
- 823 仍 **未复现**，不得用 790 冒充

## 4. 候选与合并

用户允许候选冻结前继续合并 A1/隔离代码：

- 每个 PR 必须有测试和独立审查
- 默认关闭生产开关
- 数据库变更兼容、可恢复
- 合并后重新固定候选 SHA
- 冻结后只接收发布阻塞修复

当前代码基线：`ae612e88`
当前计划/证据 PR #362 head：`f57261af`

## 5. 仍需用户提供/确认

1. GitHub-hosted minutes 授权或独立 Linux 主机。
2. Broker 预生产域名、控制器 token、KMS/受控身份注入方式。
3. 823 追查结果/是否接受永久 archived reference。
4. 最终候选 SHA 冻结时间。
