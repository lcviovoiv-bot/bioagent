-- 20261202 项目设置三块（Project settings: context / custom instructions / auto attached skills）。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等）。
--
-- 背景：
--  * 上游 Settings → Projects 点进项目后是三块配置（docs.biomni.phylo.bio/features/projects
--    「Project settings」）：Project context、Custom instructions（有序）、Auto attached
--    Skills（有序）。这三块在建任务时被快照，只影响新任务。
--  * 我方 Project 原先只有 name/description/species/genomeBuild/workspaceAccess，没有存储位，
--    所以设置页只能列项目名，点进去落到「分享」页。
--
-- 列的形态与 Prisma 的 String 映射一致：NOT NULL + 默认值，历史行不需要回填。
--  * context           —— 空串表示没写过（不是 null，避免列表副标题两套分支）。
--  * customInstructions —— '[]' 表示空列表；元素是字符串（保序）。
--  * autoSkillSlugs     —— '[]' 表示空列表；元素是 Skill.slug（保序）。

-- column Project.context
ALTER TABLE "Project" ADD COLUMN "context" TEXT NOT NULL DEFAULT '';

-- column Project.customInstructions
ALTER TABLE "Project" ADD COLUMN "customInstructions" TEXT NOT NULL DEFAULT '[]';

-- column Project.autoSkillSlugs
ALTER TABLE "Project" ADD COLUMN "autoSkillSlugs" TEXT NOT NULL DEFAULT '[]';
