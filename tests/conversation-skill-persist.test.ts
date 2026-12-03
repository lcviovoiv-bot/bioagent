/**
 * 任务顶栏技能标签的持久化契约。
 *
 * 背景：顶栏技能只从 `?skill=`（URL）和草稿页内存 state 来，刷新/换标签页/从
 * 侧栏重新打开会话都会丢标签。修法是把技能写进 `Conversation.skill`，会话详情
 * 接口带回来，前端当兜底。
 *
 * 这个文件断言四件独立的事，任何一件被回退都会真的失败：
 *   1. Prisma schema 里 `Conversation.skill` 存在且可空（不是必填、不带默认值）；
 *   2. 迁移 SQL 是纯 additive 的 `ADD COLUMN`，且用生产执行器重复跑两遍幂等，
 *      老行保持 NULL；
 *   3. 引擎在"本轮带技能、会话还没有技能"时写库，且只写一次；
 *   4. 读模型/接口/前端兜底链都接上了这一列。
 *
 * 注意：这里是静态源码断言 + 内存 SQLite 真跑迁移，不起服务、不连 dev.db。
 * 真库上的端到端写入由手测覆盖（见交付说明），不要把这个文件当成端到端测试。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as additive from "../src/lib/sqlite-additive";

const SCHEMA = "prisma/schema.prisma";
const MIGRATION = "prisma/sql/20261124_conversation_skill_additive.sql";
const MIGRATION_DOC = "prisma/sql/20261124_conversation_skill.md";

/** 折叠空白后再断言，避免为了让测试过而写死缩进。 */
function source(path: string): string {
  return readFileSync(path, "utf8").replace(/\s+/g, " ");
}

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

test("Conversation.skill exists and is nullable (never backfilled)", () => {
  const conversation = modelBlock(readFileSync(SCHEMA, "utf8"), "Conversation");
  assert.match(conversation, /\bskill\s+String\?/, "Conversation.skill must be an optional String");
  assert.doesNotMatch(conversation, /\bskill\s+String(?!\?)/, "Conversation.skill must not be required");
  assert.doesNotMatch(conversation, /\bskill\s+String\?[^\n]*@default/, "no default: legacy rows stay NULL");
  // 别名/映射必须与迁移脚本里的列名一致，否则读路径查的是一个不存在的列。
  assert.doesNotMatch(conversation, /\bskill\s+String\?[^\n]*@map/, "column name must stay `skill`");
});

test("migration SQL is additive only, with the marker the deploy runner requires", () => {
  const sql = readFileSync(MIGRATION, "utf8");
  const statements = sql
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
  assert.deepEqual(statements, ['ALTER TABLE "Conversation" ADD COLUMN "skill" TEXT;']);
  // deploy/tencent-cloud/ensure-sqlite-additive.sh 逐行匹配这两种形态；任何其它
  // 写法（DROP / UPDATE / 重建表 / NOT NULL 无默认值）都会让它 die。
  assert.match(sql, /^-- column Conversation\.skill$/m, "the runner pairs the ALTER with this marker");
  for (const line of statements) {
    assert.match(line, /^ALTER TABLE "[A-Za-z_][A-Za-z0-9_]*" ADD COLUMN "[A-Za-z_][A-Za-z0-9_]*" (TEXT|DATETIME);$/);
  }
  // 文件名必须以 _additive.sql 结尾，`deploy.sh` 的 prepare_release 才会收集它；
  // 叫 *_additive 以外的名字等于这条迁移永远不会被自动执行。
  assert.match(MIGRATION, /_additive\.sql$/);
  // 说明文件与迁移同名前缀，运维按惯例能对上。
  assert.equal(readFileSync(MIGRATION_DOC, "utf8").length > 0, true);
});

test("the production additive runner applies the migration idempotently and keeps legacy rows NULL", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    // 迁移前的表：只有老行，没有 skill 列。
    db.exec('CREATE TABLE "Conversation" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "title" TEXT)');
    db.prepare('INSERT INTO "Conversation" ("id", "userId", "title") VALUES (?, ?, ?)').run("legacy", "u1", "老会话");

    // 生产路径：启动/发布期的可加列执行器会读全部 *_additive.sql。这里把老的
    // 内置文件一起传进去（解析器要求 Project.species 在集合里），再加本文件的 SQL。
    const sql = `${additive.loadAdditiveSqliteSql()}\n${readFileSync(MIGRATION, "utf8")}`;
    const executor = sqlExecutor(db);

    const first = await additive.applyAdditiveSqliteColumns(executor, sql);
    const added = first.find((row) => row.table === "Conversation" && row.column === "skill");
    assert.equal(added?.action, "added");
    assert.equal(added?.rows, 1, "ADD COLUMN must not change the row count");

    const columns = db.prepare(`SELECT name, type, "notnull" AS nn FROM pragma_table_info('Conversation')`).all() as Array<{
      name: string;
      type: string;
      nn: number;
    }>;
    const skill = columns.find((column) => column.name === "skill");
    assert.equal(skill?.type, "TEXT");
    assert.equal(skill?.nn, 0, "skill must be nullable");

    const before = db.prepare('SELECT "skill" FROM "Conversation" WHERE "id" = ?').get("legacy") as { skill: unknown };
    assert.equal(before.skill, null, "legacy rows must stay NULL, never invented");

    // 用户发起带技能的会话：写入后第二遍执行不能覆盖、不能报错。
    db.prepare('UPDATE "Conversation" SET "skill" = ? WHERE "id" = ?').run("rna-seq", "legacy");
    const second = await additive.applyAdditiveSqliteColumns(executor, sql);
    const present = second.find((row) => row.table === "Conversation" && row.column === "skill");
    assert.equal(present?.action, "present", "re-running must be a no-op");
    const after = db.prepare('SELECT "skill" FROM "Conversation" WHERE "id" = ?').get("legacy") as { skill: unknown };
    assert.equal(after.skill, "rna-seq", "an existing value must survive a re-run");
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS n FROM "Conversation"').get() as { n: number }).n,
      1,
      "migration must never rewrite/drop rows",
    );
  } finally {
    db.close();
  }
});

test("a non-additive change to the same column is rejected by the parser", () => {
  // 反向对照：证明上面的断言不是恒真 —— 同样的标记配 DROP 会被解析器拒绝。
  assert.throws(
    () => additive.parseAdditiveSqliteSql('-- column Conversation.skill\nALTER TABLE "Conversation" DROP COLUMN "skill";'),
    /non-additive/,
  );
});

test("the chat engine writes the turn skill once, only when the thread has none", () => {
  const engine = source("src/lib/agent/engine.ts");
  assert.match(engine, /\bconst turnSkill = input\.skills\?\.map\(\(skill\) => skill\.trim\(\)\)\.find\(\(skill\) => skill\.length > 0\);/);
  assert.match(
    engine,
    /if \(turnSkill && !conv\.skill\) \{ await prisma\.conversation\.updateMany\(\{ where: \{ id: conv\.id, userId: input\.userId, skill: null \}, data: \{ skill: turnSkill \},? \}\);/,
    // /api/chat 与 /api/chat/stream 都走 runZhisheng；写库必须在这里，且只能写一次。
    "runZhisheng must persist the turn skill when the thread has none",
  );
});

test("the conversation read model returns skill to both GET endpoints", () => {
  const view = source("src/lib/agent/chat-message-view.ts");
  assert.match(view, /select: \{ id: true, title: true, projectId: true, createdAt: true, skill: true \}/);
  assert.match(view, /skill: conversation\.skill \?\? null/);
  assert.match(view, /type ConversationView = \{/);
  const chatRoute = source("src/app/api/chat/route.ts");
  assert.match(chatRoute, /return NextResponse\.json\(\{ conversationExists: true, conversation: view\.conversation, messages: view\.messages \}\)/);
  // 侧栏任务面板用的是另一个接口，但读的是同一个 loadConversationView。
  const byId = source("src/app/api/conversations/[id]/route.ts");
  assert.match(byId, /conversation: view\.conversation/);
});

test("the task topbar falls back to the persisted skill before the in-memory draft", () => {
  const shell = source("src/components/workbench/biomni/task/TaskShell.tsx");
  assert.match(shell, /const displaySkill = captured\?\.skill \?\? topbarSkill \?\? sessionSkill \?\? draftSkill \?\? undefined;/);
  // 兜底值必须真的来自会话详情，而不是别的猜测。
  assert.match(shell, /data\.conversation && typeof data\.conversation\.skill === "string" && data\.conversation\.skill \? data\.conversation\.skill : null/);
  assert.match(shell, /setSessionSkill\(persistedSkill\)/);
});

test("a forked task carries the skill over (fork is reachable from the task page)", () => {
  const fork = source("src/app/api/conversations/[id]/fork/route.ts");
  assert.match(fork, /select: \{ id: true, title: true, projectId: true, skill: true \}/);
  assert.match(fork, /skill: conversation\.skill/);
});

/**
 * 真库写入（临时库，一次性）：
 *   `/api/chat` 携带 skills 建会话 → Conversation.skill 落库；
 *   第二轮换一个 skill 不会改写（标签描述"这个分析是怎么开始的"）；
 *   会话详情 GET 把它带回来，前端才有兜底可用。
 *
 * 数据库由 `prisma migrate diff --from-empty` 生成 DDL 后建在 mkdtemp 里，
 * 不碰仓库的 dev.db，也不跑 `prisma db push`（退役表只存在于生产/开发库）。
 */
const OWNER = "u-skill-persist-owner";

test("a skill-carrying chat turn persists the skill once and the read API returns it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "biomni-skill-persist-"));
  const dbFile = join(directory, "skill-persist.db");
  const dbUrl = "file:" + dbFile.replaceAll("\\", "/");
  const previousUrl = process.env.DATABASE_URL;

  // 完整 schema 的 DDL：离线 diff，不写任何既有库。
  const ddl = execFileSync(
    process.execPath,
    [
      resolve("node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema-datamodel",
      "prisma/schema.prisma",
      "--script",
    ],
    { encoding: "utf8" },
  );
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(ddl);
  } finally {
    db.close();
  }

  process.env.DATABASE_URL = dbUrl;
  process.env.BIOMNI_CHAT_LLM = "0";
  process.env.BIOMNI_AGENT_PIPELINES = "";
  process.env.HPC_ADAPTER = "mock";
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.LLM_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    await prisma.user.create({
      data: { id: OWNER, nickname: OWNER, orgName: "skill", phone: "13900009501", wallet: { create: { availableFen: 500_000, frozenFen: 0 } } },
    });
    const auth = await import("../src/lib/auth");
    const token = await auth.createUserSession(OWNER);
    const chatRoute = await import("../src/app/api/chat/route");

    const post = async (query: string, skills: string[]) => {
      const request = new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-auth-token": token, "x-user-id": OWNER },
        body: JSON.stringify({ query, skills }),
      });
      return chatRoute.POST(request);
    };

    const first = await post("帮我做个 RNA-seq 差异分析", ["rna-seq"]);
    assert.equal(first.status, 200, "a skill-carrying turn must still answer normally");
    const firstBody = (await first.json()) as { conversationId?: string };
    const conversationId = firstBody.conversationId;
    assert.ok(conversationId, "the turn must report its conversation id");

    const stored = await prisma.conversation.findFirstOrThrow({ where: { id: conversationId }, select: { skill: true } });
    assert.equal(stored.skill, "rna-seq", "the turn skill must be written to the thread");

    // 第二轮带了另一个 skill：既有值不能被改写（写一次语义）。
    const second = await post("继续", ["proteomics"]);
    assert.equal(second.status, 200);
    const reread = await prisma.conversation.findFirstOrThrow({ where: { id: conversationId }, select: { skill: true } });
    assert.equal(reread.skill, "rna-seq", "later turns must not overwrite the thread's original skill");

    // 读接口：任务页刷新后就是靠这个值把顶栏标签捡回来。
    const get = await chatRoute.GET(
      new Request(`http://localhost/api/chat?conversationId=${encodeURIComponent(conversationId)}`, {
        headers: { "x-auth-token": token, "x-user-id": OWNER },
      }),
    );
    const getBody = (await get.json()) as { conversation?: { skill?: string | null } };
    assert.equal(getBody.conversation?.skill, "rna-seq");

    // 没带技能的会话保持 NULL：不backfill、不猜一个默认技能。
    const noSkill = await post("你好", []);
    const noSkillBody = (await noSkill.json()) as { conversationId?: string };
    const blank = await prisma.conversation.findFirstOrThrow({
      where: { id: noSkillBody.conversationId ?? "" },
      select: { skill: true },
    });
    assert.equal(blank.skill, null);
  } finally {
    await prisma.$disconnect().catch(() => undefined);
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* 临时目录交给系统回收 */
    }
  }
});
;
