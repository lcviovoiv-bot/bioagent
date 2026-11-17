import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { planReferenceField } from "../src/lib/plan/species";
import {
  ADDITIVE_SQLITE_SQL,
  applyAdditiveSqliteColumns,
  ensureAdditiveSqliteColumns,
  parseAdditiveSqliteSql,
  type SqliteExecutor,
} from "../src/lib/sqlite-additive";

const root = mkdtempSync(join(tmpdir(), "sqlite-additive-"));
const script = join(process.cwd(), "deploy/tencent-cloud/ensure-sqlite-additive.sh");
const bash =
  process.env.BIOGENIUS_TEST_BASH ??
  (process.platform === "win32"
    ? [
        join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
        join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
      ].find(existsSync) ?? "bash"
    : "bash");

/**
 * A Windows runner without Git Bash only has the WSL stub (which fails with
 * REGDB_E_CLASSNOTREG). The reviewed shell script is exercised on Linux CI;
 * the node:sqlite cases below still cover the same SQL locally.
 */
const bashAvailable = process.platform !== "win32" || existsSync(bash);

after(() => {
  rmSync(root, { recursive: true, force: true });
});

function openLegacyDb(name: string): { path: string; db: DatabaseSync } {
  const path = join(root, name);
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE "AnalysisPlan" (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      pipelineId TEXT NOT NULL,
      paramsJson TEXT NOT NULL DEFAULT '{}',
      note TEXT NOT NULL DEFAULT ''
    );
    INSERT INTO "AnalysisPlan" (id, userId, pipelineId, paramsJson, note)
    VALUES ('plan_old', 'user_1', 'bulk-rnaseq-fastq-v1', '{"species":"mouse"}', 'keep-me');
  `);
  return { path, db };
}

function executor(db: DatabaseSync): SqliteExecutor {
  return {
    async query(sql: string) {
      return db.prepare(sql).all();
    },
    async execute(sql: string) {
      db.exec(sql);
    },
  };
}

function bashPath(path: string): string {
  if (process.platform !== "win32") return path;
  const drivePath = /^([a-z]):[\\/](.*)$/i.exec(path);
  return drivePath ? `/${drivePath[1]?.toLowerCase()}/${drivePath[2]?.replaceAll("\\", "/")}` : path;
}

describe("AnalysisPlan.species additive sqlite", () => {
  it("keeps the SQL file identical to the built-in statement list", () => {
    const disk = readFileSync("prisma/sql/20261009_analysis_plan_species.sql", "utf8");
    assert.equal(disk.trim(), ADDITIVE_SQLITE_SQL.trim());
    const columns = parseAdditiveSqliteSql(disk);
    assert.equal(columns[0]?.table, "AnalysisPlan");
    assert.equal(columns[0]?.column, "species");
  });

  it("refuses SQL that is not a constant-default ADD COLUMN", () => {
    assert.throws(() => parseAdditiveSqliteSql('DROP TABLE "AnalysisPlan";'), /non-additive/);
    assert.throws(
      () =>
        parseAdditiveSqliteSql(
          `-- column AnalysisPlan.species\nALTER TABLE "AnalysisPlan" ADD COLUMN "species" TEXT NOT NULL DEFAULT 'x';`,
        ),
      /non-additive/,
    );
  });

  it("adds species without rewriting existing plan rows", async () => {
    const { db } = openLegacyDb("node.db");
    const first = await applyAdditiveSqliteColumns(executor(db));
    const species = first.find((row) => row.column === "species" && row.table === "AnalysisPlan");
    assert.equal(species?.action, "added");
    assert.equal(species?.rows, 1);
    assert.equal(first.find((row) => row.table === "Project")?.action, "skipped-no-table");

    const saved = db.prepare(`SELECT id, note, species, genomeBuild, paramsJson FROM "AnalysisPlan"`).get() as {
      id: string;
      note: string;
      species: string;
      genomeBuild: string;
      paramsJson: string;
    };
    assert.deepEqual(
      { id: saved.id, note: saved.note, species: saved.species, genomeBuild: saved.genomeBuild, paramsJson: saved.paramsJson },
      {
        id: "plan_old",
        note: "keep-me",
        species: "",
        genomeBuild: "",
        paramsJson: '{"species":"mouse"}',
      },
    );

    db.exec(`UPDATE "AnalysisPlan" SET species = 'human' WHERE id = 'plan_old'`);
    const second = await applyAdditiveSqliteColumns(executor(db));
    assert.equal(second.find((row) => row.column === "species")?.action, "present");
    const kept = db.prepare(`SELECT species FROM "AnalysisPlan" WHERE id = 'plan_old'`).get() as { species: string };
    assert.equal(kept.species, "human");
    db.close();
  });

  it("resolves a relative sqlite URL the way Prisma does", (t) => {
    if (!bashAvailable) {
      t.skip("bash not usable in this environment (Git Bash missing)");
      return;
    }
    const resolved = execFileSync(bash, [bashPath(script), "--resolve"], {
      env: { ...process.env, APP_DIR: "/opt/biogenius/app", DATABASE_URL: "file:./dev.db?connection_limit=1" },
      encoding: "utf8",
    }).trim();
    assert.equal(resolved, "/opt/biogenius/app/prisma/dev.db");

    const absolute = execFileSync(bash, [bashPath(script), "--resolve"], {
      env: { ...process.env, DATABASE_URL: "file:///tmp/biogenius.db" },
      encoding: "utf8",
    }).trim();
    assert.equal(absolute, "/tmp/biogenius.db");
  });

  it("applies the shell script idempotently and preserves rows", (t) => {
    if (!bashAvailable) {
      t.skip("bash not usable in this environment (Git Bash missing)");
      return;
    }
    const { path, db } = openLegacyDb("shell.db");
    db.close();
    const first = execFileSync(bash, [bashPath(script), bashPath(path)], { encoding: "utf8" });
    assert.match(first, /added AnalysisPlan\.species rows=1/);
    assert.match(first, /skip Project\.species/);

    const check = new DatabaseSync(path);
    const row = check.prepare(`SELECT COUNT(*) AS n, note, species FROM "AnalysisPlan"`).get() as {
      n: number;
      note: string;
      species: string;
    };
    assert.equal(row.n, 1);
    assert.equal(row.note, "keep-me");
    assert.equal(row.species, "");
    check.exec(`UPDATE "AnalysisPlan" SET species = 'mouse' WHERE id = 'plan_old'`);
    check.close();

    const second = execFileSync(bash, [bashPath(script), bashPath(path)], { encoding: "utf8" });
    assert.match(second, /ok AnalysisPlan\.species/);
    assert.doesNotMatch(second, /added AnalysisPlan\.species/);
    const again = new DatabaseSync(path);
    const kept = again.prepare(`SELECT species FROM "AnalysisPlan"`).get() as { species: string };
    assert.equal(kept.species, "mouse");
    again.close();
  });

  it("adds the column through Prisma on a database that already has rows", async () => {
    const path = join(root, "prisma.db");
    new DatabaseSync(path).close();
    // Prefer the local Prisma CLI over `npx`: on Windows `npx` is a `.cmd`
    // shim that CreateProcess cannot resolve by bare name (`spawnSync npx
    // ENOENT`). Invoking the installed JS entry point directly is
    // PATH-independent and cross-platform.
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
      env: { ...process.env, DATABASE_URL: `file:${path}` },
      stdio: "pipe",
    });
    const setup = new DatabaseSync(path);
    setup.exec(`
      INSERT INTO "User" (id, nickname, orgName, phone, createdAt)
      VALUES ('user_1', 'n', 'org', '13800000000', CURRENT_TIMESTAMP);
      INSERT INTO "Project" (id, userId, name, createdAt)
      VALUES ('project_1', 'user_1', '小鼠 RNA-Seq', CURRENT_TIMESTAMP);
      INSERT INTO "AnalysisPlan" (id, userId, projectId, pipelineId, species, paramsJson, updatedAt)
      VALUES ('plan_old', 'user_1', 'project_1', 'bulk-rnaseq-fastq-v1', 'mouse', '{"species":"mouse"}', CURRENT_TIMESTAMP);
    `);
    setup.exec(`ALTER TABLE "AnalysisPlan" DROP COLUMN species;`);
    const before = setup.prepare(`SELECT COUNT(*) AS n FROM "AnalysisPlan"`).get() as { n: number };
    assert.equal(before.n, 1);
    setup.close();

    const prisma = new PrismaClient({ datasources: { db: { url: `file:${path}` } } });
    try {
      const report = await ensureAdditiveSqliteColumns(prisma);
      assert.equal(report.find((row) => row.table === "AnalysisPlan" && row.column === "species")?.action, "added");
      assert.equal(prisma.analysisPlan, undefined, "the plan layer is retired: Prisma exposes no analysisPlan model");
      const rows = await prisma.$queryRawUnsafe<Array<{ species: string; paramsJson: string; pipelineId: string }>>(
        `SELECT species, paramsJson, pipelineId FROM "AnalysisPlan" WHERE id = 'plan_old'`,
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].species, "");
      assert.equal(rows[0].paramsJson, '{"species":"mouse"}');
      assert.equal(rows[0].pipelineId, "bulk-rnaseq-fastq-v1");
    } finally {
      await prisma.$disconnect();
    }
  });

  it("refuses a SQL file that is not additive", (t) => {
    if (!bashAvailable) {
      t.skip("bash not usable in this environment (Git Bash missing)");
      return;
    }
    const bad = join(root, "drop.sql");
    writeFileSync(bad, 'DROP TABLE "AnalysisPlan";\n');
    const { path, db } = openLegacyDb("reject.db");
    db.close();
    assert.throws(
      () =>
        execFileSync(bash, [bashPath(script), bashPath(path)], {
          env: { ...process.env, SQL_FILE: bashPath(bad) },
          encoding: "utf8",
        }),
      /non-additive/,
    );
    const check = new DatabaseSync(path);
    const names = check.prepare(`SELECT name FROM pragma_table_info('AnalysisPlan')`).all() as Array<{ name: string }>;
    assert.equal(names.some((row) => row.name === "species"), false);
    assert.equal((check.prepare(`SELECT COUNT(*) AS n FROM "AnalysisPlan"`).get() as { n: number }).n, 1);
    check.close();
  });
});

describe("plan reference field", () => {
  it("prefers params and otherwise reads an optional column", () => {
    assert.equal(planReferenceField("", "mouse"), "mouse");
    assert.equal(planReferenceField("human", ""), "human");
    assert.equal(planReferenceField("human", "  mouse  "), "mouse");
    assert.equal(planReferenceField(null, undefined), "");
  });
});
