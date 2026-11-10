/**
 * Copy legacy rows into the Phylo entity tables.
 *
 * Dry-run is the default. Nothing is written unless `--apply` is present.
 * The script refuses a DATABASE_URL under /opt/biogenius unless
 * `--allow-production-path` is set, and it never deletes legacy rows.
 *
 *   npx tsx scripts/biomni-schema-backfill.ts
 *   npx tsx scripts/biomni-schema-backfill.ts --apply
 *   npx tsx scripts/biomni-schema-backfill.ts --apply --allow-production-path
 */

import { PrismaClient } from "@prisma/client";

import { assertBackfillTarget, runBackfill } from "@/lib/biomni/backfill";

const apply = process.argv.includes("--apply");
const allowProductionPath = process.argv.includes("--allow-production-path");
const databaseUrl = process.env.DATABASE_URL || "";

async function main(): Promise<void> {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("DATABASE_URL must be a sqlite file: URL. This script does not target another engine.");
  }
  assertBackfillTarget(databaseUrl, allowProductionPath);
  const db = new PrismaClient();
  try {
    const report = await runBackfill(db, apply);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "backfill failed";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
