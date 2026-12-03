-- 20261124 工作区类型与组织开关（可加列，不建表、不删列、不重建）。
-- 由 `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等）。
--
-- 背景（上游登录态实证 docs/biomni-parity/DEEP-DIVE-20261124-auth-session.md §5）：
--   * 逐文件分享与项目邀请的前端 predicate 是
--     `feature_flags.enable_team_sharing === true && (org.type === "team" || org.type === "enterprise")`；
--     个人工作区（无 Organization 行）接口直接 403 `... is not enabled for this workspace`。
--   * 组织设置 `only_admins_can_share_projects_with_workspace` 存在 `PUT /v2/organizations/{id} {settings}`。
--   * 项目侧可见性是三态：`Only people invited`（空）/ `Everyone Viewer` / `Everyone Editor`。
--
-- `Organization.type` 默认 'team'：本表的行由「创建团队」产生，个人工作区根本没有行。
-- 默认 'personal' 会把既有团队一次性降级成不可分享。

-- column Organization.type
ALTER TABLE "Organization" ADD COLUMN "type" TEXT NOT NULL DEFAULT 'team';

-- column Organization.settingsJson
ALTER TABLE "Organization" ADD COLUMN "settingsJson" TEXT NOT NULL DEFAULT '{}';

-- column Project.workspaceAccess
ALTER TABLE "Project" ADD COLUMN "workspaceAccess" TEXT NOT NULL DEFAULT '';
