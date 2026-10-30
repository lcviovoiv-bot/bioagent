# KMS 接入与 823 追查决定（2026-10-30）

## 1. Google Cloud KMS / Secret Manager / OIDC WIF

采用：

- KMS：`ASYMMETRIC_SIGN` / `EC_SIGN_P256_SHA256`
- 私钥留在 KMS；验证端只持公钥
- Secret Manager：控制器 token
- OIDC WIF

拟定资源（尚未创建）：

```text
pool:     biogenius-preprod
provider: broker-runtime
STS audience:
//iam.googleapis.com/projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime
OIDC aud:
https://iam.googleapis.com/projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime
secret:
projects/<PROJECT_ID>/secrets/biogenius-preprod-controller-token/versions/<VERSION>
```

仍缺：

- 真实 PROJECT_ID
- 真实 PROJECT_NUMBER
- 部署区域
- OIDC issuer
- 可信 subject 绑定
- Secret Manager 版本与轮换流程

WIF 不能只校验 audience；必须绑定可信 issuer 和精确工作负载 subject。相关官方说明：
https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers

## 2. KMS 非对称签名 adapter

方向已确认，独立 PR 实施：

- 协议版本、规范化 payload、签名编码
- `kid` 绑定 KMS CryptoKeyVersion，支持轮换
- 固定 ES256，未知 kid/验证失败直接拒绝
- 禁止自动降级 HMAC
- 现有 HMAC 保留显式兼容配置
- 测试 + 独立安全审查后才接真实 KMS

本决定不授权新增云费用；adapter 使用本地 P-256 测试密钥，不调用云 SDK。

## 3. 823 追查

截止：

```text
2026-11-02（周一）18:00 北京时间
投入上限：8 个工作小时
```

到期交付：

- 来源清单
- 检索记录
- 缺失项

若仍缺原始材料：

- 记 `历史参照、未复现`
- 以已验证 790 推进既定验收
- 未来获得材料可重新开启
- 不调参凑 823
- 不用 790 冒充 823

## 4. 当前状态

- main：`4fe2c9fb`
- candidate 未冻结
- GitHub-hosted CI 仍被 billing/spending limit 阻塞
- 腾讯云 Lighthouse 未授权 SSH
- 真实 broker 未接入
- Worker 隔离未在目标 Linux 验收
- 生产旧版本、A1 默认关闭
