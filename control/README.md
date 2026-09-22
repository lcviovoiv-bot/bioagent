# BioGenius 控制面（Go）

`biogeniusd` 是工作台旁边的控制面骨架：会话、钱包预冻结 / 结算、Mock HPC 作业，以及 `bgctl`。它**不**替换 Next.js（`:43127`）或 Python 网关（`:43128`），默认也不连 Postgres。

## 运行

需要 Go 1.23 或更新版本。

```bash
cd control
go run ./cmd/biogeniusd serve
```

默认监听 `:18080`（`CONTROL_ADDR` 或 `--addr` 可改）。

演示账号（只存在于这个进程的内存里）：

- 手机号 `13800000000`
- 密码 `demo1234`
- 钱包 200 积分（20000 fen）

工作台演示号仍是 `13800138000`，两者不是同一个库。

```bash
go run ./cmd/bgctl login --phone 13800000000 --password demo1234
go run ./cmd/bgctl wallet
go run ./cmd/bgctl jobs submit --pipeline plot-agent-v1
go run ./cmd/bgctl jobs sync <job-id>
```

口令也可以放在 `BGCTL_PASSWORD`，避免写进 shell 历史。登录后的 token 在 `~/.biogenius/bgctl.json`（权限 `0600`），与现有 `~/.biogenius/config.json` 分开。

`biogeniusd worker` 对已保存的会话（或演示号）把 `running` 的 mock 作业同步到完成。`biogeniusd migrate` 在未设置 `CONTROL_DATABASE_URL` 时直接退出 0；设成 `postgres://` 或 `postgresql://` 时应用 `deploy/schema.sql`。

## 行为

- 会话只存 SHA-256。请求可带 `Authorization: Bearer`、`X-Auth-Token` 或 cookie `zs_session`。空 token **不会**落到演示用户。`X-User-Id` 与会话不一致则 401。
- 冻结用条件扣减：余额不够则不写账单、不改钱包。
- 结算只从冻结额里扣 `min(实际, 冻结)`，溢出不扣可用余额。重复结算不写第二条 `settle`。
- 熔断（`forfeit`）把剩余冻结退回可用，不会把可用余额打成 0。
- Mock 适配器的外部 id 形如 `mock-<jobId>`。天河在这个骨架里只返回「HIS 账号未开通」，响应里没有 `yh-` id。
- 目录是三条例目：`plot-agent-v1` 40 fen、`bulk-rnaseq-v1` 600 fen、`biogenius-v1` 800 fen。契约见 `api/openapi.yaml`。

## 测试

```bash
cd control
go test ./...
```

没有 Postgres 时，`internal/store/postgres` 里需要数据库的用例会 `Skip`。内存里的鉴权、钱包和作业测试不依赖数据库。
