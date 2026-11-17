-- Rename the pipeline / billing id biogenius-v1 -> biomni-v1 in stored rows.
--
-- The id carries two roles that share one string: pipeline routing key
-- (PIPELINES[].id in src/lib/pipelines/catalog.ts) and billing SKU id
-- (control/internal/catalog/skus.json, priceFen 800). Both moved in the same
-- commit, so every stored row still naming the old id has to move with them.
--
-- READ THIS BEFORE APPLYING
-- Drain in-flight runs first. AgentRun.inputHash and
-- AgentPlanRevision.inputHash are digests over the plan, and the plan embeds
-- pipelineId (src/lib/agent/runtime/store.ts). Approval recomputes the digest
-- and returns 409 plan_inputs_changed when it no longer matches
-- (src/app/api/agent-runs/[id]/plans/[revision]/approve/route.ts). Rewriting
-- planJson below makes the stored digest stale, so a run parked in
-- waiting_for_approval across this migration fails closed. Let them settle or
-- cancel them, then apply.
--
-- Idempotent: every statement is a no-op once the old value is gone.
-- SQLite. Apply with:
--   sqlite3 "$DATABASE_URL" < prisma/sql/20261117_rename_pipeline_biomni_v1.sql
-- Rollback: rerun with the two literals swapped.

BEGIN;

-- Typed pipelineId columns.
UPDATE "Job"           SET "pipelineId" = 'biomni-v1' WHERE "pipelineId" = 'biogenius-v1';
UPDATE "ParamTune"     SET "pipelineId" = 'biomni-v1' WHERE "pipelineId" = 'biogenius-v1';
UPDATE "MemoryEpisode" SET "pipelineId" = 'biomni-v1' WHERE "pipelineId" = 'biogenius-v1';

-- Plan revisions embed the whole plan. Match the serialized key only, so a goal
-- string that happens to mention the id is left alone.
UPDATE "AgentPlanRevision"
   SET "planJson" = REPLACE("planJson", '"pipelineId":"biogenius-v1"', '"pipelineId":"biomni-v1"')
 WHERE "planJson" LIKE '%"pipelineId":"biogenius-v1"%';

-- Same, for a writer that pretty-printed the JSON with a space after the colon.
UPDATE "AgentPlanRevision"
   SET "planJson" = REPLACE("planJson", '"pipelineId": "biogenius-v1"', '"pipelineId": "biomni-v1"')
 WHERE "planJson" LIKE '%"pipelineId": "biogenius-v1"%';

COMMIT;

-- AnalysisPlan was dropped in S4. On a database that still has the table, run
-- this separately, because referencing a missing table aborts the script:
-- UPDATE "AnalysisPlan" SET "pipelineId" = 'biomni-v1' WHERE "pipelineId" = 'biogenius-v1';

-- Verify. Every count must be 0.
-- SELECT 'Job' AS t, count(*) AS n FROM "Job"               WHERE "pipelineId" = 'biogenius-v1'
-- UNION ALL SELECT 'ParamTune',          count(*) FROM "ParamTune"       WHERE "pipelineId" = 'biogenius-v1'
-- UNION ALL SELECT 'MemoryEpisode',      count(*) FROM "MemoryEpisode"   WHERE "pipelineId" = 'biogenius-v1'
-- UNION ALL SELECT 'AgentPlanRevision',  count(*) FROM "AgentPlanRevision" WHERE "planJson" LIKE '%biogenius-v1%';
