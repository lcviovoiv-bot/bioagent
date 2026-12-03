/**
 * Wave 3F Prisma schema consolidation & SQLite additive parity tests.
 *
 * Verifies:
 *   1. All prisma/sql/20261201_*.sql files use LF-only line endings.
 *   2. Every 20261201_*_additive.sql strictly satisfies apply_sql() in
 *      deploy/tencent-cloud/ensure-sqlite-additive.sh.
 *   3. Every 20261201_*_create.sql strictly satisfies apply_create_sql() in
 *      deploy/tencent-cloud/ensure-sqlite-additive.sh.
 *   4. All 6 merged draft snippets (A04, A07, A08, A09, A10, A12) in
 *      prisma/schema.prisma match their SQLite additive/create SQL column by
 *      column, type by type, and index by index.
 *   5. Applying all 20261201_*.sql files twice on an in-memory SQLite database
 *      (mirroring ensure-sqlite-additive.sh order: additive then create) is
 *      idempotent, preserves existing rows/defaults, and enforces FKs/uniques.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_PATH = "prisma/schema.prisma";
const SQL_DIR = "prisma/sql";
const SCRIPT_PATH = "deploy/tencent-cloud/ensure-sqlite-additive.sh";

const PRISMA_TO_SQLITE_TYPE: Record<string, string> = {
  String: "TEXT",
  Int: "INTEGER",
  Boolean: "BOOLEAN",
  DateTime: "DATETIME",
  Float: "REAL",
  BigInt: "INTEGER",
};

const SAFE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

type AdditiveEntry = {
  file: string;
  table: string;
  column: string;
  sql: string;
};

type ParsedField = {
  name: string;
  prismaType: string;
  sqliteType: string;
  optional: boolean;
  line: string;
};

function list20261201SqlFiles(): string[] {
  return readdirSync(SQL_DIR)
    .filter((name) => name.startsWith("20261201_") && name.endsWith(".sql"))
    .sort();
}

function modelBlock(schema: string, model: string): string {
  const start = schema.indexOf(`model ${model} {`);
  assert.ok(start >= 0, `prisma/schema.prisma is missing model ${model}`);
  const end = schema.indexOf("\n}", start);
  assert.ok(end > start, `model ${model} has no closing brace`);
  return schema.slice(start, end);
}

function scalarFields(block: string): ParsedField[] {
  const fields: ParsedField[] = [];
  for (const raw of block.split(/\r?\n/)) {
    const match = /^\s{2}(\w+)\s+(\w+)(\?|\[\])?/.exec(raw);
    if (!match) continue;
    const [, name, prismaType, suffix] = match;
    if (!(prismaType in PRISMA_TO_SQLITE_TYPE)) continue;
    fields.push({
      name,
      prismaType,
      sqliteType: PRISMA_TO_SQLITE_TYPE[prismaType],
      optional: suffix === "?",
      line: raw.trim(),
    });
  }
  return fields;
}

/**
 * Exact JS mirror of apply_sql() in deploy/tencent-cloud/ensure-sqlite-additive.sh.
 */
function parseAndValidateAdditiveSql(file: string, content: string): AdditiveEntry[] {
  const entries: AdditiveEntry[] = [];
  let pendingTable = "";
  let pendingColumn = "";

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("-- column ")) {
      const spec = line.slice("-- column ".length);
      const dot = spec.indexOf(".");
      assert.ok(dot > 0 && dot === spec.lastIndexOf("."), `${file}: malformed -- column marker: ${line}`);
      const table = spec.slice(0, dot);
      const column = spec.slice(dot + 1);
      assert.match(table, SAFE_IDENT_RE, `${file}: unsafe sqlite table identifier: ${table}`);
      assert.match(column, SAFE_IDENT_RE, `${file}: unsafe sqlite column identifier: ${column}`);
      pendingTable = table;
      pendingColumn = column;
      continue;
    }

    if (line.startsWith("--")) {
      continue;
    }

    if (line.startsWith("ALTER TABLE ")) {
      assert.ok(
        pendingTable && pendingColumn,
        `${file}: ALTER without a -- column Table.column marker: ${line}`,
      );
      const prefix = `ALTER TABLE "${pendingTable}" ADD COLUMN "${pendingColumn}" `;
      assert.ok(line.startsWith(prefix), `${file}: ALTER target mismatch for ${pendingTable}.${pendingColumn}: ${line}`);
      const tail = line.slice(prefix.length);
      const allowed =
        tail === "TEXT NOT NULL DEFAULT '';" ||
        /^TEXT NOT NULL DEFAULT '[^']*';$/.test(tail) ||
        tail === "TEXT;" ||
        tail === "DATETIME;" ||
        tail === "BOOLEAN NOT NULL DEFAULT 0;" ||
        tail === "BOOLEAN NOT NULL DEFAULT 1;" ||
        tail === "INTEGER NOT NULL DEFAULT 0;";
      assert.ok(allowed, `${file}: refusing non-additive SQL (not in ensure-sqlite-additive.sh whitelist): ${line}`);

      entries.push({ file, table: pendingTable, column: pendingColumn, sql: line });
      pendingTable = "";
      pendingColumn = "";
      continue;
    }

    assert.fail(`${file}: refusing non-additive SQL: ${line}`);
  }

  assert.equal(pendingTable, "", `${file}: dangling column marker ${pendingTable}.${pendingColumn}`);
  return entries;
}

/**
 * Exact JS mirror of apply_create_sql() in deploy/tencent-cloud/ensure-sqlite-additive.sh.
 */
function parseAndValidateCreateSql(file: string, content: string): string[] {
  const statements: string[] = [];
  let stmt = "";

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("--")) continue;
    stmt = stmt ? `${stmt} ${line}` : line;
    if (stmt.endsWith(";")) {
      const withoutSemi = stmt.slice(0, -1);
      const allowed =
        withoutSemi.startsWith("CREATE TABLE IF NOT EXISTS ") ||
        withoutSemi.startsWith("CREATE UNIQUE INDEX IF NOT EXISTS ") ||
        withoutSemi.startsWith("CREATE INDEX IF NOT EXISTS ");
      assert.ok(allowed, `${file}: refusing non-additive DDL: ${withoutSemi.slice(0, 120)}`);
      assert.doesNotMatch(
        withoutSemi,
        /\b(ALTER\s+TABLE|DROP\s+TABLE|DROP\s+INDEX|PRAGMA)\b/i,
        `${file}: forbidden statement inside create SQL: ${withoutSemi.slice(0, 120)}`,
      );
      statements.push(stmt);
      stmt = "";
    }
  }

  assert.equal(stmt, "", `${file}: unterminated DDL statement: ${stmt.slice(0, 120)}`);
  return statements;
}

function extractCreateTableBlocks(sql: string): Map<string, string> {
  const blocks = new Map<string, string>();
  const re = /CREATE TABLE IF NOT EXISTS "(\w+)" \(([\s\S]*?)\n\);/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(sql)) !== null) {
    blocks.set(match[1], match[0]);
  }
  return blocks;
}

function parseTableColumns(createTableBlock: string): { name: string; type: string; notNull: boolean }[] {
  const cols: { name: string; type: string; notNull: boolean }[] = [];
  for (const rawLine of createTableBlock.split("\n")) {
    const match = /^\s+"(\w+)"\s+([A-Z]+)/.exec(rawLine);
    if (!match) continue;
    cols.push({
      name: match[1],
      type: match[2],
      notNull: /\bNOT NULL\b/.test(rawLine),
    });
  }
  return cols;
}

test("ensure-sqlite-additive.sh defines apply_sql and apply_create_sql whitelists", () => {
  const script = readFileSync(SCRIPT_PATH, "utf8");
  assert.match(script, /apply_sql\(\)/);
  assert.match(script, /apply_create_sql\(\)/);
  assert.match(script, /\*_additive\.sql/);
  assert.match(script, /\*_create\.sql/);
});

test("every prisma/sql/20261201_*.sql file uses LF-only endings and satisfies ensure-sqlite-additive.sh", () => {
  const files = list20261201SqlFiles();
  assert.ok(files.length >= 7, `expected at least 7 20261201_*.sql files, found ${files.length}`);

  for (const name of files) {
    const fullPath = join(SQL_DIR, name);
    const bytes = readFileSync(fullPath);
    assert.equal(bytes.includes(0x0d), false, `${fullPath} must use LF-only line endings (found CR byte)`);

    const text = bytes.toString("utf8");
    if (name.endsWith("_additive.sql")) {
      const entries = parseAndValidateAdditiveSql(name, text);
      assert.ok(entries.length > 0, `${name} must contain at least one additive ALTER statement`);
    } else if (name.endsWith("_create.sql")) {
      const stmts = parseAndValidateCreateSql(name, text);
      assert.ok(stmts.length > 0, `${name} must contain at least one CREATE IF NOT EXISTS statement`);
    } else {
      assert.fail(`${name}: must end with _additive.sql or _create.sql to be picked up by ensure-sqlite-additive.sh`);
    }
  }
});

test("all A04/A07/A08/A10 additive columns in schema.prisma have exact matching 20261201_*_additive.sql statements", () => {
  const schema = readFileSync(SCHEMA_PATH, "utf8");
  const files = list20261201SqlFiles();

  const additiveMap = new Map<string, AdditiveEntry>();
  for (const name of files.filter((f) => f.endsWith("_additive.sql"))) {
    const text = readFileSync(join(SQL_DIR, name), "utf8");
    for (const entry of parseAndValidateAdditiveSql(name, text)) {
      const key = `${entry.table}.${entry.column}`;
      assert.equal(additiveMap.has(key), false, `duplicate additive column definition for ${key}`);
      additiveMap.set(key, entry);
    }
  }

  const expectedAdditiveColumns: Array<{
    model: string;
    column: string;
    prismaPattern: RegExp;
    expectedSqlTail: string;
  }> = [
    // A04 — Conversation
    {
      model: "Conversation",
      column: "sessionStatus",
      prismaPattern: /\bsessionStatus\s+String\s+@default\(""\)/,
      expectedSqlTail: `TEXT NOT NULL DEFAULT '';`,
    },
    {
      model: "Conversation",
      column: "reviewStatus",
      prismaPattern: /\breviewStatus\s+String\s+@default\(""\)/,
      expectedSqlTail: `TEXT NOT NULL DEFAULT '';`,
    },
    {
      model: "Conversation",
      column: "awaitingInput",
      prismaPattern: /\bawaitingInput\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
    {
      model: "Conversation",
      column: "backgroundActivityJson",
      prismaPattern: /\bbackgroundActivityJson\s+String\s+@default\("\{\}"\)/,
      expectedSqlTail: `TEXT NOT NULL DEFAULT '{}';`,
    },
    {
      model: "Conversation",
      column: "activeChildCount",
      prismaPattern: /\bactiveChildCount\s+Int\s+@default\(0\)/,
      expectedSqlTail: `INTEGER NOT NULL DEFAULT 0;`,
    },
    {
      model: "Conversation",
      column: "waitingOnAgents",
      prismaPattern: /\bwaitingOnAgents\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
    // A07 — ConnectorState
    {
      model: "ConnectorState",
      column: "requiresReauthorization",
      prismaPattern: /\brequiresReauthorization\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
    {
      model: "ConnectorState",
      column: "toolsJson",
      prismaPattern: /\btoolsJson\s+String\s+@default\("\[\]"\)/,
      expectedSqlTail: `TEXT NOT NULL DEFAULT '[]';`,
    },
    // A08 — UserPreference
    {
      model: "UserPreference",
      column: "swarmModeTried",
      prismaPattern: /\bswarmModeTried\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
    // A10 — User
    {
      model: "User",
      column: "gpuAccess",
      prismaPattern: /\bgpuAccess\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
    {
      model: "User",
      column: "hpcPipelineAccess",
      prismaPattern: /\bhpcPipelineAccess\s+Boolean\s+@default\(false\)/,
      expectedSqlTail: `BOOLEAN NOT NULL DEFAULT 0;`,
    },
  ];

  for (const spec of expectedAdditiveColumns) {
    const block = modelBlock(schema, spec.model);
    assert.match(block, spec.prismaPattern, `schema.prisma missing or mismatched ${spec.model}.${spec.column}`);

    const entry = additiveMap.get(`${spec.model}.${spec.column}`);
    assert.ok(entry, `missing 20261201_*_additive.sql entry for ${spec.model}.${spec.column}`);
    const expectedSql = `ALTER TABLE "${spec.model}" ADD COLUMN "${spec.column}" ${spec.expectedSqlTail}`;
    assert.equal(entry.sql, expectedSql, `SQL mismatch for ${spec.model}.${spec.column}`);
  }
});

test("all 12 new models (A08/A09/A10/A12) and all new indexes match 20261201_*_create.sql column-by-column", () => {
  const schema = readFileSync(SCHEMA_PATH, "utf8");
  const files = list20261201SqlFiles().filter((f) => f.endsWith("_create.sql"));

  const allCreateBlocks = new Map<string, string>();
  const allCreateSqlParts: string[] = [];

  for (const name of files) {
    const text = readFileSync(join(SQL_DIR, name), "utf8");
    allCreateSqlParts.push(text);
    for (const [tableName, block] of extractCreateTableBlocks(text)) {
      assert.equal(allCreateBlocks.has(tableName), false, `duplicate CREATE TABLE for ${tableName}`);
      allCreateBlocks.set(tableName, block);
    }
  }

  const allCreateSql = allCreateSqlParts.join("\n");

  const expectedModels = [
    // A08
    "ChangelogReceipt",
    "PrivacyDeletionJob",
    "PrivacyExportJob",
    "DictationPreference",
    // A09
    "KnowHowSkill",
    "KnowHowFile",
    "KnowHowStatusEvent",
    // A10
    "HpcJob",
    "HpcPipeline",
    // A12
    "AgentSessionState",
    "FeedbackConversation",
    "NpsResponse",
  ];

  for (const model of expectedModels) {
    const schemaFields = scalarFields(modelBlock(schema, model));
    const tableSql = allCreateBlocks.get(model);
    assert.ok(tableSql, `missing CREATE TABLE IF NOT EXISTS "${model}" in 20261201_*_create.sql`);
    const sqlCols = parseTableColumns(tableSql);

    assert.deepEqual(
      sqlCols.map((c) => `${c.name}:${c.type}:${c.notNull ? "required" : "optional"}`),
      schemaFields.map((f) => `${f.name}:${f.sqliteType}:${f.optional ? "optional" : "required"}`),
      `${model}: schema.prisma and 20261201_*_create.sql columns drifted`,
    );
  }

  // Verify every Prisma-named index across A04, A08, A09, A10, A12 exists in *_create.sql
  const expectedIndexes = [
    // A04
    { name: "Conversation_sessionStatus_idx", unique: false },
    // A08
    { name: "ChangelogReceipt_userId_key", unique: true },
    { name: "PrivacyDeletionJob_status_scheduledFor_idx", unique: false },
    { name: "PrivacyDeletionJob_userId_idx", unique: false },
    { name: "PrivacyExportJob_userId_status_idx", unique: false },
    { name: "PrivacyExportJob_expiresAt_idx", unique: false },
    { name: "DictationPreference_userId_key", unique: true },
    // A09
    { name: "KnowHowSkill_status_orgVisibility_idx", unique: false },
    { name: "KnowHowSkill_ownerId_idx", unique: false },
    { name: "KnowHowStatusEvent_skillId_createdAt_idx", unique: false },
    // A10
    { name: "User_gpuAccess_idx", unique: false },
    { name: "HpcJob_sessionId_userId_createdAt_idx", unique: false },
    { name: "HpcJob_userId_status_idx", unique: false },
    { name: "HpcPipeline_sessionId_userId_createdAt_idx", unique: false },
    { name: "HpcPipeline_userId_status_idx", unique: false },
    // A12
    { name: "AgentSessionState_archivedAtMs_idx", unique: false },
    { name: "AgentSessionState_forkedFromId_idx", unique: false },
    { name: "FeedbackConversation_conversationId_idx", unique: false },
    { name: "NpsResponse_userId_periodKey_key", unique: true },
  ];

  for (const idx of expectedIndexes) {
    const kind = idx.unique ? "UNIQUE INDEX" : "INDEX";
    const pattern = new RegExp(`CREATE ${kind} IF NOT EXISTS "${idx.name}"\\s+ON\\s+"\\w+"`);
    assert.match(allCreateSql, pattern, `missing ${kind} ${idx.name} in 20261201_*_create.sql`);
  }

  // Verify back-relations & indexes declared on existing models
  const userBlock = modelBlock(schema, "User");
  assert.match(userBlock, /\bchangelogReceipt\s+ChangelogReceipt\?/);
  assert.match(userBlock, /\bprivacyDeletionJobs\s+PrivacyDeletionJob\[\]/);
  assert.match(userBlock, /\bprivacyExportJobs\s+PrivacyExportJob\[\]/);
  assert.match(userBlock, /\bdictationPreference\s+DictationPreference\?/);
  assert.match(userBlock, /\bhpcJobs\s+HpcJob\[\]/);
  assert.match(userBlock, /\bhpcPipelines\s+HpcPipeline\[\]/);
  assert.match(userBlock, /\bnpsResponses\s+NpsResponse\[\]/);
  assert.match(userBlock, /@@index\(\[gpuAccess\]\)/);

  const convBlock = modelBlock(schema, "Conversation");
  assert.match(convBlock, /\bsessionState\s+AgentSessionState\?/);
  assert.match(convBlock, /\bfeedbackLinks\s+FeedbackConversation\[\]/);
  assert.match(convBlock, /@@index\(\[sessionStatus\]\)/);

  const feedbackBlock = modelBlock(schema, "Feedback");
  assert.match(feedbackBlock, /\bconversationLink\s+FeedbackConversation\?/);
});

test("applying all 20261201_*.sql files twice on SQLite is idempotent, keeps legacy rows, and enforces FKs/uniques", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON;");

    // Minimal pre-Wave-3F base tables with existing production-like rows
    db.exec(`
      CREATE TABLE "User" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "nickname" TEXT NOT NULL,
        "orgName" TEXT NOT NULL,
        "phone" TEXT NOT NULL
      );
      CREATE TABLE "Conversation" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "userId" TEXT NOT NULL,
        "context" TEXT NOT NULL DEFAULT '{}',
        CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      );
      CREATE TABLE "Feedback" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "userId" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "content" TEXT NOT NULL,
        CONSTRAINT "Feedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
      CREATE TABLE "UserPreference" (
        "userId" TEXT NOT NULL PRIMARY KEY,
        "improveExperience" BOOLEAN NOT NULL DEFAULT 1,
        CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
      CREATE TABLE "ConnectorState" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "userId" TEXT NOT NULL,
        "connectorKey" TEXT NOT NULL,
        "enabled" BOOLEAN NOT NULL DEFAULT 0,
        "connected" BOOLEAN NOT NULL DEFAULT 0,
        "accountLabel" TEXT NOT NULL DEFAULT '',
        CONSTRAINT "ConnectorState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);

    db.prepare(`INSERT INTO "User" ("id", "nickname", "orgName", "phone") VALUES (?, ?, ?, ?)`).run(
      "u1",
      "Alice",
      "BioLab",
      "13800000001",
    );
    db.prepare(`INSERT INTO "Conversation" ("id", "userId") VALUES (?, ?)`).run("c1", "u1");
    db.prepare(`INSERT INTO "Feedback" ("id", "userId", "title", "content") VALUES (?, ?, ?, ?)`).run(
      "f1",
      "u1",
      "Bug",
      "Details",
    );
    db.prepare(`INSERT INTO "UserPreference" ("userId") VALUES (?)`).run("u1");
    db.prepare(`INSERT INTO "ConnectorState" ("id", "userId", "connectorKey") VALUES (?, ?, ?)`).run(
      "cs1",
      "u1",
      "slack",
    );

    const files = list20261201SqlFiles();
    const additiveFiles = files.filter((f) => f.endsWith("_additive.sql"));
    const createFiles = files.filter((f) => f.endsWith("_create.sql"));

    // Run full ensure-sqlite-additive.sh sequence TWICE (idempotency check)
    for (let pass = 0; pass < 2; pass += 1) {
      for (const name of additiveFiles) {
        const entries = parseAndValidateAdditiveSql(name, readFileSync(join(SQL_DIR, name), "utf8"));
        for (const entry of entries) {
          const exists = db
            .prepare(`SELECT 1 AS ok FROM pragma_table_info(?) WHERE name = ? LIMIT 1`)
            .get(entry.table, entry.column) as { ok?: number } | undefined;
          if (!exists?.ok) {
            const before = (db.prepare(`SELECT COUNT(*) AS n FROM "${entry.table}"`).get() as { n: number }).n;
            db.exec(entry.sql);
            const after = (db.prepare(`SELECT COUNT(*) AS n FROM "${entry.table}"`).get() as { n: number }).n;
            assert.equal(after, before, `${entry.table}.${entry.column} altered row count`);
          }
        }
      }

      for (const name of createFiles) {
        const statements = parseAndValidateCreateSql(name, readFileSync(join(SQL_DIR, name), "utf8"));
        for (const stmt of statements) {
          db.exec(stmt);
        }
      }
    }

    // Legacy rows read expected defaults
    const conv = db
      .prepare(
        `SELECT "sessionStatus", "reviewStatus", "awaitingInput", "backgroundActivityJson", "activeChildCount", "waitingOnAgents"
         FROM "Conversation" WHERE "id" = 'c1'`,
      )
      .get() as Record<string, unknown>;
    assert.deepEqual(
      { ...conv },
      {
        sessionStatus: "",
        reviewStatus: "",
        awaitingInput: 0,
        backgroundActivityJson: "{}",
        activeChildCount: 0,
        waitingOnAgents: 0,
      },
    );

    const user = db.prepare(`SELECT "gpuAccess", "hpcPipelineAccess" FROM "User" WHERE "id" = 'u1'`).get() as Record<
      string,
      unknown
    >;
    assert.deepEqual({ ...user }, { gpuAccess: 0, hpcPipelineAccess: 0 });

    const pref = db.prepare(`SELECT "swarmModeTried" FROM "UserPreference" WHERE "userId" = 'u1'`).get() as Record<
      string,
      unknown
    >;
    assert.deepEqual({ ...pref }, { swarmModeTried: 0 });

    const cs = db
      .prepare(`SELECT "requiresReauthorization", "toolsJson" FROM "ConnectorState" WHERE "id" = 'cs1'`)
      .get() as Record<string, unknown>;
    assert.deepEqual({ ...cs }, { requiresReauthorization: 0, toolsJson: "[]" });

    // A09 KnowHowSkill -> KnowHowFile & KnowHowStatusEvent cascade
    db.prepare(`INSERT INTO "KnowHowSkill" ("id", "entrypoint", "updatedAt") VALUES (?, ?, ?)`).run(
      "sk1",
      "SKILL.md",
      "2026-12-01T00:00:00.000Z",
    );
    db.prepare(`INSERT INTO "KnowHowFile" ("skillId", "path", "chars", "bytes", "text") VALUES (?, ?, ?, ?, ?)`).run(
      "sk1",
      "SKILL.md",
      5,
      5,
      "hello",
    );
    db.prepare(
      `INSERT INTO "KnowHowStatusEvent" ("id", "skillId", "fromState", "toState", "action", "actorId") VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("ev1", "sk1", "private", "published", "approve_publication", "u1");
    db.prepare(`DELETE FROM "KnowHowSkill" WHERE "id" = 'sk1'`).run();
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM "KnowHowFile"`).get() as { n: number }).n, 0);
    assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM "KnowHowStatusEvent"`).get() as { n: number }).n, 0);

    // A10 HpcJob & HpcPipeline inserts + defaults
    db.prepare(
      `INSERT INTO "HpcJob" ("id", "userId", "sessionId", "toolId", "status", "adapter", "cpus", "memMb", "timeSec", "accelerator", "resultsPath")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run("hj1", "u1", "c1", "alphafold3", "queued", "mock", 4, 16384, 3600, "gpu", "/mnt/results/hj1");
    const hj = db.prepare(`SELECT "resultsJson", "paramsJson", "externalId" FROM "HpcJob" WHERE "id" = 'hj1'`).get() as Record<
      string,
      unknown
    >;
    assert.deepEqual({ ...hj }, { resultsJson: "[]", paramsJson: "{}", externalId: "" });

    db.prepare(
      `INSERT INTO "HpcPipeline" ("id", "userId", "sessionId", "name", "pipelineUrl", "revision", "status", "adapter", "workDir", "resultsPath")
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "hp1",
      "u1",
      "c1",
      "rnaseq",
      "https://github.com/nf-core/rnaseq",
      "3.14.0",
      "queued",
      "mock",
      "/mnt/work/hp1",
      "/mnt/results/hp1",
    );
    const hp = db.prepare(`SELECT "tasksJson", "reportsJson" FROM "HpcPipeline" WHERE "id" = 'hp1'`).get() as Record<
      string,
      unknown
    >;
    assert.deepEqual({ ...hp }, { tasksJson: "[]", reportsJson: "[]" });

    // A12 NpsResponse unique constraint on (userId, periodKey)
    db.prepare(
      `INSERT INTO "NpsResponse" ("id", "userId", "score", "periodKey", "createdAtMs") VALUES (?, ?, ?, ?, ?)`,
    ).run("n1", "u1", 9, "2026-Q4", 1796083200000);
    assert.throws(
      () =>
        db
          .prepare(
            `INSERT INTO "NpsResponse" ("id", "userId", "score", "periodKey", "createdAtMs") VALUES (?, ?, ?, ?, ?)`,
          )
          .run("n2", "u1", 8, "2026-Q4", 1796083200001),
      /UNIQUE/,
    );
  } finally {
    db.close();
  }
});
