# biogenius-control（P2：Job 编排 + Mock HPC；P4：bgctl CLI；P5：计划确认冻结；P6：入账 / 调账 / 熔断；P7：注册 + 目录计价 + 并发上限）

智生云算 Go 控制面：API 骨架 + Postgres + auth session + wallet + jobs（freeze → mock run → settle/forfeit）+ 计划确认冻结 + 充值入账 / 运维调账 / 作业熔断 + 注册 + 目录计价 + `bgctl` CLI。

## 已在本机验证

- Go 1.24.4
- Docker 26.1 + 容器 `biogenius-pg`（Postgres 16，端口 5432）
- `biogeniusd` 监听 **:18080**（8080 被其他服务占用）
- 服务版本 `0.7.0-p7`；CLI `bgctl` `0.4.0-p4`

## 启动

```bash
./scripts/dev-up.sh
curl -s http://127.0.0.1:18080/health
```

## Demo 账号

- 手机号 `13800138000` / 密码 `demo1234`
- 初始钱包 20000 fen available（200 积分，与 Prisma `prisma/seed.ts` 相同）

```bash
# login → cookie zs_session
curl -s -c /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"phone":"13800138000","password":"demo1234"}' \
  http://127.0.0.1:18080/v1/auth/login

curl -s -b /tmp/zs.ck http://127.0.0.1:18080/v1/me
```

## bgctl CLI（P4）

```bash
go build -o /tmp/bgctl ./cmd/bgctl

export BIOGENIUS_API=http://127.0.0.1:18080   # default

/tmp/bgctl version
/tmp/bgctl login --phone 13800138000 --password demo1234
/tmp/bgctl me
/tmp/bgctl wallet
/tmp/bgctl wallet recharge --fen 1000
/tmp/bgctl jobs list
/tmp/bgctl jobs create --pipeline demo-pipe --cpus 1 --time-sec 1 --price-fen 100
/tmp/bgctl jobs get <id>
/tmp/bgctl jobs sync <id>
/tmp/bgctl jobs cancel <id>
/tmp/bgctl logout
```

- Session cookie `zs_session` 持久化到 `~/.biogenius/session`（home 不可用时 `/tmp/biogenius-session`）
- HTTP 非 2xx 时非零退出

## Jobs（P2）

硬门禁：**未成功 freeze 不得 Submit**。

```bash
# create + freeze + mock submit
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"pipelineId":"demo-pipe","pipelinePriceFen":100,"cpus":1,"timeSec":1}' \
  http://127.0.0.1:18080/v1/jobs

# sync（mock：第 1 次 running，第 2 次 completed + settle）
curl -s -b /tmp/zs.ck -X POST http://127.0.0.1:18080/v1/jobs/<id>/sync

curl -s -b /tmp/zs.ck http://127.0.0.1:18080/v1/wallet
```

- 后台 worker 每 2s 自动 Sync running mock jobs
- cancel → ForfeitBill（释放冻结，不扣光 available）

## 钱包语义（对齐 Next.js wallet.ts）

- **freeze**：`frozenFen = ceil((pipeline + compute + token) * 1.3)`；atomic 扣 available≥frozen
- **settle / forfeit**：`charge = min(actual, frozen)`，退还差额；溢出不扣可用
- **recharge**：增加 available + ledger

## 目录

- `cmd/biogeniusd` — serve / migrate / version
- `cmd/bgctl` — ops CLI（auth / wallet / jobs）
- `internal/{auth,billing,catalog,jobs,hpc,biogeniusclient,config,db}`
- `deploy/docker-compose.yml`
- `api/openapi.yaml`

## 与 Next.js 一起跑（P3）

Next 默认不调用本服务。`BIOGENIUS_CONTROL_PROXY=1` 后，工作台的注册 / 登录 / 登出 / `me`、钱包余额与充值、没有本地任务时的作业列表 / 详情 / sync / 取消，以及入账 / 调账 / Go 作业熔断转到 `biogeniusd`。计划批准仍走 Next：在 Go 上预冻结，再由现有适配器（tianhe-yh / hpc-agent / mock / biogenius sidecar）提交。任务结束或取消时 Next 调用 Go settle / forfeit，不改 Prisma 钱包里那笔冻结。聊天、计划起草与锁定、发票与税、支付下单（通道与收银台）、短信验证码、Python agent 网关继续走 Next。支付**入账**（沙箱确认、渠道 notify）只把余额写到 Go，支付订单仍在 Prisma。注册在代理打开时不写 Prisma 用户，也不建默认项目。

切换 `BIOGENIUS_CONTROL_PROXY` 后，如果浏览器里的 `zs_session` 是另一边签发的，重新登录一次。代理打开时余额在 Go。聊天、锁定和文件会按 `/v1/me` 的手机号补一条 Prisma 用户（空密码、不复制 Go 钱包），这样 Go cookie 也能起草和锁定计划。批准仍走 Next `confirmAndSubmit`，不调用 Go `ConfirmPlan`。

```bash
# 终端 A — Postgres + biogeniusd :18080
./scripts/dev-up.sh
curl -s http://127.0.0.1:18080/health

# 终端 B — 仓库根的 .env
# BIOGENIUS_CONTROL_URL=http://127.0.0.1:18080
# BIOGENIUS_CONTROL_PROXY=1
# 支付 notify 入账、运维调账、作业熔断需要。浏览器不带这个头。
# BIOGENIUS_CONTROL_SERVICE_TOKEN=replace-with-a-long-random-string
npm run dev
```

仅在明确开发双门禁并执行 `seed-demo` 后，冒烟可用演示账号 `13800138000` / `demo1234`，初始 20000 fen。Go 迁移不再补种。切换 `BIOGENIUS_CONTROL_PROXY` 后如果会话 cookie 的签发方变了，重新登录一次。代理打开时余额在 Go；代理关闭时余额在 Prisma。

```bash
# 登录。JSON 里的 token 从 Set-Cookie zs_session 取出，供现有登录页写入 localStorage。
curl -s -c /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"phone":"13800138000","password":"demo1234"}' \
  http://127.0.0.1:43127/api/auth/login

curl -s -b /tmp/zs.ck http://127.0.0.1:43127/api/auth/me
curl -s -b /tmp/zs.ck http://127.0.0.1:43127/api/wallet

# 充值（Go POST /v1/wallet/recharge）。代理关闭时 POST /api/wallet 仍是 410。
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"amountFen":1000}' \
  http://127.0.0.1:43127/api/wallet

curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"pipelineId":"demo-pipe","pipelinePriceFen":100,"cpus":1,"timeSec":1}' \
  http://127.0.0.1:43127/api/jobs

curl -s -b /tmp/zs.ck -X POST http://127.0.0.1:43127/api/jobs/<id>/sync
curl -s -b /tmp/zs.ck -X DELETE http://127.0.0.1:43127/api/jobs/<id>
curl -s -b /tmp/zs.ck -X POST http://127.0.0.1:43127/api/auth/logout
```

会话：cookie 名都是 `zs_session`。代理把浏览器的 `Cookie` 和 Go 的 `Set-Cookie` 转回去。Next 客户端还会把 token 放在 `X-Auth-Token`（或 `Authorization: Bearer`）；代理按 Next 的优先级（header，然后 Bearer，然后 cookie）把选中的 token 写成上游的 `zs_session`。两套库存的是不同的 session 行，切换 `BIOGENIUS_CONTROL_PROXY` 后需要重新登录。

Go 登录只认手机号 + 密码。`GET /api/jobs/:id` 在代理打开时只做查询，sync 走 `POST /api/jobs/:id/sync`（`biogeniusd` 的 worker 仍会自己推进 mock 作业）。`GET /api/wallet` 包成 `{ wallet, ledger: [], bills: [] }`，因为 Go 的 `GET /v1/wallet` 只有余额。作业下载、postmortem、计划起草留在 Next。代理打开时，计划确认只做冻结（见下节），不提交 Python 网关。

| Next | Go | 代理打开时的响应 |
| --- | --- | --- |
| `POST /api/auth/register` | `POST /v1/auth/register` | `{ user, token }`。`displayName` 抄到 `nickname`，`orgName` 为空。新钱包 available **5000** fen，不写流水。重复手机号 **409**。关闭时仍走 Prisma（含短信校验和默认项目） |
| `POST /api/auth/login` | `POST /v1/auth/login` | Go JSON，另加 `token`；`displayName` 抄到 `nickname` |
| `POST /api/auth/logout` | `POST /v1/auth/logout` | 原样，含清 cookie |
| `GET /api/auth/me` | `GET /v1/me` | `user.nickname` / 空的 `orgName` |
| `GET /api/wallet` | `GET /v1/wallet` | `{ wallet, ledger: [], bills: [] }` |
| `POST /api/wallet` | `POST /v1/wallet/recharge` | 同上。关闭时代理不介入，仍 410 |
| `GET /api/jobs` | `GET /v1/jobs` | `{ jobs }` |
| `POST /api/jobs` | `POST /v1/jobs` | `{ job, resume: null }`，状态码沿用 Go。关闭时 405 |
| `GET /api/jobs/:id` | `GET /v1/jobs/:id` | `{ job, resume: null }` |
| `POST /api/jobs/:id/sync` | `POST /v1/jobs/:id/sync` | `{ job, resume: null }`。关闭时 404 |
| `DELETE /api/jobs/:id` | `POST /v1/jobs/:id/cancel` | `{ job, resume: null }` |
| `POST /api/plans/:id/confirm` | `POST /v1/wallet/freeze`（结算 `POST /v1/wallet/settle` 或服务令牌 `POST /v1/internal/wallet/settle`；取消 / 熔断走 forfeit） | 批准仍 `confirmAndSubmit`：Go 冻结，Next 适配器提交。账单带 `billingAuthority=control` 与 Go `controlBillId`。关闭时只动 Prisma。Go 的 `POST /v1/plans/:id/confirm` 仍只记账，不提交天河 |
| `POST /api/payments/:id/complete` | `POST /v1/wallet/recharge` | `{ order, wallet, alreadyPaid }`。cookie 转发。`idempotencyKey=payment:<orderId>`。关闭时 Prisma `rechargeInTx` |
| `POST /api/payments/notify/:channel` | `POST /v1/internal/wallet/credit` | 验签仍在 Next。入账按订单主人手机号，服务令牌 `X-Biogenius-Service-Token`。同一 `payment:<orderId>` 只入账一次。成功后 Prisma 订单 `controlCreditStatus=credited` 并记下 Go `controlLedgerId`。关闭时 Prisma `rechargeInTx`，状态保持 `none` |
| `GET /api/ops/payments/reconciliation` | `POST /v1/internal/wallet/credit/lookup` | 运维会话。对照 Prisma 支付单和 Go 流水：`aligned` / `mismatch` / `failed` / `pending` / `local` / `unchecked`。收银台页面仍在 Next |
| `POST /api/ops/customers/:id/wallet` | `POST /v1/internal/wallet/adjust` | `{ wallet, ledger, admin }`。只动 available，402 带 `needFen` / `availableFen`。关闭时 Prisma `opsAdjustAvailable` |
| `POST /api/ops/ai/changes/:id/apply`（`wallet.adjust`） | `POST /v1/internal/wallet/adjust` | 其它 apply 动作仍在 Next。关闭时 Prisma |
| `PATCH /api/ops/jobs/:id` | `POST /v1/internal/jobs/:id/forfeit` | `{ job }`，状态 `paused_forfeit`。`actualFen` 取 `forceAccruedFen`（缺省 0）。关闭时 Prisma watchdog |
| `GET /api/ops/customers/:id` | `GET /v1/internal/wallets/:phone` | 打开且 Go 有该手机号时，用 Go 的余额和流水盖过 Prisma 展示。写路径不会退回 Prisma |

`POST /api/payments`（下单 / 收银台）不代理。发票和聊天不代理。Python agent 状态回调在 flag 打开且账单 `billingAuthority=control` 时结算 Go 冻结（服务令牌），不把 Prisma `availableFen` 加上一笔从未在 Prisma 发生的退款。本地 watchdog 对这类账单同样只 forfeit Go。

代理打开且请求没带 `pipelinePriceFen`（或为 0）时，确认和创建作业用 Go 目录里的 SKU 价（`per_run` / `per_sample` × `sampleCount` / `per_hour` × 小时）。正数报价保持原样，未知 pipeline 且报价为 0 时仍按 0。同时处于 `queued` / `running` / `staging_out` 的作业默认最多 **2** 个（`MAX_RUNNING_PER_USER`），超出返回 **429** `{ error, limit }`。同一 plan 的再次确认不占新名额。

## 计划确认冻结（P5）

Next 在 `BIOGENIUS_CONTROL_PROXY=1` 时的批准不走这条路由：它调用 `POST /v1/wallet/freeze`（jobId 是 Next 任务 id），再用 tianhe-yh / hpc-agent / mock / biogenius sidecar 提交。结束、取消、watchdog 熔断调用 `POST /v1/wallet/settle|forfeit`（有会话 cookie）或 `POST /v1/internal/wallet/settle|forfeit`（`X-Biogenius-Service-Token`，按 jobId 找到账单）。`charge = min(actual, frozen)`，退还差额，不会把 available 打成 0。Prisma 只留镜像账单（`billingAuthority=control`，`controlBillId`），不动本地钱包。

`POST /v1/plans/{planId}/confirm` 仍是 Go 自己的冻结记录，不调用 Python agent 网关，也不走 HPC submit。

- 登录用户（`zs_session`）
- 冻结额与 `src/lib/money.ts` 的 `estimateFrozenFen` 相同：`max(ceil(核时分×1.3), 核时分) + token + pipelinePrice`。核时分 = `ceil(cpus × timeSec × 5 / 3600)`。请求没写 `tokenEstimateFen` 时用 **15**（确认路径的固定垫付）
- 原子条件：`available >= frozen` 才扣可用、加冻结，并写入 `task_bills`（running）+ `wallet_ledger`（freeze）
- `plan_confirms` 记下 `planId` / `jobId` / `billId`。同一用户对同一 plan 再确认返回原来的 job，不再冻第二次
- 余额不足：**402**，`{"error":"余额不足：需要 N 分，可用 M 分","needFen":N,"availableFen":M}`，钱包不变，plan 保持 open，充值后可重试
- 之后结算：`POST /v1/wallet/settle`（`jobId` + `actualFen`）。取消：`POST /v1/jobs/{jobId}/cancel`（Forfeit，不把 available 打成 0）

```bash
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"memMb":1024,"timeSec":3600}' \
  http://127.0.0.1:18080/v1/plans/plan_demo1/confirm

# 再确认一次：同一个 job id，冻结流水仍是一条
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"pipelineId":"plot-agent-v1","pipelinePriceFen":40,"cpus":1,"timeSec":3600}' \
  http://127.0.0.1:18080/v1/plans/plan_demo1/confirm

# 结算（actual 不超过冻结额；差额退回 available）
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"jobId":"<jobId>","actualFen":10}' \
  http://127.0.0.1:18080/v1/wallet/settle
```

经 Next（`BIOGENIUS_CONTROL_PROXY=1`）时路径是 `POST /api/plans/plan_demo1/confirm`，cookie 同样转发。请求里已有 `pipelineId` 就原样带上，并在省略 token 时补 15。没有 `pipelineId` 时，Next 若能在 Prisma 读到该计划，会补上 `pipelineId` / `sampleCount` / `cpus` / `memMb` / `timeSec`，**不再**在 Next 里算 `pipelinePriceFen`。省略的价格由 Go 目录补上。计划起草接口仍在 Prisma。

## 迁移

- `20260922_p0_init` — schema_migrations + catalog_sku
- `20260922_p1_auth_wallet` — users / sessions / user_wallets / wallet_ledger / task_bills（不创建演示账号）
- `20260922_p2_jobs` — jobs 表 + user/status 索引
- `20260922_p7_demo_align` — 保留历史迁移标记，不再自动补种；开发演示账号使用显式 `seed-demo`
- `20260922_p5_plan_confirm` — `jobs.plan_id` + `plan_confirms`（user+plan → job/bill）
- `20260922_p6_billing_credit` — `wallet_ledger.idempotency_key`（同一用户非空 key 唯一）

## 充值入账 / 运维调账 / 熔断（P6）

- `POST /v1/wallet/recharge` 增加可选 `note`、`idempotencyKey`。同一用户对同一 key 再记一笔不再加 available，响应带 `alreadyCredited: true`
- `POST /v1/internal/wallet/credit`：`{ phone, amountFen, note, idempotencyKey }`。没有用户 cookie。`BIOGENIUS_CONTROL_SERVICE_TOKEN` 为空时 **503** `control_service_unconfigured`；令牌不对 **401**
- `POST /v1/internal/wallet/adjust`：`{ phone, amountFen, note }`。正数加 available，负数只扣 available（`available >= |amount|`），不动 frozen，不写充值单。余额不足 **402**，`余额不足：需要 N 分，可用 M 分`
- `GET /v1/internal/wallets/{phone}`：`{ wallet, ledger }`
- `POST /v1/internal/wallet/credit/lookup`：`{ phone, idempotencyKey }` → `{ found, ledgerId, amountFen }`。同一把服务令牌。没有用户或没有这把 key 时 `found: false`。Next 运维对账用它核对 Prisma 支付单，不搬收银台
- `POST /v1/internal/jobs/{id}/forfeit`：`{ actualFen }`。`charge = min(actual, frozen)`，退回差额，作业改为 `paused_forfeit`。已熔断再调一次不加扣。已结算的单子返回 **409**，不改状态

```bash
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"amountFen":1000,"note":"微信支付到账","idempotencyKey":"payment:pay_demo"}' \
  http://127.0.0.1:18080/v1/wallet/recharge

curl -s -H 'Content-Type: application/json' \
  -H "X-Biogenius-Service-Token: $BIOGENIUS_CONTROL_SERVICE_TOKEN" \
  -d '{"phone":"13800138000","amountFen":-100,"note":"运维调整：纠错"}' \
  http://127.0.0.1:18080/v1/internal/wallet/adjust
```

## 注册 / 目录计价 / 并发上限（P7）

- `POST /v1/auth/password-reset`：`{ phone, password }`。由 Next 消费手机号验证码后调用；Go 更新权威密码并撤销该手机号的旧会话。

- `POST /v1/auth/register`：`{ phone, password, nickname? }`。手机号须为大陆 11 位。密码至少 6 位。昵称缺省「研究者」。bcrypt 存密码。钱包 available = 5000，不写 `wallet_ledger`（与 Next 注册赠送一致）。成功后 `Set-Cookie: zs_session`，响应形状与登录相同。重复手机号 **409** `该手机号已注册`
- `GET /v1/catalog` 返回 `control/internal/catalog/skus.json`（68 个 SKU 的 id / 价格 / priceMode / 默认资源 / maturity）。`GET /v1/catalog/{id}` 取一条。这份表是 `src/lib/pipelines/catalog.ts` 的计费字段快照；展示文案、学科分组、检索仍在 Next
- 确认和创建作业在 `pipelinePriceFen` 为 0 且 SKU 已知时，用与 `pipelinePriceFen()` 相同的规则填价。调用方写了正数则沿用（测试和自定义 pipeline）
- 活跃作业（`queued` / `running` / `staging_out`）默认每人 2 个。`MAX_RUNNING_PER_USER` 可改。超限 **429**

```bash
curl -s -c /tmp/zs-new.ck -H 'Content-Type: application/json' \
  -d '{"phone":"13900006621","password":"secret1","nickname":"测试员"}' \
  http://127.0.0.1:18080/v1/auth/register

curl -s http://127.0.0.1:18080/v1/catalog/plot-agent-v1
```

## 留在 Next / Python 的控制面之外

下面这些不再往 Go 搬。代理关闭时行为不变；代理打开时它们也不改写 Go 钱包或 Go 作业。

| 仍在 Next 或 Python | 原因 |
| --- | --- |
| `POST /api/auth/sms`、短信挑战 | 渠道验证码。代理打开时登录和注册在进入短信校验之前就转到 Go，与现有登录一致 |
| 运维登录（`zs_ops`）和运维台除调账 / 熔断以外的读写 | 管理员会话，不是用户控制面。余额写已在 Go |
| `GET/POST /api/plans` 计划起草 | 草稿文本。确认冻结已在 Go |
| 项目 / 文件 / 上传 / 数据集 | 工作区数据。Go 没有项目表。注册不在 Prisma 建用户 |
| `GET /api/jobs/:id/download`、`POST /api/jobs/:id/postmortem` | 产物交付和失败复盘，不是编排 |
| 发票与税 | 不改钱包余额 |
| `POST /api/payments` 下单 | 收银台。入账已在 Go |
| `/api/agents/*`、Python FastAPI / LangGraph | 计算网关，不纳入这次迁移 |
| 天河 / 本地 / BioGenius 真实提交 | 只在 Prisma 的 `confirmAndSubmit` 上跑。代理打开时确认只冻结；`POST /v1/jobs` 已走 Go 的 mock adapter |
| 目录里的展示、学科、检索、BioSkills | 界面和起草。计费字段已在 Go |
| Prisma 表 | 不整库删除 |


## Demo credential isolation

Migrations no longer create demo users or grant their balances. On a dedicated
development database, set `BIOAGENT_ENV=development` and
`BIOAGENT_ENABLE_DEMO=1`, then run `biogeniusd migrate` and
`biogeniusd seed-demo`. Other nonempty NODE_ENV/APP_ENV/BIOGENIUS_ENV values
must also be development. Missing or conflicting modes deny demo access.
The seed command is idempotent and does not reset existing passwords/balances.
`dev-up.sh` defaults to loopback and seeds only when explicitly opted in.

Both historical demo phones (13800138000 and 13800000000) are denied login
and session access by default, including sessions restored from backups.
Registration and password reset cannot claim these reserved numbers. Existing
data is preserved. A historical demo UID whose phone was changed requires
separate identity audit; this phone guard cannot identify it automatically.

Auth database tests require BIOGENIUS_GO_TEST_DATABASE_URL pointing to an owned
throwaway PostgreSQL database. They do not use DATABASE_URL or a default DSN;
an explicitly configured but unreachable test database is a failure.

The paired Next/Go service-auth gate below now covers registration and password
reset. Production acceptance still requires real database migration/session
tests and end-to-end OTP verification of the deployed pair.


## Trusted registration and password reset

Go `/v1/auth/register` and `/v1/auth/password-reset` require
`X-Biogenius-Service-Token`, configured with the same
`BIOGENIUS_CONTROL_SERVICE_TOKEN` in the Next and Go services. This credential
must never be placed in browser JavaScript, public environment variables, URLs,
logs, or user responses. Browser clients use Next APIs; Next verifies and
atomically consumes the purpose-bound OTP, then forwards only the required
account fields and its server credential. Login remains session-issuing public
functionality and does not receive the service credential.

Missing Go configuration returns 503; absent/wrong credentials return 401 before
DB access. Next checks missing service configuration before consuming an OTP.
Direct Go registration examples require the trusted service header and are only
valid for service-side callers after OTP verification; a normal user session is
not that proof. Never bypass the OTP route with a public reverse proxy.

Release Next and Go as a paired candidate with matching controlled credentials.
Deploying Go first blocks old Next register/reset requests after they consume
OTP; deploying Next first leaves the old direct-Go gap until Go is updated.
Use a coordinated maintenance/cutover window and verify both routes end to end.
Do not roll back Go alone to the old unguarded handlers. A rollback must retain
the service gate and matching Next client, or temporarily disable those two
mutations until the compatible pair is restored. Ordinary login is unaffected.

This candidate still requires real Next/Go/PostgreSQL OTP and session-revocation
integration evidence. Local HTTP gate tests are not production acceptance.
