# WIF → STS → KMS 实跑证据（2026-10-30）

## 1. OIDC issuer 已上机

broker host：

- 代码：`broker_oidc.py` + 最新 `ledgered_broker_http.py` 已复制到 `/opt/biogenius/app/services/biomni-worker/`
- 备份：`/opt/biogenius/backup-20261030/`
- nginx 增加：
  - `/.well-known/openid-configuration`
  - `/.well-known/jwks.json`
  - `/internal/`、`/oidc/` 404
- signing key：`/run/secrets/broker-oidc-signing-key.pem`（0400，service owner）
- mint token：`/run/secrets/broker-oidc-mint-token`（0400，service owner）
- broker.env 增加 OIDC 配置
- `biogenius-broker` active

公网核验：

```text
GET /.well-known/openid-configuration -> 200
issuer = https://broker-preprod.bioagent.cloud
jwks_uri = https://broker-preprod.bioagent.cloud/.well-known/jwks.json
alg = ES256
GET /.well-known/jwks.json -> 200
kid = broker-preprod-1, crv = P-256, kty = EC
GET /internal/oidc/token -> 404（不暴露）
```

## 2. 签发的 subject token

CLI 以 `biogenius-broker` 签发到：

```text
/run/biogenius-broker/wif-subject-token
```

只读检查 header/claims（未输出 token）：

```text
header: alg=ES256, typ=JWT, kid=broker-preprod-1
claims:
  iss = https://broker-preprod.bioagent.cloud
  aud = https://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime
  sub = broker-preprod-runtime
  iat/nbf/exp 有效，TTL 300s
```

## 3. IAM 精确绑定

已核验：

KMS key：

```text
principal://iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/subject/broker-preprod-runtime
role: roles/cloudkms.signerVerifier
```

Secret：

```text
same principal
role: roles/secretmanager.secretAccessor
```

无 `principalSet://...*` 通配。

## 4. STS → KMS 实跑

由于 broker host 到 Google 的直连超时，实际 STS/KMS 调用在管理员工作站执行，token 通过 SSH 管道读取，不落盘、不打印。

结果：

```text
STS_STATUS Bearer urn:ietf:params:oauth:token-type:access_token 296
KMS_STATUS projects/biogenius-preprod/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/1 70 crc_ok True
OpenSSL: Verified OK
```

输入：

```text
biogenius-preprod WIF test 2026-10-30
SHA-256: C3D8FC9B340A0BD167E9EBC3719CFC889E575071A63A34166DCEBAB051D8232E
```

签名：

```text
DER, 70 bytes
SHA-256: AC459FAD37636E139C17FB2B6F4E95E08AAAB7A3D25DA23C93F7E360A6EA0
```

## 5. 关键网络阻塞

在 broker host 上：

```text
curl https://sts.googleapis.com -> timeout
curl https://cloudkms.googleapis.com -> timeout
```

因此：

- WIF token/issuer/JWKS/IAM/KMS 链路本身已跑通
- 但 **broker 运行时还无法直接访问 Google STS/KMS**
- 当前不属于“broker 内 WIF 工作负载身份已通”
- 需要给 broker host 开放到 Google 的受控 egress，或把 broker 部署到可访问 Google 的环境

## 6. 仍未完成

- broker 运行时读取 Secret Manager version 1
- broker 内 WIF → STS → KMS（受 egress 阻塞）
- `createWifKmsSigner` 接 broker 实际路径
- usage/keys/issue/revocation 接口
- 真实 run 生命周期联调
- 轮换/撤权/close/usage 全链路

## 7. 当前状态

- WIF issuer：200
- token：可签发
- STS/KMS：工作站实跑成功
- broker host：Google egress 超时
- KMS：真实签名/验签成功
- Secret Manager：已建 version 1，精确 principal 已绑（未读取 payload）
- 生产：旧版本，A1 默认关闭
- **NO-GO**
