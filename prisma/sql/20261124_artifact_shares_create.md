# 20261124 逐文件分享表（新建）

对应迁移：`prisma/sql/20261124_artifact_shares_create.sql`

## 迁移会做什么

只建两张表 + 索引，不触碰既有表：

| 对象 | 用途 |
| --- | --- |
| `ArtifactShare` | 分享主体：`kind`（`session_result` / `project_file` / `project_upload`）、`audience`（`people` / `workspace`）、`granteeUserIds`（JSON 数组）、`sharedByUserId`、`state`（`available` / `revoked`）、`revokedAt` |
| `ArtifactShareFile` | 分享里的位置：`index` 是公开 URL 用的序号（对齐上游 `/files/{index}`），`fileId` 指向 `ProjectFile.id` |

索引：`(sharedByUserId, createdAt)`、`(kind, createdAt)`、唯一 `(shareId, index)`、`(fileId)`。

## 为什么四态只存两个

上游四态是 `available | gone | revoked | not_shared_with_viewer`。只有前两个里的
`available` 与 `revoked` 是**持久事实**；`gone`（行在、字节没了）与
`not_shared_with_viewer`（不是授权查看者）是**读时派生**。把它们存成列就得在每次删文件、
每次改授权时回写，迟早与真实状态漂移。派生逻辑在
`src/lib/shares/artifact-share.ts::readArtifactShare`。

## 应用方式

生产是 `BIOMNI_SKIP_DB_PUSH=1` 的自定义迁移模式，`prisma db push` 不会执行：

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

`ensure-sqlite-additive.sh` 会自动发现并执行 `prisma/sql/*_create.sql`（只接受
`CREATE ... IF NOT EXISTS` 形态，幂等）。

## 校验

```sql
SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ArtifactShare','ArtifactShareFile');
SELECT COUNT(*) FROM pragma_table_info('ArtifactShare');   -- 9
SELECT COUNT(*) FROM pragma_table_info('ArtifactShareFile'); -- 4
PRAGMA foreign_key_check;   -- 无输出
```

## 与会话分享的关系

`ShareLink`（会话级分享）**不动**。上游也是两条通道并存：`TaskShareButton` 分享整段会话，
`artifact-shares` 分享单个文件/结果集，互不替代。
