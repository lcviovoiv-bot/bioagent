# 20261124 工作区类型与组织开关（可加列）

对应 `prisma/sql/20261124_workspace_config_additive.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 自动发现并执行（幂等）。

## 加了什么

| 列 | 默认值 | 含义 |
| --- | --- | --- |
| `Organization.type` | `'team'` | `personal \| team \| enterprise`；本表行只由「创建团队」产生，没有行 = 个人工作区 |
| `Organization.settingsJson` | `'{}'` | 组织级开关；当前只有 `only_admins_can_share_projects_with_workspace` |
| `Project.workspaceAccess` | `''` | `''` = Only people invited，`viewer` = Everyone Viewer，`editor` = Everyone Editor |

`type` 的默认值只能是 `'team'`：既有行都是团队，默认 `'personal'` 会把它们一次性降级成
「分享不可用」，而这是不可逆的语义变化（代码按 `type` 判 403）。

## 执行

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

生产走 `BIOMNI_SKIP_DB_PUSH=1`，**先发版再跑迁移**。脚本逐条 `ADD COLUMN`，跑前跑后
比对行数，行数变了就 die；列已存在则打印 `ok` 跳过。

## 回滚

不需要 DDL 回滚：三列都有常量默认值，旧代码不读它们。真要退，把 `type` 改回 `'team'`、
`workspaceAccess` 清空即可让分享面回到「仅受邀」。
