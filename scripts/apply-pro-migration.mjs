/**
 * Apply the additive Pro subscription schema to the SQLite database.
 *
 * Production runs with BIOGENIUS_SKIP_DB_PUSH=1, so DDL is applied separately.
 * Every step is idempotent and no existing column or row is rewritten.
 *
 *   node scripts/apply-pro-migration.mjs [--db <path>]
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sqlPath = join(here, "..", "prisma", "sql", "20261110_pro_subscription.sql");

const prisma = new PrismaClient();
try {
  const columns = await prisma.$queryRawUnsafe('PRAGMA table_info("Job")');
  if (!columns.some((column) => column.name === "priority")) {
    await prisma.$executeRawUnsafe('ALTER TABLE "Job" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0');
    console.log("added Job.priority");
  } else {
    console.log("Job.priority already present");
  }

  const statements = readFileSync(sqlPath, "utf8")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) {
    await prisma.$executeRawUnsafe(statement);
  }
  console.log(`applied ${statements.length} Pro subscription statements`);
} finally {
  await prisma.$disconnect();
}
