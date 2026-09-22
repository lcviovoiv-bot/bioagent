# biogenius-control（P2：Job 编排 + Mock HPC；P4：bgctl CLI）

智生云算 Go 控制面：API 骨架 + Postgres + auth session + wallet + jobs（freeze → mock run → settle/forfeit）+ `bgctl` CLI。

## 已在本机验证

- Go 1.24.4
- Docker 26.1 + 容器 `biogenius-pg`（Postgres 16，端口 5432）
- `biogeniusd` 监听 **:18080**（8080 被其他服务占用）
- 服务版本 `0.3.0-p2`；CLI `bgctl` `0.4.0-p4`

## 启动

```bash
./scripts/dev-up.sh
curl -s http://127.0.0.1:18080/health
```

## Demo 账号

- 手机号 `13800000000` / 密码 `demo1234`
- 初始钱包 100000 fen available

```bash
# login → cookie zs_session
curl -s -c /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"phone":"13800000000","password":"demo1234"}' \
  http://127.0.0.1:18080/v1/auth/login

curl -s -b /tmp/zs.ck http://127.0.0.1:18080/v1/me
```

## bgctl CLI（P4）

```bash
go build -o /tmp/bgctl ./cmd/bgctl

export BIOGENIUS_API=http://127.0.0.1:18080   # default

/tmp/bgctl version
/tmp/bgctl login --phone 13800000000 --password demo1234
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

Next 默认不调用本服务。`BIOGENIUS_CONTROL_PROXY=1` 后，工作台的登录 / 登出 / `me`、钱包余额与充值、冻结 / 结算 / 熔断、作业创建 / 列表 / 详情 / sync / 取消、以及计划确认转到 `biogeniusd`。计划起草、聊天、发票、支付、短信注册、Python agent 网关继续走 Next/Prisma。

```bash
# 终端 A — Postgres + biogeniusd :18080
./scripts/dev-up.sh
curl -s http://127.0.0.1:18080/health

# 终端 B — 仓库根的 .env
# BIOGENIUS_CONTROL_URL=http://127.0.0.1:18080
# BIOGENIUS_CONTROL_PROXY=1
npm run dev
```

冒烟用本服务的演示账号 `13800000000` / `demo1234`（Next 种子账号是 `13800138000`，不在这份 Postgres 里）。

```bash
# 登录。JSON 里的 token 从 Set-Cookie zs_session 取出，供现有登录页写入 localStorage。
curl -s -c /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"phone":"13800000000","password":"demo1234"}' \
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
# 计划确认 = Go 创建作业（先 freeze 再 mock submit）。路径 id 当作 pipelineId，除非 body 自己带了 pipelineId。
# 关闭代理时这条仍走 Prisma confirmAndSubmit，需要 Next 里已有的 draft plan。
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"pipelinePriceFen":100,"cpus":1,"timeSec":1}' \
  http://127.0.0.1:43127/api/plans/demo-pipe/confirm

# 显式冻结 / 结算 / 熔断（Go POST /v1/wallet/freeze|settle|forfeit）。
# 作业跑完的结算仍在 POST /api/jobs/:id/sync；取消仍是 DELETE /api/jobs/:id（Go forfeit）。
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"jobId":"bill-job-1","pipelinePriceFen":100,"cpus":1,"timeSec":1}' \
  http://127.0.0.1:43127/api/wallet/freeze
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"jobId":"bill-job-1","actualFen":50}' \
  http://127.0.0.1:43127/api/wallet/settle
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"jobId":"bill-job-2","pipelinePriceFen":100,"cpus":1,"timeSec":1}' \
  http://127.0.0.1:43127/api/wallet/freeze
curl -s -b /tmp/zs.ck -H 'Content-Type: application/json' \
  -d '{"jobId":"bill-job-2","actualFen":0}' \
  http://127.0.0.1:43127/api/wallet/forfeit

curl -s -b /tmp/zs.ck -X POST http://127.0.0.1:43127/api/auth/logout
```

会话：cookie 名都是 `zs_session`。代理把浏览器的 `Cookie` 和 Go 的 `Set-Cookie` 转回去。Next 客户端还会把 token 放在 `X-Auth-Token`（或 `Authorization: Bearer`）；代理按 Next 的优先级（header，然后 Bearer，然后 cookie）把选中的 token 写成上游的 `zs_session`。两套库存的是不同的 session 行，切换 `BIOGENIUS_CONTROL_PROXY` 后需要重新登录。

Go 登录只认手机号 + 密码。`GET /api/jobs/:id` 在代理打开时只做查询，sync 走 `POST /api/jobs/:id/sync`（`biogeniusd` 的 worker 仍会自己推进 mock 作业，终态时 settle 或 forfeit）。`GET /api/wallet` 包成 `{ wallet, ledger: [], bills: [] }`，因为 Go 的 `GET /v1/wallet` 只有余额。作业下载、postmortem、计划起草留在 Next。代理打开时 `POST /api/plans/:id/confirm` 不读 Prisma 计划，而是创建 Go mock 作业：路径里的 id 当作 `pipelineId`（body 里的 `pipelineId` 优先），`useDemoData` 不会转发。显式 `POST /api/wallet/freeze|settle|forfeit` 把 Go 的 task bill 包成 `{ bill }`；代理关闭时这三条是 404，Prisma 的确认 / 结算 / 熔断路径不变。

| Next | Go | 代理打开时的响应 |
| --- | --- | --- |
| `POST /api/auth/login` | `POST /v1/auth/login` | Go JSON，另加 `token`；`displayName` 抄到 `nickname` |
| `POST /api/auth/logout` | `POST /v1/auth/logout` | 原样，含清 cookie |
| `GET /api/auth/me` | `GET /v1/me` | `user.nickname` / 空的 `orgName` |
| `GET /api/wallet` | `GET /v1/wallet` | `{ wallet, ledger: [], bills: [] }` |
| `POST /api/wallet` | `POST /v1/wallet/recharge` | 同上。关闭时代理不介入，仍 410 |
| `GET /api/jobs` | `GET /v1/jobs` | `{ jobs }` |
| `POST /api/jobs` | `POST /v1/jobs` | `{ job, resume: null }`，状态码沿用 Go。关闭时 405 |
| `GET /api/jobs/:id` | `GET /v1/jobs/:id` | `{ job, resume: null }` |
| `POST /api/jobs/:id/sync` | `POST /v1/jobs/:id/sync` | `{ job, resume: null }`。关闭时 404 |
| `DELETE /api/jobs/:id` | `POST /v1/jobs/:id/cancel` | `{ job, resume: null }`（Go 侧 forfeit） |
| `POST /api/plans/:id/confirm` | `POST /v1/jobs` | `{ job, resume: null }`。路径 id 或 body.`pipelineId`。关闭时仍走 Prisma |
| `POST /api/wallet/freeze` | `POST /v1/wallet/freeze` | `{ bill }`。关闭时 404 |
| `POST /api/wallet/settle` | `POST /v1/wallet/settle` | `{ bill }`。关闭时 404。作业终态结算仍走 sync |
| `POST /api/wallet/forfeit` | `POST /v1/wallet/forfeit` | `{ bill }`。关闭时 404。取消作业仍走 DELETE |

## 迁移

- `20260922_p0_init` — schema_migrations + catalog_sku
- `20260922_p1_auth_wallet` — users / sessions / user_wallets / wallet_ledger / task_bills + demo seed
- `20260922_p2_jobs` — jobs 表 + user/status 索引
