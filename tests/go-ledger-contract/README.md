# Go↔TS 账本冻结/结算/forfeit 契约（go-ledger-contract）

本目录是 Go 控制面（`control/internal/billing`）与 Next.js 侧（`src/lib/billing`）之间的
**黑盒 HTTP 契约测试**。它编译并启动真实 `biomnid` 二进制，对着同一份隔离 PostgreSQL
实例断言 TS 代理（`callControl`）所依赖的响应合同。它不 import 任何 `control/internal`
包——测的是真实网络边界。

## 运行

```bash
# 本机（Windows）：Go 与 PostgreSQL-17 便携版放在构建机的工作根目录 <TOOLS> 下
export GOROOT="$TOOLS/Go/go"
export PATH="$TOOLS/Go/go/bin:$PATH"
python scripts/ci-owned-postgres.py \
  --pg-bin "$TOOLS/PostgreSQL-17/pgsql/bin" \
  --cwd tests/go-ledger-contract -- \
  go test -count=1 -v ./...
```

- `<TOOLS>` 是构建机上放便携工具的目录（Go、PostgreSQL 的 `bin` 都在它下面），按机器情况替换。
- `ci-owned-postgres.py` 会 `initdb` 一个 throwaway 集群并绑定 `DATABASE_URL`、
  `BIOMNI_GO_TEST_DATABASE_URL`、`WB4R_TEST_DATABASE_URL`、`LISTEN_ADDR` 到同一实例，
  测试结束时即使失败也会 `pg_ctl stop` 并清理数据目录。
- 缺 `BIOMNI_GO_TEST_DATABASE_URL`（或 `DATABASE_URL`）时测试 **skip**，绝不回退到
  开发库/生产库；非 loopback 的 URL 直接 `t.Fatalf` 拒绝。
- 可用 `BIOMNID_BIN` 指向预编译的 `biomnid.exe` 跳过每次 `go build`。

## 契约要点（由本目录 `contract_test.go` + `control/internal/billing` 双重覆盖）

| # | 端点 | 请求 | 响应 |
|---|------|------|------|
| 1 | `POST /v1/wallet/freeze` | session cookie + `{jobId, pipelinePriceFen, cpus, timeSec, tokenEstimateFen}` | `200 {id, frozenFen, status:"running", ...}` |
| 2 | 同上（同 jobId + 同 estimate 重放） | 同上 | `200`，**返回原始 bill id**（幂等，不二次移动钱包/ledger） |
| 3 | 同上（金额不符重放） | 改 `pipelinePriceFen` | `409 {"error":"freeze replay mismatch"}` |
| 4 | 同上（同金额不同请求重放） | 改 `cpus` 但 frozen 不变 | `409 {"error":"freeze replay mismatch"}` |
| 5 | 同上（已关闭票据重放） | settle 后重放 | `409 {"error":"bill not running"}` |
| 6 | `POST /v1/internal/wallet/settle` | service token + `{jobId, actualFen}` | `200`，重复调用幂等 |
| 7 | `POST /v1/internal/wallet/forfeit` | service token + `{jobId, actualFen}` | `200`，重复调用幂等 |
| 8 | `POST /v1/wallet/freeze`（无/伪造 cookie） | 无 session 行 | `401`（真实 session 行，非万能 cookie） |

## 请求指纹（freezeRequestNote）

`billing.freezeRequestNote(EstimateInput)` 生成 `freeze-request:v1:<sha256>`，对
`pipelinePriceFen`、`cpus`、`timeSec`、`tokenEstimateFen` 四个字段的规范化 JSON 做确定性
哈希，存进 `task_bills.note`（复用现有列，无 schema 迁移）。重放时先按 `job_id` 唯一约束
`INSERT ... ON CONFLICT DO NOTHING` 仲裁，输家 `SELECT ... FOR UPDATE` 读回原票据，并校验
**同 owner + 同 frozen + status=running + note 指纹一致**才返回原票据；任一不符即
`409 freeze replay mismatch`。`FreezeAmount`（plan-confirm 路径）保持 wallet-first，不在
此指纹体系内——它靠 `plan_confirms` 行锁串行化，且余额不足时**不落票据**（无 ghost bill）。

## 权威事务证据（同库真并发）

黑盒契约测试之外，事务交错的真实证据在 `control/internal/billing/freeze_interleave_test.go`
（真实 pgx pool × 真实 HTTP handler）：并发首次冻结、重放 vs settle/forfeit 交错、跨 owner
并发、同金额不同请求、断连接回包丢失，全部断言钱包金额守恒与 bill/ledger 精确行数。
