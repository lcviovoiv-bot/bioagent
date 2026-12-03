# 20261124 项目成员表（新建）

对应 `prisma/sql/20261124_project_members_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 表

```sql
ProjectMember(id, projectId, userId, role, createdAt)
  UNIQUE(projectId, userId)
  FOREIGN KEY projectId -> Project(id) ON DELETE CASCADE
```

`role` 只有 `viewer` / `editor`。**归属人不在这张表里**：`Project.userId` 是 owner
的唯一事实，成员表重复建 owner 行会让「谁是归属人」出现两个答案。

## 为什么需要

上游 `GET/PUT/DELETE /v2/projects/{id}/members` 与 `workspace-access` 是项目协作的
基础面；我方此前 `Project` 只有 `userId`，`project: { userId }` 这类归属判定全仓近百处。
本表落地后，判定收敛到 `src/lib/projects/access.ts::resolveProjectAccess()`
（owner → 成员 → 工作区可见），逐面替换而不是一次大改。

## 执行

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

新库由 `prisma db push` 直接建表；生产库（`BIOMNI_SKIP_DB_PUSH=1`）走上面的脚本。

## 回滚

成员是用户数据，不建议 DROP。真要退就停用成员面（路由 404），表留着；
删项目会自动级联清掉成员行。
