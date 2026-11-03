# Broker 预生产端点探测（2026-10-30）

## 进程

TAT 只读检查：

```text
systemctl is-active biogenius-broker -> active
User=biogenius-broker
Group=biogenius-broker
ExecStart=/usr/bin/python3 /opt/biogenius/app/services/biomni-worker/ledgered_broker_http.py \
  --provider-config /etc/biogenius-broker/provider.json \
  --ledger /var/lib/biogenius-broker/ledger.sqlite3 \
  --context-limits /etc/biogenius-broker/context-limits.json \
  --port 18791
```

## 网关

```text
GET https://broker-preprod.bioagent.cloud/healthz -> 200
```

TLS 证书 CN=`broker-preprod.bioagent.cloud`，TrustAsia，至 2027-01-28。

## 五个约定接口探测

| 接口 | 结果 |
|---|---|
| `GET /v1/keys` | **404** |
| `POST /v1/receipts/issue` | **404** |
| `POST /v1/receipts/revocation` | 未测（无真实撤权源） |
| `POST /v1/runs/{runId}/close` | **404** |
| `POST /v1/runs/{runId}/usage` | **404** |

说明：

- nginx `/v1/` 已转发到 18791
- 18791 进程在听
- 但进程只实现 `ledgered_broker_http.py` 既有路由：
  - `/v1/approved-runs/{runId}/revisions/{revisionId}/chat/completions`
  - `/v1/approved-runs/{runId}/revisions/{revisionId}/usage`
  - `/v1/approved-runs/{runId}/revisions/{revisionId}/close`
- 约定的五个外部路径尚未实现/映射

## 兼容性结论

不能直接把现有客户端指向 `https://broker-preprod.bioagent.cloud`：

- `revocation` 路径未实现
- `issue` / `keys` 未实现
- `close` / `usage` 路径与既有不同

必须先做以下之一：

1. 在 broker 增加五个新路由，内部复用既有 close/usage
2. 在网关/适配层把新路径映射到旧路径（close/usage 需要从 body 取 `revisionId`）
3. 修改客户端，但不得破坏旧回执语义

建议：

- close/usage 先加显式 alias，保留旧路径
- issue/keys/revocation 作为新接口实现，未实现前不改客户端
- 所有写接口加 `Idempotency-Key` + 请求体 hash
- 未接 KMS/Secret Manager 前，issue 只能返回 `broker_private_config_unavailable`，不能伪造签发

## 当前不能声称

- 真实 broker 联调尚未开始
- 五个接口未全部可用
- 没有真实签发/撤权/close/usage 证据
- 没有 KMS 签名
- 没有 provider usage 对账

## 下一步

1. 实现/映射五个接口
2. 注入 provider 配置与控制器 token
3. 接 KMS 公钥/签名
4. 用真实 run 做注册→签发→消费→执行→撤权/终止→close→usage
5. 记录 run URL、SHA、响应、幂等键和错误码

## 2026-10-30 更新

已实现并合并：

- PR #376，main `02087696`
- `POST /v1/runs/{runId}/close` alias
- body：`revisionId` 必填，`policyHash`/`reason` 可选
- controller token 必填
- 映射到既有 `close_run_controller`
- 测试：`tests/test_ledgered_broker_http.py` 14/14 pass

仍未实现：

- `POST /v1/runs/{runId}/usage`
- `GET /v1/keys`
- `POST /v1/receipts/issue`
- `POST /v1/receipts/revocation`

部署注意：

- 当前运行的 broker 仍是旧代码；拉取/重启 `biogenius-broker` 后 close alias 才生效。
- 其余四个接口未实现前，不能声称五接口联调完成。
