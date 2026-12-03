# 发版记录 · ef41a0ea（2026-11-25）

## 版本三元组

| 项 | 值 |
|---|---|
| VERSION（full sha） | `ef41a0eae8c70353408a96cfc2dc65dc048a28c5` |
| BUILD_ID | `ef41a0ea` |
| NEXT（`.next/BUILD_ID`） | `vdEb1O-zrlN0GwkdJ9cgf` |
| PREV（回滚锚点） | `8430b020` / `e3eNf0YFqlPenKF3YJ2qb` |
| 服务 | `biomni` — `active`，`NRestarts=0` |

## 本波内容（8430b020 → ef41a0ea，37 文件 / +2151 / −91，删除集 0）

| 提交 | 内容 |
|---|---|
| `56a3839e` | 项目成员 + 工作区可见性 + 分享能力闸门，按上游 predicate 落地 |
| `4fa79bee` | 结果行溯源到产出消息；`execution_trace*.ipynb` 按上游规则不进列表 |
| `804ac63c` | 文件下载路由按项目角色判权限，成员不再被「第一段必须是本人」挡住 |
| `ef41a0ea` | **任务页首帧就带技能标签**（本波唯一由本次任务引入的改动） |

## 迁移（两件，都随本波落地）

`prod-apply.sh` → `ensure-sqlite-additive.sh`，在停服窗口内、新代码启用前执行：

- 列（`*_additive.sql`）：`Organization.type`（默认 `'team'`）、`Organization.settingsJson`（`'{}'`）、`Project.workspaceAccess`（`''`）
- 表（`*_create.sql`）：`ProjectMember` + `ProjectMember_projectId_userId_key`（unique）+ `ProjectMember_userId_idx`

产机实测（APPLY 后）：

```
PRAGMA integrity_check            -> ok
pragma_table_info('ProjectMember') -> id|projectId|userId|role|createdAt
indexes                           -> sqlite_autoindex / _projectId_userId_key / _userId_idx
Organization                      -> id|name|slug|ownerUserId|status|createdAt|type|settingsJson
Project                           -> ...|workspaceAccess
行数（Conversation|Organization|Project） -> 330|2|23
```

**为什么迁移必须先于新代码**：`resolveProjectAccess` 被项目详情、文件下载、会话读取、归档、溯源五处同步调用。缺列不是「新接口不能用」，而是这几条既有链路一起 500。

发版前在产线库副本上预演过（`E:/tmp/qa-migrate`）：16/16 断言通过；连跑两遍幂等（第二遍全部 `ok`，三个 create 工件 `IF NOT EXISTS` 无副作用）；在未迁移的 pristine 库上同一组断言 13 条 FAIL —— 证明检查不是恒真。全量 schema 比对 801 列 `missing = 0`。

## 验证读数（全部为实测）

| 判据 | 修复前 | 修复后 |
|---|---|---|
| 任务页 SSR HTML 含技能 slug | 0 次（51,401 B） | **2 次（51,534 B）** |
| 标签在 DOMContentLoaded 时存在 | 无（要等客户端 `/api/chat`） | **1，168 ms** |
| hydration 后仍在 | — | 1 |
| 无技能会话反向对照 | — | 不含该 slug（50,676 B） |

其余：

- `SMOKE_OK`：`/` 200、`/login` 200、VERSION/NEXT 与期望一致、`NRestarts=0`
- `GET /api/projects/{id}/members` → `200 {"members":[]}`（表建出来了，不再 500）
- `GET /api/projects/{id}/workspace-access` → `200 {"role":"","canShareWithWorkspace":true,...}`
- `GET /api/files/{id}/provenance` → `200`，`messageId` / `conversationId` / `sourceRef` 齐备；`steps:[]` 是该消息 payload 无 trace 事件的正常降级
- A1 `healthz=200`（`35.201.147.195:8443`，带 CA）
- `journalctl -u biomni` 近 8 分钟：`Cannot find module` / `PrismaClientInitializationError` **0 条**，无其他 error 样本

## 唯一的 APPLY 告警（预期内）

```
DB_CHANGED
WARN: /opt/biomni/app/prisma/dev.db 在 APPLY 期间被改动
APPLY_DONE_WITH_WARNINGS warns=1  (exit=4)
```

本波确实跑了 additive（3 列 + 1 表），库必须变。这不是 2026-11-24 那类 `readonly database (8)` —— 那次是 `tar` 解包把 `prisma/` 变成 `root:root`、应用用户建不出 `-journal`；该缺陷已修进 `prod-apply.sh`（落位后、prune/additive 前 `chown -R "$APP_USER"`），本波一次通过。

## 渲染模式变化（有意）

`/workbench/t/[id]` 从静态预渲染变为 `ƒ (Dynamic)`（构建输出可查）。原因：顶栏标签属于「当前用户的这个会话」，每请求不同。已显式 `force-dynamic` 把意图写明，避免将来被塞回静态缓存而出现 A 用户看到 B 用户标签。

## 遗留

- 6 个 `Biomni*` 模型在产线无表、建表 SQL 又不符合 `*_create.sql` 约定（既有 P3 债务，本波未处理）
- `execution_trace*.ipynb` 只是「不进列表」，上游亦无导出入口，故「执行笔记本导出」不列为缺口
- 2408 份图谱快照仍等上游按 `ASK.md` 出数
