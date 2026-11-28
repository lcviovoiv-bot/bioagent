# 20261128 连接器凭据（新建表）

对应 `prisma/sql/20261128_connector_credential_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 为什么是新表而不是给 `ConnectorState` 加列

`ConnectorState` 是 UI 状态（`enabled`/`connected`/`accountLabel`），每次读设置页
都会整表回传给前端。令牌放进它，任何一次设置页读取都会把密文带出来。新表让
「读状态」与「读凭据」是两条路径，凭据只在真正要发请求时才解封。

## 表

```sql
ConnectorCredential(id, userId, connectorKey, sealedJson, expiresAt, createdAt, updatedAt)
  UNIQUE(userId, connectorKey)
  FOREIGN KEY userId -> User(id) ON DELETE CASCADE
```

- 一行 = 一个用户对**一个** connector key 的凭据。`connectorKey` 与
  `ConnectorState.connectorKey` 同域（内置 key 或 `custom:<id>`）。
- `sealedJson` 是 `sealSecret()` 产出的 AES-256-GCM 密文（key 来自
  `BIOMNI_SETTINGS_SECRET`），内含 access token、refresh token、过期时间与
  OAuth 动态客户端注册结果。
- `expiresAt` 单独成列只用于判断「是否过期」，不参与授权决策；解封失败
  （密钥轮换）一律按「未连接」处理，不抛错。
- 断连 = 删行。没有 `connected=false` 的中间态：有凭据才算连上。

## 产线应用

```bash
sudo -u biomni sqlite3 /opt/biomni/data/dev.db < prisma/sql/20261128_connector_credential_create.sql
```

先发版再跑迁移（`BIOMNI_SKIP_DB_PUSH=1`，迁移不自动）。
