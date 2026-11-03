# PostgreSQL 迁移/备份/恢复/回滚演练（2026-10-30）

## 环境

- 一次性 Docker 容器：`postgres:16-alpine`
- PostgreSQL：`16.15`
- 端口：`127.0.0.1:55432`
- 数据库：`biogenius`
- 控制面二进制：`biogeniusd`（Go，`control/cmd/biogeniusd`，从 `710b2891` 构建）

## 1. 迁移

```text
biogeniusd migrate
migrate ok
```

生成 9 张表：

- `catalog_sku`
- `jobs`
- `plan_confirms`
- `schema_migrations`
- `sessions`
- `task_bills`
- `user_wallets`
- `users`
- `wallet_ledger`

`biogeniusd migrate` 连续执行两次均成功；用户/迁移行数不变：

```text
users=2
schema_migrations=6
```

## 2. 种子数据

```text
users: u_drill
user_wallets: u_drill available=10000 frozen=250
jobs: j_drill status=queued
```

## 3. 备份

```text
pg_dump -Fc  -> biogenius.drill.dump (16,584 bytes)
pg_dump -Fp  -> biogenius.drill.sql  (12,327 bytes)
```

SHA-256：

```text
de5964e9f2523cc9fa6baf403e24fa175d8203ca1f66b71cfe64214c7acf293a  biogenius.drill.dump
b87d111b12c4920e711a452efb830545726638fda1ed8990459c5955b8efdb60  biogenius.drill.sql
```

## 4. 恢复到独立库

```text
createdb biogenius_restore
pg_restore -d biogenius_restore biogenius.drill.dump
```

恢复后：

```text
users=2
jobs=1
u_drill.available=10000
u_drill.frozen=250
```

## 5. 回滚/再恢复

```text
dropdb biogenius_rollback
createdb biogenius_rollback
pg_restore -d biogenius_rollback biogenius.drill.dump
```

恢复耗时：**0.46 秒**。

恢复后：

```text
users=2
jobs=1
u_drill.available=10000
u_drill.frozen=250
schema_migrations=6
```

## 6. 结论

- 真实 PostgreSQL 16.15 上完成了迁移、备份、恢复到独立库、回滚/再恢复。
- 迁移是幂等的（连续两次 `migrate ok`，行数不变）。
- 备份文件包含用户、钱包、作业和迁移版本。

## 7. 边界

这是**一次性本地 Docker 容器**的演练，不是生产 HA：

- 没有 WAL 归档/PITR
- 没有生产网络、权限、TLS、备份存储
- 没有应用层请求在备份期间的并发写入
- 不证明生产 RPO/RTO，也不替代正式变更窗口
- 不改变 T29 的 `not_adjudicated` 状态

证据文件：

- `biogenius-postgres-drill.dump`
- `biogenius-postgres-drill.sql`
