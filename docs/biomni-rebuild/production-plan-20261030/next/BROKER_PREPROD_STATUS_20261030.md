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

当前 443 已安装 `broker-preprod` 证书：

```text
subject=CN=broker-preprod.bioagent.cloud
issuer=C=CN, O=TrustAsia Technologies, Inc., CN=TrustAsia DV TLS RSA CA 2024
NotBefore=Oct 30 05:00:00 2026 GMT
NotAfter=Jan 28 04:59:59 2027 GMT
```

`https://broker-preprod.bioagent.cloud/healthz`：

```text
200 ok
```

8443 仅本机回环；外网连接 8443 失败，符合“仅网关”。

## 结论

- DNS 已生效
- `broker-preprod` TLS 已安装，证书 CN 正确
- healthz 200
- 8443 仅回环，外网不可达
- 上游 `127.0.0.1:18791` broker 进程尚未启动
- GCP KMS/WIF、Secret Manager token、provider 配置仍未就绪

## 需要的基础设施动作

1. 启动 `ledgered_broker_http.py` 在 `127.0.0.1:18791`
2. 注入 provider.json（KMS/受控身份）
3. 注入控制器 token（Secret Manager 或只读内存文件）
4. 验证五个接口
5. 接真实 KMS 签名

在 broker 进程、provider 配置、KMS/secret 注入前，healthz 只能说明网关存活，不能算真实联调。

## KMS adapter

- PR #370/#372 已合并；main `bcd0e415`
- 合入后本地复核：`tsc --noEmit` exit 0；KMS+registration+revocation 30/30 pass
- 仅协议/adapter；未接 worker 门禁，未调用 KMS，未产生云费用
- 接真实 KMS 前仍需：key discovery、IAM/WIF、轮换自动化、门禁集成、具名独立安全审查记录
