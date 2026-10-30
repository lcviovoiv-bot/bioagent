# GCP 预生产值确认（2026-10-30）

## 已确认

| 项 | 值 | 状态 |
|---|---|---|
| PROJECT_ID | `biogenius-preprod` | 已核 |
| PROJECT_NUMBER | `81413412308` | 已核 |
| WIF pool | `biogenius-preprod` | **已创建** |
| provider | `broker-runtime` | **已创建** |
| OIDC issuer | `https://broker-preprod.bioagent.cloud` | 已配置（端点未实现） |
| OIDC aud | `https://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime` | 已配置 |
| attribute mapping | `google.subject = assertion.sub` | 已配置 |
| STS audience | `//iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime` | 已配置 |
| 安全审查人 | 刘畅 | 已定，GitHub handle 待提供 |

## 仍缺

| 项 | 影响 |
|---|---|
| KMS region | 不能创建 key ring / CryptoKey |
| OIDC discovery / JWKS / token 端点 | issuer 目前只是约定 URL；不能签发可验证 OIDC token |
| GCP 调用身份 | 本机无 gcloud/服务账号，不能创建 key/secret/IAM binding |
| 服务账号/IAM | 未建服务账号/密钥；WIF principalSet 尚未绑定 KMS/Secret |
| 刘畅 GitHub handle | CODEOWNERS 仍只能指向维护者，不能要求其 review |
| Secret Manager 版本/轮换 | controller token 无法注入 |

## 不能做的事

- 不能把已创建的 WIF provider 当可用：issuer 没有发现文档/JWKS/token 端点
- 不能创建 KMS key；region 缺失
- 不能把推算 audience 当已存在的 KMS/Secret 绑定
- 不能把“刘畅”写成 GitHub reviewer，除非提供 handle
- 不能在没有 GCP 调用身份时声称 key/secret 已创建

## 下一步

1. 提供 KMS region（例如 `asia-east1` / `us-central1`，按实际）
2. 提供 OIDC issuer URL 与 subject 规则
3. 提供刘畅的 GitHub handle
4. 提供 GCP 调用方式（gcloud 登录 / 服务账号 / WIF）
5. 之后创建：
   - KMS key ring + `EC_SIGN_P256_SHA256` key
   - WIF pool/provider
   - Secret Manager secret/version
6. 安装 broker-preprod 证书并部署 8443/18791
7. 接真实 KMS + broker 联调
