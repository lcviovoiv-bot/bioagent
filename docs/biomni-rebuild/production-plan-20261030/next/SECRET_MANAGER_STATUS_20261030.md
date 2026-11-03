# Secret Manager 状态（2026-10-30）

## 已核验

Secret：

```text
projects/81413412308/secrets/biogenius-preprod-controller-token
createTime: 2026-10-30T08:23:41Z
```

版本：

```text
1  enabled  2026-10-30T08:24:33
```

IAM policy：

```json
{"etag": "ACAB"}
```

即：**没有任何 IAM binding**。

## 边界

- 未读取 secret payload；不输出 token
- `broker.env` 未改
- 未绑定 WIF
- 未绑定服务账号
- broker 当前仍使用机上既有 controller token 路径
- 这不是 WIF 运行时取 secret 的证据

## 需要绑定

如果走 WIF 直接资源访问，需要类似：

```text
principalSet://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/...
```

具体 `attribute.subject/...` 或 `providers/broker-runtime/*` 取决于：

- OIDC issuer 的 `sub` 实际值
- WIF attribute mapping `google.subject = assertion.sub`
- 是否允许该 provider 的所有 subject

角色：

```text
roles/secretmanager.secretAccessor
```

在绑定前必须明确：

- 允许哪个 subject（或是否接受 provider 通配）
- 是否只允许 version 1 还是整个 secret
- 轮换时如何更新 version 并保留旧版本访问策略

## 运行时缺口

broker 是 Python/systemd，不自动读 Secret Manager。需要：

1. WIF token 源
2. STS 交换 access token
3. 启动时读取 secret version
4. 以只读内存文件/环境注入给 broker
5. 不在日志中输出 token

当前这些都没有实现；broker 仍未接 Secret Manager。

## 当前不能声称

- WIF 已能访问 Secret Manager
- broker 已从 Secret Manager 取 token
- controller token 已轮换
- Secret Manager 与 KMS 已绑定同一工作负载身份
