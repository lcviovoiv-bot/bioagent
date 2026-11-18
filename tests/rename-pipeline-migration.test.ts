import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const MIGRATION = new URL("../prisma/sql/20261117_rename_pipeline_biomni_v1.sql", import.meta.url);

const OLD_ID = "biogenius-v1";
const NEW_ID = "biomni-v1";

/**
 * The old id is a stored-row match value, not a branding token. A blanket
 * legacy-token rewrite once turned every WHERE/REPLACE literal in this file
 * into the new id, silently neutering the migration: production rows would
 * have kept the old id while catalog.ts / skus.json only know the new one.
 * These assertions pin the two sides so that rewrite can never ship again.
 */
test("rename migration matches the stored old id and writes the new id", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  for (const table of ["Job", "ParamTune", "MemoryEpisode"]) {
    const row = sql.match(
      new RegExp(`UPDATE\\s+"${table}"\\s+SET\\s+"pipelineId"\\s*=\\s*'([^']+)'\\s+WHERE\\s+"pipelineId"\\s*=\\s*'([^']+)';`),
    );
    assert.ok(row, `UPDATE for ${table} not found`);
    assert.equal(row[1], NEW_ID, `${table}: SET must write the new id`);
    assert.equal(row[2], OLD_ID, `${table}: WHERE must match the stored old id`);
  }

  // planJson rewrites match the serialized key only.
  assert.ok(
    sql.includes(`REPLACE("planJson", '"pipelineId":"${OLD_ID}"', '"pipelineId":"${NEW_ID}"')`),
    "compact planJson key rewrite must match the old id",
  );
  assert.ok(
    sql.includes(`REPLACE("planJson", '"pipelineId": "${OLD_ID}"', '"pipelineId": "${NEW_ID}"')`),
    "spaced planJson key rewrite must match the old id",
  );

  // Corruption signature: a WHERE that matches the new id cannot move old rows.
  assert.ok(
    !sql.includes(`WHERE "pipelineId" = '${NEW_ID}'`),
    "WHERE clauses must never target the new id (that is the no-op rewrite)",
  );
});

test("rename migration moves stored rows and leaves foreign ids alone", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE "Job" ("id" TEXT NOT NULL PRIMARY KEY, "pipelineId" TEXT NOT NULL);
    CREATE TABLE "ParamTune" ("id" TEXT NOT NULL PRIMARY KEY, "pipelineId" TEXT NOT NULL);
    CREATE TABLE "MemoryEpisode" ("id" TEXT NOT NULL PRIMARY KEY, "pipelineId" TEXT NOT NULL);
    CREATE TABLE "AgentPlanRevision" ("id" TEXT NOT NULL PRIMARY KEY, "planJson" TEXT NOT NULL);
    INSERT INTO "Job" VALUES ('j-old', '${OLD_ID}'), ('j-keep', 'bulk-rnaseq-v1');
    INSERT INTO "ParamTune" VALUES ('p-old', '${OLD_ID}');
    INSERT INTO "MemoryEpisode" VALUES ('m-old', '${OLD_ID}'), ('m-keep', 'scrna-seq-v1');
    INSERT INTO "AgentPlanRevision" VALUES
      ('r-compact', '{"pipelineId":"${OLD_ID}","goal":"run it"}'),
      ('r-spaced',  '{"pipelineId": "${OLD_ID}", "goal": "run it"}'),
      ('r-goal',    '{"pipelineId":"bulk-rnaseq-v1","goal":"compare against ${OLD_ID} archives"}');
  `);

  const sql = readFileSync(MIGRATION, "utf8");
  db.exec(sql);
  // Idempotent: a second application must be a no-op.
  db.exec(sql);

  const one = (query: string): unknown => {
    const rows = db.prepare(query).all() as { v: unknown }[];
    assert.equal(rows.length, 1, query);
    return rows[0].v;
  };

  assert.equal(one(`SELECT "pipelineId" AS v FROM "Job" WHERE "id"='j-old'`), NEW_ID);
  assert.equal(one(`SELECT "pipelineId" AS v FROM "Job" WHERE "id"='j-keep'`), "bulk-rnaseq-v1");
  assert.equal(one(`SELECT "pipelineId" AS v FROM "ParamTune" WHERE "id"='p-old'`), NEW_ID);
  assert.equal(one(`SELECT "pipelineId" AS v FROM "MemoryEpisode" WHERE "id"='m-old'`), NEW_ID);
  assert.equal(one(`SELECT "pipelineId" AS v FROM "MemoryEpisode" WHERE "id"='m-keep'`), "scrna-seq-v1");

  assert.equal(
    one(`SELECT "planJson" AS v FROM "AgentPlanRevision" WHERE "id"='r-compact'`),
    `{"pipelineId":"${NEW_ID}","goal":"run it"}`,
  );
  assert.equal(
    one(`SELECT "planJson" AS v FROM "AgentPlanRevision" WHERE "id"='r-spaced'`),
    `{"pipelineId": "${NEW_ID}", "goal": "run it"}`,
  );
  // A goal string that merely mentions the old id must not be rewritten.
  assert.equal(
    one(`SELECT "planJson" AS v FROM "AgentPlanRevision" WHERE "id"='r-goal'`),
    `{"pipelineId":"bulk-rnaseq-v1","goal":"compare against ${OLD_ID} archives"}`,
  );

  db.close();
});
