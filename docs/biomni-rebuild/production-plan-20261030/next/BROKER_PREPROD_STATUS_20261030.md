# Broker 预生产端点状态（2026-10-30）

## 已确认

- `bioagent.cloud` 控制权：用户确认
- 腾讯云账号 UIN：`100039749357`
- 域名到期：2027-10-10
- DNS：DNSPod `ambulance` / `lupus`
- `@` / `www` → `1.117.65.211`
- 新建 `broker-preprod.bioagent.cloud` A → `1.117.65.211`
  - TTL 600
  - 记录 ID `2439861907`

本机复核：

```text
broker-preprod.bioagent.cloud -> 1.117.65.211
TCP 443 -> open
TTL -> 476（缓存递减）
```

## 证书

腾讯云免费 DV 已签发：

- 证书 ID：`byRBmbNY`
- 域名：`broker-preprod.bioagent.cloud`
- 有效期：2026-10-30 ～ 2027-01-28（北京时间）

但当前 443 实际返回的是：

```text
subject=CN=bioagent.cloud
issuer=Let's Encrypt
NotBefore=Oct 16 03:55:54 2026 GMT
NotAfter=Jan 14 03:55:53 2027 GMT
```

不是 `broker-preprod.bioagent.cloud` 的腾讯云证书。

HTTPS 访问 `https://broker-preprod.bioagent.cloud/healthz`：

```text
基础连接已经关闭: 未能为 SSL/TLS 安全通道建立信任关系。
```

## 结论

- DNS 已生效
- 证书已签发，但**未安装到 broker-preprod 的 443/8443 网关**
- 443 目前落到现有 Web 应用证书
- 没有 `broker-preprod` 专属 TLS
- 后端 8443 网关/18791 broker 尚未部署
- GCP PROJECT_ID/NUMBER/region/OIDC issuer、KMS/WIF、Secret Manager token 仍未提供

## 需要的基础设施动作

1. 通过受控渠道交付证书私钥/证书链（不进聊天/仓库）
2. 在 broker-preprod 网关安装 `byRBmbNY`
3. 配置 443 → 8443 → 127.0.0.1:18791
4. 限制 8443 只接受网关/负载均衡
5. 提供 GCP 项目号/区域/OIDC issuer，绑定 WIF
6. 注入控制器 token（Secret Manager 或只读内存文件）

在证书安装、网关启动、真实 KMS/secret 注入前，broker-preprod **不可用**，不能算真实联调。

## KMS adapter

- PR #370 已合并：`feat(a1): add a bga1k1 KMS receipt signing adapter`
- main：`5826dbc1`
- 测试：KMS 9/9、registration+revocation 14/14、`tsc --noEmit` exit 0
- 仅协议/adapter；未接 worker 门禁，未调用 KMS，未产生云费用
- 接真实 KMS 前仍需：key discovery、IAM/WIF、轮换自动化、门禁集成、独立安全审查
