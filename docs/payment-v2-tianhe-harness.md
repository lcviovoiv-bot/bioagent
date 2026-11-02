# 支付 v2 天河隔离联调准备

本切片只准备脚本和离线守卫测试，不提交队列、不启动真实服务、不触达支付渠道。原有 `tests/payment-control-cross-module.offline.test.cjs` 使用真实 SQLite 与模拟 Prisma/Go；不能称为真实 Prisma→Go→PostgreSQL 联调。

## 冻结输入

- TS：PR #408 head `dc4688f790be8512bfe5168b3fdf684ce885235f`；其后 #419 head `9aa3ea46ac92a57071db45d3915f713db9a7d12f`，tree `b0be8e1a77fd8e301bb1a7ebc8ad39da30a4d094`。
- Go：PR #411 head `478cae761ca37ff57f529f1c293710bc11d40f03`，tree `f1d45a4fb1b2f04aed2f1721a1220b71d029d864`。
- 运行前重新核对 PR head；任一改变必须重新冻结和审查。脚本检查两个 checkout 的 HEAD 和已跟踪文件是否干净，不检查未跟踪文件；**不能证明运行中服务实际来自该 checkout**。部署者须另核对未跟踪文件、依赖及构建物，记录二进制／构建物哈希及服务进程与端口的对应证据。

## 隔离前提，由天河协调方准备

1. 仅使用专用回环接口和 disposable PostgreSQL 数据库，数据库名匹配 `codex_payment_it_*`，无生产凭据、数据和 epoch。将外网出口从 Next、Go 及测试进程实际阻断；禁止连接微信、支付宝或任何真实支付网关。环境变量中的确认文字只是人工声明，**不是防火墙或服务来源验证**。
2. 以固定源码分别构建并启动真实 Next/Prisma 和真实 Go，使用单独 SQLite `payment_it.sqlite`，运行对应迁移；Go 使用单独 PostgreSQL，创建测试用户及会话。按 Go 所有者的流程在隔离库中启用 `it_epoch_...` writer epoch；不要使用生产 epoch，也不把本流程视为上线授权。Next 中配置临时生成的模拟微信公钥、APIv3 密钥、`it_` 应用／商户和 `IT_` 序列号。
3. 预先建立一条归属于该 Go 会话的 `cpo_it_...` 待支付 Control 订单；其金额、商户、币种、稳定主体快照及空 transaction／receipt 必须满足代码约束。测试身份、订单和签名密钥均为合成数据。
4. 脚本只读取明确定义的环境变量；凭据通过私有进程环境传入，密钥文件位于只供测试使用的私有目录。不要把环境、密钥、session、连接串或 `psql` 错误输出写入工单。不要在有生产凭据的机器上运行。

## 输入变量

```
PAYMENT_IT_ACK=DISPOSABLE_LOOPBACK_SYNTHETIC_ONLY
PAYMENT_IT_EGRESS=ISOLATED_NO_PROVIDER_ACCESS
PAYMENT_IT_NEXT_ORIGIN=http://127.0.0.1:<port>
PAYMENT_IT_GO_ORIGIN=http://127.0.0.1:<port>
PAYMENT_IT_PG_URL=postgresql://<test-user>:<test-password>@127.0.0.1:<port>/codex_payment_it_<suffix>
PAYMENT_IT_PSQL=<absolute path to psql>
PAYMENT_IT_NEXT_CHECKOUT=<absolute path to clean #419 checkout>
PAYMENT_IT_GO_CHECKOUT=<absolute path to clean #411 checkout>
PAYMENT_IT_FIXTURE_ROOT=<absolute private fixture directory>
PAYMENT_IT_SQLITE=<file under fixture root named payment_it.sqlite>
PAYMENT_IT_SIGNING_KEY=<synthetic RSA private-key file under fixture root>
PAYMENT_IT_ORDER_ID=cpo_it_<suffix>
PAYMENT_IT_PROVIDER_TXN=it_tx_<suffix>
PAYMENT_IT_MERCHANT_ID=it_<suffix>
PAYMENT_IT_APP_ID=it_<suffix>
PAYMENT_IT_PLATFORM_SERIAL=IT_<suffix>
PAYMENT_IT_WECHAT_API_V3_KEY=<32-byte synthetic value>
PAYMENT_IT_WRITER_EPOCH=it_epoch_<suffix>
PAYMENT_IT_SERVICE_TOKEN=<test-only service token>
PAYMENT_IT_SESSION_COOKIE=<test-only Go session cookie>
```

Node 需支持 `node:sqlite`。本地仅验证防护：`node --test --test-concurrency=1 tests/payment-v2-tianhe.test.mjs`。完成上述全部隔离和人工核对后，协调方才可显式运行 `node scripts/payment-v2-tianhe.mjs`；本准备工作不会调用它。

脚本核对回环目标、数据库名、测试 epoch、固定 checkout、Go 会话与 BFF 主体、SQLite 预置订单；通过本机 BFF 发两次自签且 AES-GCM 加密的合成微信通知，核对真实 Go 查询回执、SQLite 已支付快照、相同键不同金额的 409、PostgreSQL 单条 receipt/ledger 关联及钱包余额只增加一次。它不验证真实渠道、网关签名、生产部署、第二主体或真实并发；单条成功不能代替全量测试、恢复演练与安全验收。
