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

## 迁移

- `20260922_p0_init` — schema_migrations + catalog_sku
- `20260922_p1_auth_wallet` — users / sessions / user_wallets / wallet_ledger / task_bills + demo seed
- `20260922_p2_jobs` — jobs 表 + user/status 索引
