# 微信支付灰度验签测试夹具

这里的证书只用于测试，不是真实商户材料，也不对应任何真实商户号。

## 为什么需要

微信支付从「平台证书模式」切到「微信支付公钥模式」时，回调签名是按比例灰度的
（0.1% → 1% → 5% → 10% → 20% → 50% → 100%，7 天）。灰度期间同一个商户号的回调
**可能由平台证书签名、也可能由微信支付公钥签名**，所以回调验签要同时接受两把密钥，
并按回调头 `wechatpay-serial` 挑对应的那把。

平台证书这条路径有两处只有真证书才能覆盖：

1. **证书序列号从证书里读**（`wechatCertSerial()`），商户不用再手工维护一个环境变量；
2. **证书 PEM 送进 `createVerify().verify()` 不能报解码错误** —— 证书与公钥的 PEM 标签
   不同，早先的实现会把 `CERTIFICATE` 标签改写成 `PUBLIC KEY` 而解析失败。

本地无法用 `node:crypto` 生成 X.509 证书，所以固定一张自签证书。

## 为什么不提交私钥

`.gitignore` 有 `*.pem`，且注释写明「私钥永不进仓库」。因此这里只放**证书**（公开数据），
私钥不提交；测试只断言「密钥集合里认出了这张证书、序列号读得对、证书 PEM 不会解码失败」，
不构造证书签名的完整回调。公钥模式的完整回调验签路径由 `tests/payments.test.ts` 里的用例覆盖。

| 文件 | 说明 |
| --- | --- |
| `platform-cert.crt` | 自签证书，CN=`biogenius-wechat-gray-fixture`，2026-01-01 至 2046-01-01（PEM 内容，扩展名故意不用 `.pem`） |

证书序列号在测试里由 `X509Certificate` 读取，不硬编码。

## 重新生成（自签证书 + 临时私钥，私钥用完即删）

```bash
python -m pip install cryptography
python - <<'PY'
import datetime
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "biogenius-wechat-gray-fixture")])
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
        .public_key(key.public_key()).serial_number(x509.random_serial_number())
        .not_valid_before(datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc))
        .not_valid_after(datetime.datetime(2046, 1, 1, tzinfo=datetime.timezone.utc))
        .sign(key, hashes.SHA256()))
open("platform-cert.crt", "wb").write(cert.public_bytes(serialization.Encoding.PEM))
print("serial:", format(cert.serial_number, "X"))
PY
```
