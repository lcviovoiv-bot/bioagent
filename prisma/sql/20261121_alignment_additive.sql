-- 20261121 双站对齐（P0）可加列迁移。
-- 只做 additive：不建表、不删列、不重建表。由
-- `deploy/tencent-cloud/ensure-sqlite-additive.sh` 逐行解析执行（幂等）。
-- 新表见 20261121_skill_catalog_create.sql。
--
-- 背景：
--  * ProjectFile.byteFidelity 让"写原字节"切换后仍能识别历史上被清洗过的行；
--  * ProjectFile.profileJson 让同一文件只有一份体检结论（读路径 lazy 回填）；
--  * ProjectFile.sourceRef 记录产物出处（agent-artifact / kernel-turn）；
--  * AgentRun.failureStage / Job.failureStage 把失败落到四值阶段枚举；
--  * AgentRun.manifestJson 承载 RunManifestV1（正文—文件—复算三方一致的契约）；
--  * UserPreference 的五个个性化列让"计算语言/图像格式/主题"能整行读写。

-- column ProjectFile.byteFidelity
ALTER TABLE "ProjectFile" ADD COLUMN "byteFidelity" TEXT NOT NULL DEFAULT '';

-- column ProjectFile.profileJson
ALTER TABLE "ProjectFile" ADD COLUMN "profileJson" TEXT NOT NULL DEFAULT '';

-- column ProjectFile.sourceRef
ALTER TABLE "ProjectFile" ADD COLUMN "sourceRef" TEXT NOT NULL DEFAULT '';

-- column AgentRun.failureStage
ALTER TABLE "AgentRun" ADD COLUMN "failureStage" TEXT;

-- column AgentRun.manifestJson
ALTER TABLE "AgentRun" ADD COLUMN "manifestJson" TEXT NOT NULL DEFAULT '{}';

-- column Job.failureStage
ALTER TABLE "Job" ADD COLUMN "failureStage" TEXT NOT NULL DEFAULT '';

-- column UserPreference.codeLang
ALTER TABLE "UserPreference" ADD COLUMN "codeLang" TEXT NOT NULL DEFAULT 'any';

-- column UserPreference.imageFormat
ALTER TABLE "UserPreference" ADD COLUMN "imageFormat" TEXT NOT NULL DEFAULT 'any';

-- column UserPreference.theme
ALTER TABLE "UserPreference" ADD COLUMN "theme" TEXT NOT NULL DEFAULT 'classic';

-- column UserPreference.instructionsJson
ALTER TABLE "UserPreference" ADD COLUMN "instructionsJson" TEXT NOT NULL DEFAULT '[]';

-- column UserPreference.reuseLast
ALTER TABLE "UserPreference" ADD COLUMN "reuseLast" BOOLEAN NOT NULL DEFAULT 0;

-- column UserPreference.autoReview
ALTER TABLE "UserPreference" ADD COLUMN "autoReview" BOOLEAN NOT NULL DEFAULT 1;

-- column UserPreference.subAgents
ALTER TABLE "UserPreference" ADD COLUMN "subAgents" BOOLEAN NOT NULL DEFAULT 1;
