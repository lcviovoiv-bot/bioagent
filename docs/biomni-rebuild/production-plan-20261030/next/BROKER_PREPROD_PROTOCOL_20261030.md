# Broker 预生产接入协议（2026-10-30）

> 配置约定，不代表域名、证书、KMS 或凭据已就绪。没有真实端点/身份时，不能把本文当联调证据。

## 1. 域名与网络

拟用：

```text
https://broker-preprod.bioagent.cloud:443
```

前提：

- `bioagent.cloud` 由我们控制（当前 NS 为 `lupus.dnspod.net` / `ambulance.dnspod.net`）
- `broker-preprod` 的 DNS、TLS 证书、访问限制完成
- 公网只开 443；后端监听私有网络 `10.0.0.16:8443`，不直接暴露
- 8443 只接受网关/负载均衡，不接受任意公网来源

现有 `ledgered_broker_http.py` 只允许 loopback。为避免放宽该安全边界，预生产采用：

```text
公网 443 (TLS/mTLS) -> 网关 8443 -> 127.0.0.1:18791 broker
```

不在 broker 代码里直接监听私网地址；网关负责 TLS、来源限制、请求体上限和访问日志脱敏。

## 2. 身份与密钥

### KMS / 工作负载身份

- Broker 使用专用预生产服务身份
- 通过短期工作负载身份访问 KMS，不配置长期云访问密钥
- 优先 KMS 内完成签名/验证，密钥不出 KMS
- 现有代码使用本地 HMAC secret；真实接入前必须增加 KMS 适配：

建议：

```text
receipt = base64url(header).base64url(payload).base64url(signature)
header = {"alg":"ES256","kid":"...","typ":"JWT"}
```

- Broker 调 KMS `Sign`，私钥不出 KMS
- Worker 通过 `GET /v1/keys` 取公钥/JWK，本地验签
- v1 对称 HMAC 仅保留兼容；一旦启用 KMS，v2 使用非对称
- 若继续 HMAC，验证端共享密钥也必须由 Secret Manager 注入，且不进镜像/仓库

### 控制器 token

- 存预生产 Secret Manager
- 控制器身份运行时读取
- 文件注入时使用只读、仅服务账户可读的内存文件
- 独立预生产 token、最小权限、可轮换
- 不通过聊天、PR、命令行参数、日志传递

## 3. 五个接口

所有响应 `application/json`；错误使用稳定码，不回显 payload/token/key。

### POST /v1/receipts/issue

签发绑定 run/revision/组织/模型配置的回执。

请求：

```json
{
  "runId": "...",
  "revisionId": "...",
  "organizationId": "...",
  "policyHash": "...",
  "model": "...",
  "configVersion": 1,
  "provider": "...",
  "region": "...",
  "credentialScope": "...",
  "validUntil": "2026-10-31T00:00:00.000Z"
}
```

响应：

```json
{
  "receiptId": "...",
  "receipt": "<signed compact token>",
  "kid": "...",
  "alg": "ES256",
  "issuedAt": "...",
  "validUntil": "..."
}
```

要求：

- 仅管理/签发身份可调用
- `Idempotency-Key` 必填；同键不同请求体返回 `409 idempotency_conflict`
- 绑定字段必须与审批/策略快照一致
- 签发审计：谁、何时、为哪个 run/revision/org

### GET /v1/keys

返回：

```json
{
  "keys": [
    {"kid": "...", "alg": "ES256", "status": "active", "notBefore": "...", "notAfter": "..."},
    {"kid": "...", "alg": "ES256", "status": "retired", "notBefore": "...", "notAfter": "..."}
  ]
}
```

要求：

- 不返回 HMAC 密钥/私钥
- 支持缓存与版本号；轮换窗口明确
- 未过期 retired key 可验签，不可新签

### POST /v1/receipts/revocation

请求：

```json
{"receiptId":"...","runId":"...","revisionId":"...","policyHash":"..."}
```

响应：

```json
{"revoked": false}
```

要求：

- 只读查询；撤权管理使用独立管理权限/端点
- 超时/5xx/非法响应必须 fail-closed
- 3 秒超时；不允许把“查询失败”当“未撤销”

### POST /v1/runs/{runId}/close

请求：

```json
{"revisionId":"...","policyHash":"...","reason":"completed|failed|cancelled"}
```

要求：

- 幂等；重复 close 返回同一结果
- `Idempotency-Key` + 请求体 hash
- 有 `reserved` 调用未决时返回 `409 run_unresolved`，不得强行关账

### POST /v1/runs/{runId}/usage

请求：

```json
{
  "revisionId": "...",
  "provider": "...",
  "model": "...",
  "inputTokens": 0,
  "outputTokens": 0,
  "cachedTokens": 0,
  "providerRequestId": "...",
  "occurredAt": "..."
}
```

响应：

```json
{"accepted": true, "usageId": "...", "duplicate": false}
```

要求：

- 幂等键 + 内容绑定
- 重复提交返回 `duplicate=true`，不重复记账
- 平台 fen 与 provider microfen 分源记录；差异只记录，不自动改账
- 真实 provider usage 才能作为对账证据；本地估算不算

## 4. 幂等与重试

- 所有写接口：`Idempotency-Key` 必填
- 服务端保存 key -> 请求体 SHA-256 -> 响应摘要
- 同键同体：返回原结果
- 同键不同体：`409 idempotency_conflict`
- 5xx/超时：客户端可重试；服务端先查 key
- 进程重启后幂等记录必须持久化
- close/usage 不得因重试重复记账

## 5. 与现有客户端兼容性

| 现有实现 | 预生产接口 | 处理 |
|---|---|---|
| `BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL` POST `{receiptId,runId,revisionId,policyHash}` | `POST /v1/receipts/revocation` | 路径可配置；body 已一致 |
| `ledgered_broker_http` `/v1/approved-runs/{runId}/revisions/{revId}/close` | `POST /v1/runs/{runId}/close` | 网关/适配层映射；不要直接删除旧路径 |
| `ledgered_broker_http` `/v1/approved-runs/{runId}/revisions/{revId}/usage` | `POST /v1/runs/{runId}/usage` | 同上；保留旧路径为内部别名 |
| env receipt / 本地 HMAC | `/v1/receipts/issue` + `/v1/keys` | 新增客户端 adapter；v1 HMAC 兼容 |
| `a1-model-close.ts` 当前 close/usage 客户端 | 新路径 | 加 base URL 配置；默认关 |
| 无签发端点 | `/v1/receipts/issue` | 新增；未实现前不能真实签发 |

原则：

- 不删除现有路径，不强行改现有客户端
- 新路径由网关映射到 broker 内部路径
- 版本化：`/v1` 不变；破坏性变更升 `/v2`
- 所有新增字段可选，旧客户端忽略

## 6. 部署配置

模板：

- `deploy/broker/broker.service`
- `deploy/broker/nginx-broker-preprod.conf`
- `deploy/broker/broker-preprod.env.example`
- `deploy/broker/provider.json.example`
- `deploy/broker/context-limits.example.json`

环境变量（示例，不含真实值）：

```text
BROKER_PUBLIC_BASE_URL=https://broker-preprod.bioagent.cloud:443
BROKER_PRIVATE_LISTEN=10.0.0.16:8443
BROKER_UPSTREAM=127.0.0.1:18791
BROKER_KMS_KEY_ID=...
BROKER_WIF_AUDIENCE=...
BROKER_CONTROLLER_TOKEN_FILE=/run/secrets/broker-controller-token
```

## 7. 验收证据

真实联调必须覆盖：

- 注册 -> 签发 -> 消费 -> 执行 -> 撤权/终止 -> close -> usage 对账
- 过期、重放、跨组织、绑定不符、kid 轮换、服务超时、重复 close
- 重试/进程重启不重复消费、不重复记账
- 真实 provider usage 对照

没有真实端点/身份时，只能记录契约测试，不能记 T05/T07/T15/T26 通过。

## 8. 当前状态

- `bioagent.cloud` 根路径是 Next.js 应用（nginx 200），不是 broker
- `broker-preprod` 尚无 A 记录
- KMS/WIF、Secret Manager、TLS 证书均未就绪
- 因此真实联调 **未开始**
