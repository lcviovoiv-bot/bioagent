/**
 * 工作区配置（B3）的迁移契约：三列 + 一张成员表，全部 additive。
 *
 * 为什么单独一个文件：这三样东西是「项目能有成员」「项目能对工作区可见」的前置，
 * 而生产库 `BIOMNI_SKIP_DB_PUSH=1` —— `prisma db push` 不跑，只有
 * `deploy/tencent-cloud/ensure-sqlite-additive.sh` 会执行 `prisma/sql/` 下的
 * `*_additive.sql` 与 `*_create.sql`。写错形态（DROP / 重建表 / 无默认值的 NOT NULL /
 * 忘了 `-- column` 标记）在本地 `db push` 里看不出任何问题，上产机才会 die。
 *
 * 断言四件事：
 *   1. schema 里三列与成员表的形状（含唯一键），与迁移 SQL 对得上；
 *   2. 加列文件只含 shell 接受的四类语句，且逐条带 `-- column` 标记；
 *   3. 用生产同一套解析/执行器在内存库上真跑：老行读默认值、重复跑是 no-op；
 *   4. 建表文件只有 `CREATE ... IF NOT EXISTS`，连跑两遍不报错、外键仍是 CASCADE。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as additive from "../src/lib/sqlite-additive";

const SCHEMA = "prisma/schema.prisma";
const ADDITIVE = "prisma/sql/20261124_workspace_config_additive.sql";
const CREATE = "prisma/sql/20261124_project_members_create.sql";
const ADDITIVE_DOC = "prisma/sql/20261124_workspace_config_additive.md";
const CREATE_DOC = "prisma/sql/20261124_project_members_create.md";

function modelBlock(prismaSchema: string, model: string): string {
  const start = prismaSchema.indexOf(`model ${model} {`);
  assert.ok(start >= 0, `schema.prisma is missing model ${model}`);
  const end = prismaSchema.indexOf("\n}", start);
  assert.ok(end > start, `model ${model} has no closing brace`);
  return prismaSchema.slice(start, end);
}

function sqlExecutor(db: DatabaseSync): additive.SqliteExecutor {
  return {
    query: async (sql: string) => db.prepare(sql).all() as unknown,
    execute: async (sql: string) => {
      db.prepare(sql).run();
    },
  };
}

test("schema declares the three workspace columns and the member table", () => {
  const schema = readFileSync(SCHEMA, "utf8");
  const organization = modelBlock(schema, "Organization");
  assert.match(organization, /\btype\s+String\s+@default\("team"\)/, "Organization.type defaults to team");
  assert.match(organization, /\bsettingsJson\s+String\s+@default\("\{\}"\)/, "Organization.settingsJson defaults to {}");

  const project = modelBlock(schema, "Project");
  assert.match(project, /\bworkspaceAccess\s+String\s+@default\(""\)/, 'Project.workspaceAccess defaults to "" (= only people invited)');
  assert.match(project, /\bmembers\s+ProjectMember\[\]/, "Project must expose its members");

  const member = modelBlock(schema, "ProjectMember");
  assert.match(member, /\brole\s+String\s+@default\("viewer"\)/, "member role defaults to viewer");
  assert.match(member, /@@unique\(\[projectId, userId\]\)/, "one row per (project, user)");
  // owner 只有一处事实：成员表不存 owner，否则「谁是归属人」会有两个答案。
  assert.doesNotMatch(member, /\bowner\b/, "ProjectMember must not carry an owner flag");
});

test("the additive file only contains statements the deploy runner accepts", () => {
  const sql = readFileSync(ADDITIVE, "utf8");
  assert.match(ADDITIVE, /_additive\.sql$/, "the runner only discovers *_additive.sql");

  const statements = sql
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
  assert.deepEqual(statements, [
    'ALTER TABLE "Organization" ADD COLUMN "type" TEXT NOT NULL DEFAULT \'team\';',
    'ALTER TABLE "Organization" ADD COLUMN "settingsJson" TEXT NOT NULL DEFAULT \'{}\';',
    'ALTER TABLE "Project" ADD COLUMN "workspaceAccess" TEXT NOT NULL DEFAULT \'\';',
  ]);
  for (const [table, column] of [["Organization", "type"], ["Organization", "settingsJson"], ["Project", "workspaceAccess"]]) {
    assert.match(sql, new RegExp(`^-- column ${table}\\.${column}$`, "m"), `missing marker for ${table}.${column}`);
  }
  // 默认值必须写死常量：'personal' 会把既有团队一次性降级成不可分享。
  assert.doesNotMatch(sql, /DEFAULT 'personal'/);
  assert.equal(readFileSync(ADDITIVE_DOC, "utf8").length > 0, true);
});

/** 与 shell 的 `apply_create_sql` 同法切句：逐行累加，遇到以 `;` 结尾的行才成句。 */
function ddlStatements(sql: string): string[] {
  const out: string[] = [];
  let pending = "";
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("--")) continue;
    pending = pending ? `${pending} ${line}` : line;
    if (pending.endsWith(";")) {
      out.push(pending);
      pending = "";
    }
  }
  assert.equal(pending, "", "unterminated DDL statement");
  return out;
}

test("the create file is IF-NOT-EXISTS only and keeps the cascade", () => {
  const sql = readFileSync(CREATE, "utf8");
  assert.match(CREATE, /_create\.sql$/, "the runner only discovers *_create.sql");
  const statements = ddlStatements(sql);
  assert.ok(statements.length >= 3);
  for (const statement of statements) {
    assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
    assert.doesNotMatch(statement, /\bDROP\b/i);
  }
  assert.match(sql, /ON DELETE CASCADE/, "deleting a project must take its member rows with it");
  assert.equal(readFileSync(CREATE_DOC, "utf8").length > 0, true);
});

test("the production column runner adds them to a legacy database and re-runs as a no-op", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec('CREATE TABLE "Organization" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "slug" TEXT NOT NULL)');
    db.exec('CREATE TABLE "Project" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "name" TEXT NOT NULL)');
    db.prepare('INSERT INTO "Organization" ("id", "name", "slug") VALUES (?, ?, ?)').run("org-legacy", "老团队", "old-team");
    db.prepare('INSERT INTO "Project" ("id", "userId", "name") VALUES (?, ?, ?)').run("p-legacy", "u1", "老项目");

    // 生产路径会逐个文件跑：legacy 文件 + 每个 *_additive.sql。解析器要求
    // Project.species 在集合里，所以这里按同样顺序拼起来。
    const sql = `${additive.loadAdditiveSqliteSql()}\n${readFileSync(join(process.cwd(), ADDITIVE), "utf8")}`;
    const executor = sqlExecutor(db);

    const first = await additive.applyAdditiveSqliteColumns(executor, sql);
    const added = new Map(first.filter((row) => row.action === "added").map((row) => [`${row.table}.${row.column}`, row]));
    for (const key of ["Organization.type", "Organization.settingsJson", "Project.workspaceAccess"]) {
      assert.ok(added.has(key), `${key} must be added, got ${[...added.keys()].join(",")}`);
    }

    const org = db.prepare('SELECT "type", "settingsJson" FROM "Organization" WHERE "id" = ?').get("org-legacy") as {
      type: string;
      settingsJson: string;
    };
    assert.equal(org.type, "team", "legacy teams must stay shareable");
    assert.equal(org.settingsJson, "{}");
    const project = db.prepare('SELECT "workspaceAccess" FROM "Project" WHERE "id" = ?').get("p-legacy") as { workspaceAccess: string };
    assert.equal(project.workspaceAccess, "", "legacy projects must stay invite-only");

    // 用户改了值以后再跑：不能覆盖、不能报错。
    db.prepare('UPDATE "Project" SET "workspaceAccess" = ? WHERE "id" = ?').run("viewer", "p-legacy");
    const second = await additive.applyAdditiveSqliteColumns(executor, sql);
    for (const row of second) {
      if (row.table === "Organization" || row.column === "workspaceAccess") assert.notEqual(row.action, "added");
    }
    const kept = db.prepare('SELECT "workspaceAccess" FROM "Project" WHERE "id" = ?').get("p-legacy") as { workspaceAccess: string };
    assert.equal(kept.workspaceAccess, "viewer");
  } finally {
    db.close();
  }
});

test("the create file lands the member table twice without error", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('CREATE TABLE "Project" ("id" TEXT PRIMARY KEY)');
    db.prepare('INSERT INTO "Project" ("id") VALUES (?)').run("p1");
    const sql = readFileSync(join(process.cwd(), CREATE), "utf8");

    for (let run = 0; run < 2; run += 1) {
      for (const statement of ddlStatements(sql)) db.exec(statement);
    }

    db.prepare('INSERT INTO "ProjectMember" ("id", "projectId", "userId", "role") VALUES (?, ?, ?, ?)').run("pm1", "p1", "u1", "editor");
    assert.throws(
      () => db.prepare('INSERT INTO "ProjectMember" ("id", "projectId", "userId", "role") VALUES (?, ?, ?, ?)').run("pm2", "p1", "u1", "viewer"),
      /UNIQUE/,
      "(project, user) must be unique",
    );
    db.prepare('DELETE FROM "Project" WHERE "id" = ?').run("p1");
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS n FROM "ProjectMember"').get() as { n: number }).n,
      0,
      "member rows must cascade with the project",
    );
  } finally {
    db.close();
  }
});
