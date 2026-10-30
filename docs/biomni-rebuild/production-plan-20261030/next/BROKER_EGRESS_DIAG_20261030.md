# Broker Host Google Egress 诊断（2026-10-30）

## 主机

- Tencent Cloud Lighthouse / CVM
- IP `1.117.65.211`
- 默认路由：`10.0.0.1 dev eth0`

## 本机防火墙

```text
iptables -S OUTPUT
-P OUTPUT ACCEPT
```

没有本机 OUTPUT DROP/REJECT。

## 直连 Google

```text
curl -4 https://sts.googleapis.com
Trying 172.217.116.4:443...
Trying 172.217.118.4:443...
Trying 172.217.114.4:443...
Connection timed out after 8000 milliseconds
```

`cloudkms.googleapis.com` 同样超时。

结论：

- 不是 iptables 拒绝
- 不是 DNS 失败（能解析到 Google IP）
- 是上游网络路径阻断/超时
- 单纯在主机上“放行 egress”无法解决

## 本机已有代理

Docker 映射：

- `127.0.0.1:1080`
- `127.0.0.1:8080`
- `127.0.0.1:8888`

实测：

- 1080 HTTP CONNECT：`Proxy CONNECT aborted`
- 8080：`CONNECT tunnel failed, response 400`
- 8888：timeout
- socks5h 1080：失败

这些不能作为 Google egress。

## 可行方案

1. 给该主机配置可访问 Google 的受控 HTTPS/SOCKS 代理
2. 使用腾讯云跨境专线/NAT，使 `sts.googleapis.com`、`cloudkms.googleapis.com`、`secretmanager.googleapis.com` 可达
3. 将 broker 部署到可直连 Google 的香港/海外主机
4. 临时调试：通过受控 SSH 反向隧道把本地代理接到主机（不作为生产）

## 当前状态

- OIDC issuer：200
- JWKS：200
- subject token：可签发
- KMS/STS：工作站实跑成功
- broker 内：仍因 egress 超时不可用
- 生产：旧版本，A1 默认关闭
- **NO-GO**
