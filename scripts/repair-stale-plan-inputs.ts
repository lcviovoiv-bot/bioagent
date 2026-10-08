/**
 * Repair AnalysisPlan rows whose inputFileIds point at ProjectFile rows that
 * were deleted — indexOutputs used to recreate a job's output rows with new
 * ids on every re-index — or that belong to another project. Files that would
 * stage to the same name are collapsed (Plot Agent keeps one table and
 * prefers a DEG/volcano file). Output files are re-resolved by relPath, which
 * already encodes `{jobId}/out/{relative name}`.
 *
 * Idempotent. Confirmed / confirming plans are skipped (they are a record of
 * a submit that already happened). Draft and locked plans are updated in place
 * so the user does not have to re-draft.
 *
 *   npx tsx scripts/repair-stale-plan-inputs.ts --dry-run
 *   npx tsx scripts/repair-stale-plan-inputs.ts --apply
 *
 * Default is a dry run. `--dry-run` is accepted explicitly. `--apply` writes.
 * If both are passed, the run stays a dry run.
 *
 * Production is SQLite via Prisma (`DATABASE_URL=file:./dev.db`, path relative
 * to `prisma/`). Inspect affected plans before applying:
 *
 *   SELECT id, pipelineId, status,
 *          json_extract(paramsJson, '$.inputFileIds') AS inputFileIds
 *   FROM AnalysisPlan
 *   WHERE status IN ('draft', 'locked')
 *     AND paramsJson LIKE '%inputFileIds%';
 *
 * Do not rewrite `paramsJson` by hand in SQL. Rebinding has to drop ids that
 * are not in the same project, match replacement rows by relPath, and collapse
 * stage-name collisions. This script is the repair.
 */
import { prisma } from "../src/lib/db";
import { repairStalePlanInputs } from "../src/lib/plan/input-binding";

async function main() {
  const apply = process.argv.includes("--apply") && !process.argv.includes("--dry-run");
  const rows = await repairStalePlanInputs({ apply });
  const updates = rows.filter((row) => row.action === "update");
  console.log(apply ? "apply" : "dry-run");
  for (const row of rows) {
    if (row.action === "skip") continue;
    if (row.action === "unchanged") continue;
    console.log(
      [
        row.action,
        row.id,
        row.pipelineId,
        row.status,
        `dropped=${row.dropped}`,
        `rebound=${row.rebound}`,
        `collapsed=${row.collapsed}`,
        row.notice || "(stable path backfill)",
      ].join("\t"),
    );
  }
  console.log(`plans=${rows.length} updates=${updates.length} skipped=${rows.filter((row) => row.action === "skip").length}`);
  if (!apply && updates.length) {
    console.log("No rows written. Re-run with --apply to persist.");
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
