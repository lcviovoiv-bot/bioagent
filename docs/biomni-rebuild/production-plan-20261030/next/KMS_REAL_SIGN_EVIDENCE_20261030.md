# 真实 KMS 签名证据（2026-10-30）

## 环境

- gcloud SDK：`591.0.0`
- 账号：`promise33lc@gmail.com`
- 默认项目：`biogenius-preprod`（`81413412308`）
- 区域：`global`

## KMS key

```text
keyring:  projects/biogenius-preprod/locations/global/keyRings/a1
key:      projects/biogenius-preprod/locations/global/keyRings/a1/cryptoKeys/receipt
version:  projects/biogenius-preprod/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/1
purpose:  ASYMMETRIC_SIGN
algorithm: EC_SIGN_P256_SHA256
state:    ENABLED
```

公钥：

```text
BEGIN PUBLIC KEY
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEeimlLdC7aV257NXIbeeVJDKfwyzz
ma5hOhvHQzvJkAWNi17HKrgheB4CPOVUwuE76zF92S7D6SovdxIaCZxS7g==
END PUBLIC KEY
```

公钥 SHA-256：

```text
EA21566EDD503D415D5DCE93CFFE8654AF6B1A15EB48BB5B4D787FC2BBB7A19F
```

## 测试签名

输入：

```text
biogenius-preprod KMS receipt test 2026-10-30
```

输入 SHA-256：

```text
9091FDE1EF2D4114410EE0A055A71BD9CC530D55662596D308C181F6A773E243
```

签名文件：DER，71 bytes；SHA-256：

```text
318F64BDBEE484F0EC16B3EADDB316EE20D30C1771D2FD2702223DF2C06B1536
```

OpenSSL 验证：

```text
Verified OK
```

## 证据文件

- `receipt-kms-public.pem`
- `kms-test-payload.txt`
- `kms-test-signature.bin`

## 边界

- 这是用 **用户 ADC** 直接调用 KMS 的一次签名；不是 WIF/STS 工作负载身份
- 没有 OIDC issuer/discovery/JWKS/token；WIF 仍不可用
- 没有创建/修改 KMS、Secret、IAM 资源
- 没有生产调用
- 仅证明该 key/version 可签名且公钥可验签

## 结论

真实 KMS `EC_SIGN_P256_SHA256` 签名与公钥验签已跑通。

但 WIF → STS → KMS 仍未跑通，因为 broker-preprod 还没有 OIDC discovery/JWKS/token 端点。

下一步：

1. 提供外部受信 OIDC issuer 或实现 discovery/JWKS/token
2. 将 WIF principalSet 绑到 KMS/Secret IAM
3. 用短时 subject token 跑 STS → KMS
4. 与 `createWifKmsSigner` 联调
