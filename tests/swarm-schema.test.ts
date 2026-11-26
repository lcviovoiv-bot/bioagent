/**
 * S1 建表契约：`SwarmRun` / `SwarmMember` / `SwarmRound` 三张表。
 *
 * 为什么单独一个文件：生产库 `BIOMNI_SKIP_DB_PUSH=1`，`prisma db push` 不跑，
 * 这三张表只能由 `prisma/sql/20261125_swarm_runtime_create.sql` 建。而本地
 * `db push` 走的是 schema，两边一分叉，本地全绿、产机 die —— 这正是
 * `tests/workspace-config-migration.test.ts` 当初要挡的那类事故。
 *
 * 断言四件事：
 *   1. schema 里三张表的形状（批准闸需要的列、唯一键、级联）；
 *   2. 建表文件只有 shell 接受的三类语句，父表先于子表；
 *   3. DDL 的列名、列序、类型、可空性与 Prisma 模型逐字段对齐（加字段忘了改 SQL，这里先红）；
 *   4. 在内存库上连跑两遍：默认值落地、两个唯一键真拦住、删 swarm 级联清子表。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = "prisma/schema.prisma";
const CREATE = "prisma/sql/20261125_swarm_runtime_create.sql";
const CREATE_DOC = "prisma/sql/20261125_swarm_runtime_create.md";

/** Prisma 标量 → SQLite 列类型，与 `prisma db push` 的生成物一致。 */
const SQL_TYPE: Record<string, string> = {
  String: "TEXT",
  Int: "INTEGER",
  Boolean: "BOOLEAN",
  DateTime: "DATETIME",
  Float: "REAL",
};

function modelBlock(prismaSchema: string, model: string): string {
  const start = prismaSchema.indexOf(`model ${model} {`);
  assert.ok(start >= 0, `schema.prisma is missing model ${model}`);
  const end = prismaSchema.indexOf("\n}", start);
  assert.ok(end > start, `model ${model} has no closing brace`);
  return prismaSchema.slice(start, end);
}

type Field = { name: string; type: string; optional: boolean };

/**
 * 模型里的标量字段，按声明顺序。跳过 `@@` 属性和关系字段——
 * 关系字段的类型是另一个模型名（`swarmRun SwarmRun`）或数组（`members SwarmMember[]`），
 * 都不落列。
 */
function scalarFields(block: string): Field[] {
  const fields: Field[] = [];
  for (const line of block.split(/\r?\n/)) {
    const match = /^\s{2}(\w+)\s+(\w+)(\?|\[\])?/.exec(line);
    if (!match) continue;
    const [, name, type, suffix] = match;
    if (!(type in SQL_TYPE)) continue;
    fields.push({ name, type, optional: suffix === "?" });
  }
  return fields;
}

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

/**
 * 原文里的整段 CREATE TABLE（保留换行）。不能复用 `ddlStatements` 的拼接结果——
 * 那是 shell 实际的执行形态（单行），按行解析列会拿到空数组。
 */
function createTable(sql: string, table: string): string {
  const marker = `CREATE TABLE IF NOT EXISTS "${table}" (`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `the create file has no CREATE TABLE for ${table}`);
  const end = sql.indexOf("\n);", start);
  assert.ok(end > start, `CREATE TABLE ${table} is not terminated`);
  return sql.slice(start, end + 3);
}

/** CREATE TABLE 里的列定义（名 + SQL 类型 + 是否 NOT NULL），按声明顺序。 */
function ddlColumns(statement: string): { name: string; type: string; notNull: boolean }[] {
  const out: { name: string; type: string; notNull: boolean }[] = [];
  for (const line of statement.split(/\r?\n/)) {
    const match = /^\s*"(\w+)"\s+([A-Z]+)/.exec(line);
    if (!match) continue;
    out.push({ name: match[1], type: match[2], notNull: /\bNOT NULL\b/.test(line) });
  }
  return out;
}

test("schema declares the three swarm tables with the approval-gate columns", () => {
  const schema = readFileSync(SCHEMA, "utf8");

  const run = modelBlock(schema, "SwarmRun");
  assert.match(run, /\bstatus\s+String\s+@default\("planning"\)/, "a run starts in planning, never running");
  assert.match(run, /\bplanJson\s+String\s+@default\("\{\}"\)/, "the plan is stored as upstream-shaped JSON");
  assert.match(run, /\bplanRevision\s+Int\s+@default\(1\)/, "approval pins a plan revision");
  assert.match(run, /\bapprovedAt\s+DateTime\?/, "approval is an event with a timestamp");
  assert.match(run, /\bmaxAgents\s+Int\s+@default\(0\)/, "0 agents means nothing was promised yet");
  assert.match(run, /\bconcurrency\s+Int\s+@default\(10\)/, "upstream runs 10 at a time");
  assert.match(run, /\bmaxRounds\s+Int\s+@default\(5\)/, "5 rounds is the case-B shape");
  assert.match(run, /\bmembers\s+SwarmMember\[\]/);
  assert.match(run, /\brounds\s+SwarmRound\[\]/);
  // 归属只有一处事实：userId 是普通列，不挂 User 级联（与 AgentRun 同法）。
  assert.doesNotMatch(run, /@relation\(/, "SwarmRun must not cascade from User — research records are replayable assets");

  const member = modelBlock(schema, "SwarmMember");
  assert.match(member, /@@unique\(\[swarmRunId, nodeName, ordinal, round\]\)/, "one row per (node, ordinal, round)");
  assert.match(member, /onDelete:\s*Cascade/, "deleting a swarm takes its members with it");
  assert.match(member, /\bleaseToken\s+String\?/, "the pump needs a lease to reclaim members after a crash");
  // 对齐上游（成员 = 普通 session）：成员行指向一个真实子会话，且一个子会话只能一行。
  // 必填是 S2.1 的结论：派发时同事务建子会话，没有会话就没有成员。
  assert.match(member, /\bconversationId\s+String\s+@unique/, "a member row is pinned to exactly one child session");
  const memberColumns = scalarFields(member).map((field) => field.name);
  assert.equal(
    memberColumns.includes("resultText") || memberColumns.includes("traceJson"),
    false,
    "成员产出在子会话的助手消息里；账本里再留一份就是第二个事实源（S2.1 已删列）",
  );
  assert.equal(memberColumns.includes("errorCode"), true, "失败原因仍要能直接从账本查，不必读消息");
  assert.match(run, /\bconversationId\s+String\?\s+@unique/, "a swarm run is pinned to one root session");

  const round = modelBlock(schema, "SwarmRound");
  assert.match(round, /@@unique\(\[swarmRunId, index\]\)/, "one row per round index");
  assert.match(round, /\bbestMemberId\s+String\?/);
  assert.match(round, /onDelete:\s*Cascade/);
});

test("the create file only contains statements the deploy runner accepts, parents first", () => {
  const sql = readFileSync(CREATE, "utf8");
  assert.match(CREATE, /_create\.sql$/, "the runner only discovers *_create.sql");

  const statements = ddlStatements(sql);
  for (const statement of statements) {
    assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
    assert.doesNotMatch(statement, /\b(DROP|ALTER|REPLACE)\b/i);
  }
  const tables = statements.filter((s) => s.startsWith("CREATE TABLE")).map((s) => /"(\w+)"/.exec(s)![1]);
  assert.deepEqual(tables, ["SwarmRun", "SwarmMember", "SwarmRound"], "SwarmRun must be created before the tables that reference it");
  assert.equal((statements.join(" ").match(/ON DELETE CASCADE/g) ?? []).length, 2, "both child tables must cascade");
  assert.equal(readFileSync(CREATE_DOC, "utf8").length > 0, true);
});

test("the DDL matches the Prisma models column by column, so db push stays a no-op", () => {
  const schema = readFileSync(SCHEMA, "utf8");
  const sql = readFileSync(CREATE, "utf8");

  for (const model of ["SwarmRun", "SwarmMember", "SwarmRound"]) {
    const expected = scalarFields(modelBlock(schema, model));
    const actual = ddlColumns(createTable(sql, model));
    assert.deepEqual(
      actual.map((c) => `${c.name}:${c.type}:${c.notNull ? "required" : "optional"}`),
      expected.map((f) => `${f.name}:${SQL_TYPE[f.type]}:${f.optional ? "optional" : "required"}`),
      `${model}: the create SQL and schema.prisma drifted — a db push database would not match a migrated one`,
    );
  }

  // 索引名也要照 Prisma 的生成物写死，否则 db push 会再建一份同名不同名的索引。
  for (const index of [
    "SwarmRun_userId_status_idx",
    "SwarmRun_conversationId_key",
    "SwarmRun_parentRunId_idx",
    "SwarmMember_conversationId_key",
    "SwarmMember_swarmRunId_nodeName_ordinal_round_key",
    "SwarmMember_swarmRunId_status_idx",
    "SwarmRound_swarmRunId_index_key",
  ]) {
    assert.match(sql, new RegExp(`CREATE (UNIQUE )?INDEX IF NOT EXISTS "${index}" `), `missing index ${index}`);
  }
});

test("the create file lands the tables twice, keeps defaults, unique keys and the cascade", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const sql = readFileSync(CREATE, "utf8");
    for (let run = 0; run < 2; run += 1) {
      for (const statement of ddlStatements(sql)) db.exec(statement);
    }

    // 默认值：计划闸未批之前 maxAgents=0、status=planning，这是"批量成本未经承诺"的表达。
    db.prepare('INSERT INTO "SwarmRun" ("id", "userId", "projectId", "parentRunId", "goal") VALUES (?, ?, ?, ?, ?)').run(
      "sw1",
      "u1",
      "p1",
      "run1",
      "罕见病知识图谱",
    );
    const run = db.prepare('SELECT "status", "planJson", "planRevision", "maxAgents", "concurrency", "maxRounds", "round" FROM "SwarmRun" WHERE "id" = ?').get("sw1") as {
      status: string;
      planJson: string;
      planRevision: number;
      maxAgents: number;
      concurrency: number;
      maxRounds: number;
      round: number;
    };
    assert.deepEqual(
      { ...run },
      { status: "planning", planJson: "{}", planRevision: 1, maxAgents: 0, concurrency: 10, maxRounds: 5, round: 0 },
    );

    // 成员：同一 (节点, 序号, 轮) 只能一行 —— 重放同一轮不能凭空多出成员。
    const insertMember = db.prepare(
      'INSERT INTO "SwarmMember" ("id", "swarmRunId", "conversationId", "userId", "nodeName", "ordinal", "round") VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insertMember.run("m1", "sw1", "c1", "u1", "system 0", 0, 1);
    assert.throws(() => insertMember.run("m2", "sw1", "c2", "u1", "system 0", 0, 1), /UNIQUE/);
    // 一个子会话只能对应一行成员：会话是身份，账本不许把一个成员拆成两行。
    assert.throws(() => insertMember.run("m5", "sw1", "c1", "u1", "system 0", 9, 9), /UNIQUE/);
    insertMember.run("m3", "sw1", "c3", "u1", "system 0", 1, 1);
    insertMember.run("m4", "sw1", "c4", "u1", "system 0", 0, 2);

    // 轮次：同一轮号只能一行。
    const insertRound = db.prepare('INSERT INTO "SwarmRound" ("id", "swarmRunId", "index") VALUES (?, ?, ?)');
    insertRound.run("r1", "sw1", 1);
    assert.throws(() => insertRound.run("r2", "sw1", 1), /UNIQUE/);

    // 级联：删 swarm 带走成员与轮次，不留孤儿行喂给"成员数"统计。
    db.prepare('DELETE FROM "SwarmRun" WHERE "id" = ?').run("sw1");
    for (const table of ["SwarmMember", "SwarmRound"]) {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
      assert.equal(n, 0, `${table} rows must cascade with the swarm`);
    }
  } finally {
    db.close();
  }
});

/**
 * S4/S5 的四张表（黑板、steering、假设、比较账本）。
 *
 * 为什么继续用同一个文件：判据是一样的——schema 与建表 SQL 必须逐列等价，
 * 否则「本地 db push 全绿、产机手工建表 die」这类事故会再发生一次。
 * 分组是因为它们各自随不同批次上产机，一份文件一组。
 */
const NEXT_GROUPS = [
  { file: "prisma/sql/20261126_swarm_blackboard_create.sql", models: ["SwarmNote", "SwarmSteer"] },
  { file: "prisma/sql/20261126_swarm_tournament_create.sql", models: ["SwarmIdea", "SwarmComparison"] },
];

test("the blackboard and tournament tables match their models column by column", () => {
  const schema = readFileSync(SCHEMA, "utf8");
  for (const group of NEXT_GROUPS) {
    const sql = readFileSync(group.file, "utf8");
    const statements = ddlStatements(sql);
    for (const statement of statements) {
      assert.match(statement, /^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /);
      assert.doesNotMatch(statement, /\b(DROP|ALTER|REPLACE)\b/i);
    }
    const tables = statements.filter((s) => s.startsWith("CREATE TABLE")).map((s) => /"(\w+)"/.exec(s)![1]);
    assert.deepEqual(tables, group.models, `${group.file} must create exactly ${group.models.join(", ")}`);

    for (const model of group.models) {
      const expected = scalarFields(modelBlock(schema, model));
      const actual = ddlColumns(createTable(sql, model));
      assert.deepEqual(
        actual.map((c) => `${c.name}:${c.type}:${c.notNull ? "required" : "optional"}`),
        expected.map((f) => `${f.name}:${SQL_TYPE[f.type]}:${f.optional ? "optional" : "required"}`),
        `${model}: the create SQL and schema.prisma drifted`,
      );
    }
  }

  // 索引名照 Prisma 的生成物写死，否则 db push 会补建一份同名不同名的索引。
  const indexed = readFileSync(NEXT_GROUPS[0].file, "utf8") + readFileSync(NEXT_GROUPS[1].file, "utf8");
  for (const index of [
    "SwarmNote_swarmRunId_key_idx",
    "SwarmNote_swarmRunId_round_idx",
    "SwarmSteer_swarmRunId_appliedRound_idx",
    "SwarmIdea_swarmRunId_round_idx",
    "SwarmIdea_swarmRunId_status_idx",
    "SwarmComparison_swarmRunId_idx",
    "SwarmComparison_swarmRunId_aId_idx",
    "SwarmComparison_swarmRunId_bId_idx",
  ]) {
    assert.match(indexed, new RegExp(`CREATE (UNIQUE )?INDEX IF NOT EXISTS "${index}" `), `missing index ${index}`);
  }
});

test("every new swarm table lands twice, keeps its defaults and cascades with the run", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const files = [CREATE, ...NEXT_GROUPS.map((g) => g.file)];
    for (let run = 0; run < 2; run += 1) {
      for (const file of files) {
        for (const statement of ddlStatements(readFileSync(file, "utf8"))) db.exec(statement);
      }
    }

    db.prepare('INSERT INTO "SwarmRun" ("id", "userId", "projectId", "parentRunId", "goal") VALUES (?, ?, ?, ?, ?)').run(
      "sw9",
      "u1",
      "p1",
      "run1",
      "候选假设锦标赛",
    );
    db.prepare('INSERT INTO "SwarmNote" ("id", "swarmRunId", "round", "kind", "text") VALUES (?, ?, ?, ?, ?)').run(
      "n1",
      "sw9",
      1,
      "entity",
      "COL1A1 与成骨不全相关",
    );
    db.prepare('INSERT INTO "SwarmSteer" ("id", "swarmRunId", "userId", "text", "appliedRound") VALUES (?, ?, ?, ?, ?)').run(
      "s1",
      "sw9",
      "u1",
      "下一轮只看东亚队列",
      2,
    );
    db.prepare('INSERT INTO "SwarmIdea" ("id", "swarmRunId", "round", "text") VALUES (?, ?, ?, ?)').run(
      "i1",
      "sw9",
      1,
      "假设：剂量与严重度呈单调关系",
    );
    db.prepare(
      'INSERT INTO "SwarmComparison" ("id", "swarmRunId", "aId", "bId", "winner", "rationale") VALUES (?, ?, ?, ?, ?, ?)',
    ).run("c1", "sw9", "i1", "i1", "tie", "两条提案都不含实验验证");

    // 默认值：新假设是第 1 版、状态 open；黑板条目没有实体键时是空串而不是 NULL。
    const idea = db.prepare('SELECT "revision", "status" FROM "SwarmIdea" WHERE "id" = ?').get("i1") as {
      revision: number;
      status: string;
    };
    assert.deepEqual({ ...idea }, { revision: 1, status: "open" });
    const note = db.prepare('SELECT "key" FROM "SwarmNote" WHERE "id" = ?').get("n1") as { key: string };
    assert.equal(note.key, "", "a non-entity note carries an empty key, never NULL");

    // 账本行没有 rationale 就不是账本：这一列必须拦住。
    assert.throws(
      () =>
        db
          .prepare('INSERT INTO "SwarmComparison" ("id", "swarmRunId", "aId", "bId", "winner") VALUES (?, ?, ?, ?, ?)')
          .run("c2", "sw9", "i1", "i1", "a"),
      /NOT NULL/,
      "a comparison without rationale must be refused by the database",
    );

    // 级联：删 swarm 带走全部四类行，不留孤儿喂给统计。
    db.prepare('DELETE FROM "SwarmRun" WHERE "id" = ?').run("sw9");
    for (const table of ["SwarmNote", "SwarmSteer", "SwarmIdea", "SwarmComparison"]) {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
      assert.equal(n, 0, `${table} rows must cascade with the swarm`);
    }
  } finally {
    db.close();
  }
});

test("the conversation swarm indexes ship in create mode, so prod matches db push", () => {
  // 四列是 additive（只允许 ALTER ADD COLUMN），索引只能走 create 模式；
  // 生产库 BIOMNI_SKIP_DB_PUSH=1，缺了这个文件产机就永远没有这两条索引。
  const file = "prisma/sql/20261126_conversation_swarm_indexes_create.sql";
  assert.match(file, /_create\.sql$/);
  const sql = readFileSync(file, "utf8");
  const statements = ddlStatements(sql);
  assert.equal(statements.length, 2, "only the two indexes belong here");
  for (const statement of statements) {
    assert.match(statement, /^CREATE (UNIQUE )?INDEX IF NOT EXISTS /);
  }
  // 索引名照 Prisma 的生成物写死：名字不同 db push 会再建一份重复索引。
  assert.match(sql, /"Conversation_parentSessionId_idx" ON "Conversation"\("parentSessionId"\)/);
  assert.match(sql, /"Conversation_rootSessionId_idx" ON "Conversation"\("rootSessionId"\)/);

  const db = new DatabaseSync(":memory:");
  try {
    db.exec('CREATE TABLE "Conversation" ("id" TEXT NOT NULL PRIMARY KEY, "parentSessionId" TEXT, "rootSessionId" TEXT)');
    for (let run = 0; run < 2; run += 1) for (const statement of statements) db.exec(statement);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'Conversation_%_idx'").all() as { name: string }[])
      .map((row) => row.name)
      .sort();
    assert.deepEqual(names, ["Conversation_parentSessionId_idx", "Conversation_rootSessionId_idx"]);
  } finally {
    db.close();
  }
});
