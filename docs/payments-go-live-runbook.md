# 支付开通与上线 Runbook（微信支付 / 支付宝）

面向：运营（办资质、拿密钥）+ 运维（写 env、重启、验证）。
目标：让 `https://biogenius.online` 上的钱包充值真正收到钱，并且**收款成功后必定入账**。

---

## 0. 现状（2026-10-10）

| 项目 | 状态 |
| --- | --- |
| 代码侧通道 | 微信支付（APIv3：Native/H5/JSAPI）、支付宝（RSA2：page/wap）、企业微信（复用微信商户号）已实现；云闪付已登记通道但**下单未对接**（返回 501） |
| 真实收款闸门 | `LIVE_PAYMENTS=1` **且** 该通道密钥齐全（`liveChannelConfigured`）缺一不可；否则退沙箱 |
| 生产环境 | `.env` 为 `LIVE_PAYMENTS=0` + `PAYMENT_SANDBOX=0`，13 个商户密钥**全部缺失** → 页面能下单，但拿到的是沙箱意图，不可能真付款 |
| 代码缺陷 | 已于 2026-10-10 修复并合并（微信回调 serial 误比对 / APIv3 应答格式 / 缺平台证书拒单），main 提交 `b8295d13` |
| ICP 备案 | 进行中。微信、支付宝的网站支付类产品**都要备案号**，是当前关键路径 |
| 微信验签方式 | 商户号已开始「平台证书 → 微信支付公钥」切换：回调使用公钥比例 0.01%（由微信自动灰度，预计 2026-10-17 完成），应答使用公钥比例 0%。**灰度期间回调由两种密钥混合签名**，所以两把密钥都要配（§2.4） |

资金纪律（代码已强制，改动前请先读 `src/lib/payments/` 顶部注释）：

1. 下单接口只负责「下单」，绝不入账；入账只发生在回调验签通过之后（`src/lib/payments/notify.ts`）。
2. 下单失败一律抛错，**绝不降级成沙箱** —— 宁可让用户看到失败，也不能给一个"看起来能付"的假二维码。
3. 沙箱在生产是「默认关闭、显式才开」：`src/lib/payments/orders.ts` 只在 `PAYMENT_SANDBOX=1` 时才允许沙箱入账，所以**生产绝不能设 1** —— `deploy/tencent-cloud/preflight-env.sh` 会在部署时直接拦截它。

---

## 1. 资质准备（一次办齐，各通道共用）

**主体类**

- [ ] 营业执照（经营范围含信息技术服务/技术开发，与收款业务一致）
- [ ] 法人身份证正反面
- [ ] 对公银行账户（开户许可证或银行出具的账户信息）
- [ ] 企业公章 / 电子签章、经办人授权书（非法人办理时）

**渠道前置：微信侧 appid（想做 PC 网站收款就必须先有）**

- [ ] **已认证服务号**（订阅号不行）**或已认证小程序**，且主体与商户号申请主体一致
- [ ] 微信认证审核约 1–3 个工作日，服务号认证有年费（300 元/年，以官方页面为准）——有提前期，尽早启动
- [ ] 该 appid 需要在商户平台【产品中心 → AppID 账号管理】**绑定**后才能用于 Native（PC 扫码）/JSAPI 下单
- [ ] H5 支付（手机浏览器）是单独的产品，需在商户平台额外申请，且要求 ICP 备案域名

**网站类（微信/支付宝审核的重点）**

- [ ] 域名 `biogenius.online` 已完成 **ICP 备案**（进行中）
- [ ] 备案主体与商户申请主体**一致**（不一致会被拒）
- [ ] 网站可公网访问，首页能说明经营内容与价格
- [ ] 隐私政策页、服务条款页、客服联系方式（微信/支付宝审核会点这些链接）
- [ ] 退款规则说明

**业务类**

- [ ] 可说明的收费项目与定价（生信分析服务/算力充值）
- [ ] 与资质匹配的经营内容描述

> 备案没下来之前可以先做：注册商户账号、提交主体资质审核、生成密钥。但**网站支付产品的签约**通常会卡在备案号，材料齐了再签约能少一轮往返。

---

## 2. 微信支付开通

### 2.1 申请商户号

1. 打开 <https://pay.weixin.qq.com> → 接入微信支付 → 商户申请。
2. 准备：微信号、邮箱、营业执照、法人证件、对公账户信息、超级管理员（法人或经办人）信息。
3. 提交后审核一般 1–5 个工作日；通过后拿到**商户号（mchid）**，形如 `1900000001`。
4. 登录商户平台 → 账户中心 → API 安全 → 安装操作证书（管理员证书）。

### 2.2 拿到可用的 appid、绑定商户号、开通支付产品

**这一步有硬性前置**：微信支付的 PC 网站收款（Native 扫码）**没有独立开通入口**，必须挂在一个 appid 上。

- 需要**已认证服务号**或用**已认证小程序**（订阅号不行；APP 支付是另一个产品，网页用不上）。
  - 微信认证有年费（服务号 300 元/年，以官方页面为准），审核约 1–3 个工作日 —— 有提前期，要和 ICP 备案并行推进。
  - **认证主体必须与商户号申请主体一致**（或按平台要求提供关联主体证明），主体不一致会被驳回。
- 拿到 appid 后到商户平台【产品中心 → AppID 账号管理】**绑定**该 appid；未绑定的 appid 无法下单。
- 绑定后按需开通产品：
  - **Native 支付**（PC 扫码，主用）
  - **JSAPI 支付**（微信内浏览器）：除商户平台开通外，还要在服务号后台配置**网页授权域名**、在商户平台配置 **JS 安全域名**，并且需要用户 openid
  - **H5 支付**（手机浏览器）：单独申请的产品，要求 ICP 备案域名

### 2.3 取下单用的 5 个密钥

| 环境变量 | 来源 | 说明 |
| --- | --- | --- |
| `WECHAT_PAY_APPID` | 服务号/小程序后台 → 开发者 ID | 需与商户号绑定 |
| `WECHAT_PAY_MCHID` | 商户平台首页 | 商户号 |
| `WECHAT_PAY_SERIAL` | API 安全 → API 证书 | 商户 API 证书**序列号**，40 位十六进制 |
| `WECHAT_PAY_PRIVATE_KEY` | 同上，下载的 `apiclient_key.pem` | 只填密钥体（见 §5.2） |
| `WECHAT_PAY_APIV3_KEY` | API 安全 → APIv3 密钥 | 32 位，自定义后**务必留存**，解密回调要用 |

申请证书：API 安全 → API 证书 → 申请证书 → 用微信支付证书工具生成请求 → 下载 `apiclient_cert.pem` + `apiclient_key.pem`（序列号在证书详情里，也能在 `apiclient_cert.pem` 里读到）。

### 2.4 配置回调验签密钥（**必填**；灰度期间平台证书与公钥**都要配**）

微信回调的签名密钥在**微信侧**，不是商户证书。两种模式并存，代码两种都支持：

| 模式 | 环境变量 | 从哪里拿 |
| --- | --- | --- |
| 公钥模式（微信现在推荐） | `WECHAT_PAY_PUBLIC_KEY` + `WECHAT_PAY_PLATFORM_SERIAL`（公钥 ID，`PUB_KEY_ID_` 开头） | 商户平台 → 账户中心 → API 安全 → 微信支付公钥 → 申请/下载公钥，记下公钥 ID |
| 平台证书模式 | `WECHAT_PAY_PLATFORM_CERT`（证书序列号由代码从证书里读，不用另配） | 商户平台 → API 安全 → 平台证书；或调用 `GET /v3/certificates` 用 APIv3 密钥解密下载 |

**为什么两个都要配**：平台证书 → 公钥的切换是**按比例灰度**的（微信控制，7 天内 0.1% → 1% → 5% → 10% → 20% → 50% → 100%，见官方《如何从平台证书切换成微信支付公钥》）。灰度期间同一个商户号的回调**一部分由平台证书签名、一部分由公钥签名**，微信官方要求商户按回调头 `wechatpay-serial` 判断用哪把密钥验签 —— 代码已经这么做（认不出标识时会逐把尝试，仍是完整验签，不是放行）。

所以：

- **已经在商户平台点了「开始更换」**：`WECHAT_PAY_PUBLIC_KEY` 与 `WECHAT_PAY_PLATFORM_CERT` 都要配，并把**平台证书序列号与公钥 ID 都写进** `WECHAT_PAY_PLATFORM_SERIAL`（逗号分隔）。只配一个，灰度中就会有一批回调验签失败 → 用户付了钱不入账。
- **灰度完成**（商户平台「回调使用公钥比例」= 100%）后可只留公钥。
- **还没开始切换**的商户号：只配 `WECHAT_PAY_PLATFORM_CERT` 也能正常工作。

「应答使用公钥比例」由商户自己控制：下单请求头带 `Wechatpay-Serial: PUB_KEY_ID_...`，微信才会用公钥签名应答；代码在配了公钥 ID 时会自动带上。该比例 = 近 7 天公钥调用占比，全量切换后还要等 7 天才能到 100%（不影响回调入账，但商户号无法确认完成切换）。

PEM 写法见 §5.2：公钥体单行最省事；平台证书要保留 `BEGIN CERTIFICATE` 头（可压成一行）。

> `WECHAT_PAY_PLATFORM_SERIAL` 是可选的严格校验白名单：填了它，回调头的 `wechatpay-serial` 必须在白名单里才被接受。支持逗号分隔多个；序列号的大小写、冒号、前导零差异都会被归一化，不会因为格式差异误伤真回调。
> **不要**把 `WECHAT_PAY_SERIAL`（商户证书序列号）填进去 —— 回调头带的是微信侧标识，两者不是一回事。

### 2.5 回调地址

微信支付不需要在商户平台配置回调，下单时传 `notify_url`。本项目由 `BIOGENIUS_PUBLIC_URL` 拼出：

```
https://biogenius.online/api/payments/notify/wechat
```

要求：公网 HTTPS、TLS 1.2+、无 IP 白名单限制、能被微信服务器访问（备案域名）。

### 2.6 企业微信内支付（可选）

在企微管理后台 → 应用管理 → 自建应用取 `WECOM_CORP_ID`、`WECOM_SECRET`，资金仍进同一个微信商户号（`WECHAT_PAY_APPID` / `WECHAT_PAY_MCHID` 复用）。

---

## 3. 支付宝开通

1. 用**企业支付宝账号**登录 <https://open.alipay.com>（企业账号需营业执照 + 对公账户）。
2. 创建"网页/移动应用" → 签约 **电脑网站支付**（与 **手机网站支付**）。
   - 要求：ICP 备案域名、网站可访问、经营内容与资质一致；审核一般 1–3 个工作日。
3. 密钥（应用详情 → 开发设置 → 接口加签方式，推荐"公钥"模式）：
   - 用"支付宝密钥生成工具"生成 RSA2（2048）应用密钥对
   - 应用私钥 → `ALIPAY_PRIVATE_KEY`（只填密钥体）
   - 上传**应用公钥**到开放平台，平台回显**支付宝公钥** → `ALIPAY_PUBLIC_KEY`
     （验签用的是**支付宝公钥**，不是应用公钥，这里最常填错）
   - `ALIPAY_APP_ID`
4. 回调地址：代码自动拼 `https://biogenius.online/api/payments/notify/alipay`。
5. `ALIPAY_USE_SANDBOX_GATEWAY=1` 只在支付宝沙箱网关联调时用，**生产不要设**。

---

## 4. 环境变量总表

`liveChannelConfigured()` 要求下面每个通道的密钥**全部存在**，缺一个该通道就走沙箱（生产等于不可用）。

| 通道 | 必需变量 |
| --- | --- |
| 微信支付 | `WECHAT_PAY_APPID` `WECHAT_PAY_MCHID` `WECHAT_PAY_SERIAL` `WECHAT_PAY_PRIVATE_KEY` `WECHAT_PAY_APIV3_KEY` + 回调验签 `WECHAT_PAY_PLATFORM_CERT` 或 `WECHAT_PAY_PUBLIC_KEY` |
| 支付宝 | `ALIPAY_APP_ID` `ALIPAY_PRIVATE_KEY` `ALIPAY_PUBLIC_KEY` |
| 企业微信 | `WECOM_CORP_ID` `WECOM_SECRET` `WECHAT_PAY_APPID` `WECHAT_PAY_MCHID` |
| 云闪付 | `UNIONPAY_MERCHANT_ID` `UNIONPAY_CERT_ID` `UNIONPAY_SIGN_CERT` `UNIONPAY_ENCRYPT_CERT`（下单未对接，填了也是 501） |

全局闸门与地址：

| 变量 | 生产取值 | 说明 |
| --- | --- | --- |
| `LIVE_PAYMENTS` | `1` | 总闸门。填 `0` 时永远走沙箱 |
| `PAYMENT_SANDBOX` | `0` | 生产必须 0。生产下只有显式设为 `1` 才会开沙箱入账（危险，部署脚本会拦截） |
| `BIOGENIUS_PUBLIC_URL` | `https://biogenius.online` | 回调地址来源；缺了支付宝/微信下单直接报错 |
| `PAYMENT_NOTIFY_SECRET` | 随机 32 字节 hex | 沙箱 HMAC 密钥；生产也建议配上（对账脚本会用到） |

---

## 5. 服务器侧操作（运维）

`/opt/biogenius/app` 由 `biogenius.service` + `biogenius-gateway.service` 运行，环境变量来自 systemd EnvironmentFile `/opt/biogenius/biogenius.env`（模板：`deploy/tencent-cloud/biogenius.env.example`）。

### 5.1 步骤

```bash
sudo cp /opt/biogenius/biogenius.env /opt/biogenius/biogenius.env.bak.$(date +%F)
# 用编辑器填入 §4 的密钥（不要在命令行里 echo 密钥，会进 shell 历史）
sudo nano /opt/biogenius/biogenius.env
sudo chmod 600 /opt/biogenius/biogenius.env
sudo systemctl restart biogenius biogenius-gateway
sudo systemctl status biogenius --no-pager | head -20
```

密钥齐全后，最后才把 `LIVE_PAYMENTS=1` 打开并再次重启。

### 5.2 PEM 怎么写进 env（systemd 不支持多行值）

代码有兜底（`src/lib/payments/pem.ts` 的 `wrapPem()`、`src/lib/payments/providers/wechat.ts` 的 `normalizePrivateKey()`），下面三种写法都能用：

- **裸密钥体单行**（最省事）：只贴 base64 体，不带 `-----BEGIN/END-----`；程序按预期类型补头尾（私钥 → `PRIVATE KEY`，公钥 → `PUBLIC KEY`）
- **完整单行 PEM**：头尾齐全、没有换行；程序按**原标签**重新折行（证书标签会保留）
- **正常多行 PEM**：程序按原标签折行（但 systemd EnvironmentFile 装不下多行值，别在这里用）

例外：**平台证书**（`WECHAT_PAY_PLATFORM_CERT`）的体是证书体而不是公钥体，必须带 `-----BEGIN CERTIFICATE-----` 头 —— 用「完整单行 PEM」写法，或者干脆改用公钥模式（`WECHAT_PAY_PUBLIC_KEY` + 公钥 ID），后者在 systemd 环境里最好放。

不要用字面量 `\n` 代替换行（它不是空白字符，会把密钥内容弄坏）。写完用 §5.3 的预检确认可解析。

### 5.3 上线自检（推荐先跑）

```bash
cd /opt/biogenius/app
npx tsx scripts/payments-preflight.ts --env /opt/biogenius/biogenius.env
```

只读脚本，不打印任何密钥内容：逐通道列出缺哪个变量、PEM 能不能解析、闸门与回调地址是否正确，末尾给出阻塞清单并设置退出码。全绿之后再打开 `LIVE_PAYMENTS=1`。

### 5.4 不打印值的快速检查

```bash
sudo grep -c '^WECHAT_PAY_\|^ALIPAY_' /opt/biogenius/biogenius.env   # 只数行数
sudo grep -E '^(LIVE_PAYMENTS|PAYMENT_SANDBOX|BIOGENIUS_PUBLIC_URL)=' /opt/biogenius/biogenius.env
```

---

## 6. 上线验证清单

**A. 配置就绪（不涉及资金）**

- [ ] `LIVE_PAYMENTS=1`、`PAYMENT_SANDBOX=0`、`BIOGENIUS_PUBLIC_URL=https://biogenius.online`
- [ ] 目标通道的变量全部存在（§4），PEM 无损坏
- [ ] 服务重启成功，`curl -sS https://biogenius.online/api/health`（或现有健康检查）返回正常
- [ ] 外网可访问回调地址：`curl -i https://biogenius.online/api/payments/notify/wechat`（预期非 501；无签名会被 401）

**B. 1 元真实验证（每通道各做一次）**

- [ ] 钱包页 → 充值 → 选该通道 → 生成**真实**二维码/跳转（不再是沙箱提示）
- [ ] 用个人微信/支付宝**真付 1 元**
- [ ] 支付成功页返回后，钱包余额立即增加对应金额
- [ ] 后台订单状态由 `pending` → `paid`，`providerOrderId` 为渠道交易号（如微信 `420000xxxx`）
- [ ] 钱包流水只出现**一条**`recharge` 记录（幂等校验）
- [ ] 运维对账页能查到该笔，且与渠道账单金额一致

**C. 异常路径**

- [ ] 伪造回调（改金额/改订单号/无签名）→ 401/400，余额不变
- [ ] 金额不匹配的回调 → 400，余额不变
- [ ] 重复回调 → 200，余额只加一次
- [ ] 下单失败（如临时改错 appid）→ 前端报错，**不出现沙箱二维码**

**D. 观察**

- [ ] 重启后 24 小时内无"付款成功但未入账"的工单
- [ ] 每日核对渠道账单与系统流水（`/ops` 对账页）

---

## 7. 排障速查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 页面下单后提示沙箱 | `LIVE_PAYMENTS≠1` 或缺该通道某个密钥 | 按 §4 补齐后重启 |
| 密钥都填了、下单仍是沙箱 | 缺任意一个变量 → `liveChannelConfigured=false`，会静默退回沙箱 | 跑 `npx tsx scripts/payments-preflight.ts --env /opt/biogenius/biogenius.env`，它会列出缺哪个 |
| 预检报「无法解析为公钥/私钥」 | PEM 粘贴方式不对：字面量 `\n`、漏掉证书的 `BEGIN CERTIFICATE` 头、只复制了一部分 | 按 §5.2 重新粘贴后重跑预检 |
| 报「缺少 WECHAT_PAY_PLATFORM_CERT / WECHAT_PAY_PUBLIC_KEY」 | 未配置回调验签密钥 | 按 §2.4 获取并配置（这是有意设计的拒单） |
| 报「缺少 BIOGENIUS_PUBLIC_URL」 | 公网地址未设 | 设为 `https://biogenius.online` |
| 微信回调查 401 signature mismatch | 平台证书/公钥配错，或配了不匹配的 `WECHAT_PAY_PLATFORM_SERIAL` | 重新下载平台公钥；不确定就先删掉 `WECHAT_PAY_PLATFORM_SERIAL` |
| 灰度期间「大部分回调正常、少数回调 401」 | 只配了一种验签密钥，灰度里另一种签名验不过 | 按 §2.4 把平台证书与公钥都配上，白名单里也把两个标识都列上 |
| 「应答使用公钥比例」长期 0% | 下单请求没带 `Wechatpay-Serial: PUB_KEY_ID_...` | 把公钥 ID 写进 `WECHAT_PAY_PLATFORM_SERIAL`，代码会自动带上该请求头 |
| 用户付了钱、订单仍 `pending` | 回调没进来（回调地址不通/证书不匹配）或验签失败 | 看 nginx 访问日志有无 `/api/payments/notify/wechat` 请求；核对 §2.4 |
| 微信重复推送通知 | 应答格式必须是 `{"code":"SUCCESS"}` JSON（已修） | 确认 main 已包含 `b8295d13` |
| 支付宝报签名不符 | 公钥填成了应用公钥 | `ALIPAY_PUBLIC_KEY` 必须是平台回显的**支付宝公钥** |
| 云闪付返回 501 | 下单未对接 | 暂不支持，先走微信/支付宝 |

---

## 8. 未完成项

- 云闪付（银联）下单未对接：目录/文案/验签框架已在，`createCheckoutIntent` 明确返回 501；需要商户入网材料（营业执照、法人证件、结算账户）后单独开发。
- 自动下载并轮换微信平台证书：目前靠运维手工配置；平台证书有有效期，续期时需重新下载并更新 env。
