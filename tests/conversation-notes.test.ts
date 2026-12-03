/**
 * 会话笔记的契约：上游 `GET|PUT /v2/sessions/{id}/notes`。
 *
 * 上游把内容落在会话工作区的 `execution_trace/NOTES.md`（见
 * docs/biomni-parity/DEEP-DIVE-20261124-auth-session.md §2.4）。我方把同样的读写
 * 语义落到 `Conversation.notes` —— 这是**有意的偏差**，报告里写明原因（A1 workdir
 * 生命周期与产物回收未定），所以这里不测「是否镜像成 .md」。
 *
 * 断言五件事：
 *   1. schema 形状：notes 非空且默认空串，notesUpdatedAt 可空；
 *   2. 迁移文件只含 shell 执行器接受的 additive 语句，且连跑两遍幂等；
 *   3. 路由语义：GET 初始为空、PUT 后 GET 一致、他人会话 404、超长 413；
 *   4. 他人会话即使 body 非法也 404（不泄露存在性 / 不泄露校验顺序）；
 *   5. 面板真的接上了服务端：800ms debounce、PUT 到 notes 端点、空态中英双语。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as additive from "../src/lib/sqlite-additive";
import {
  NOTES_MAX_LENGTH,
  parseNotesInput,
  readConversationNotes,
  writeConversationNotes,
  type NotesStore,
} from "../src/lib/conversations/notes";
import { GET, PUT } from "../src/app/api/conversations/[id]/notes/route";
import { MESSAGES } from "../src/lib/i18n/messages";

const SCHEMA = "prisma/schema.prisma";
const MIGRATION = "prisma/sql/20261125_conversation_notes_additive.sql";
const MIGRATION_DOC = "prisma/sql/20261125_conversation_notes_additive.md";
const ROUTE = "src/app/api/conversations/[id]/notes/route.ts";
const PANEL = "src/components/workbench/biomni/task/TaskDock.tsx";

function modelBlock(prismaSchema: string, model: string): string {
  const start = prismaSchema.indexOf(`model ${model} {`);
  assert.ok(start >= 0, `schema.prisma is missing model ${model}`);
  const end = prismaSchema.indexOf("\n}", start);
  assert.ok(end > start, `model ${model} has no closing brace`);
  return prismaSchema.slice(start, end);
}

type Row = { userId: string; notes: string; updatedAt: Date | null };

/** 假 store：路由语义测试不连数据库，也不依赖生成后的 Prisma 客户端。 */
function fakeStore(seed: Record<string, Row>): NotesStore {
  const rows = new Map(Object.entries(seed));
  return {
    loadOwned: async (id, userId) => {
      const row = rows.get(id);
      if (!row || row.userId !== userId) return null;
      return { notes: row.notes, notesUpdatedAt: row.updatedAt };
    },
    save: async (id, notes, at) => {
      const row = rows.get(id);
      assert.ok(row, "save must only be called for an owned row");
      row.notes = notes;
      row.updatedAt = at;
    },
  };
}

test("schema: notes defaults to an empty string, notesUpdatedAt is optional", () => {
  const conversation = modelBlock(readFileSync(SCHEMA, "utf8"), "Conversation");
  assert.match(conversation, /\bnotes\s+String\s+@default\(""\)/, 'notes must be `String @default("")`');
  assert.doesNotMatch(conversation, /\bnotes\s+String\?/, "notes must not be nullable: '' is the empty state");
  assert.match(conversation, /\bnotesUpdatedAt\s+DateTime\?/, "notesUpdatedAt must be optional (legacy rows stay NULL)");
  assert.doesNotMatch(conversation, /\bnotes(UpdatedAt)?\s+[^\n]*@map/, "column names must match the migration");
});

test("migration: additive only, with the markers the deploy runner requires", () => {
  const sql = readFileSync(MIGRATION, "utf8");
  const statements = sql
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("--"));
  assert.deepEqual(statements, [
    'ALTER TABLE "Conversation" ADD COLUMN "notes" TEXT NOT NULL DEFAULT \'\';',
    'ALTER TABLE "Conversation" ADD COLUMN "notesUpdatedAt" DATETIME;',
  ]);
  for (const marker of ["Conversation.notes", "Conversation.notesUpdatedAt"]) {
    assert.match(sql, new RegExp(`^-- column ${marker.replace(".", "\\.")}$`, "m"), `missing marker ${marker}`);
  }
  // 文件名必须是 *_additive.sql，否则 deploy.sh 的 prepare_release 不会收集它。
  assert.match(MIGRATION, /_additive\.sql$/);
  assert.ok(readFileSync(MIGRATION_DOC, "utf8").includes("execution_trace/NOTES.md"), "doc must state the upstream file");
});

test("migration: the production runner applies it twice without error and keeps written notes", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec('CREATE TABLE "Conversation" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "title" TEXT)');
    db.prepare('INSERT INTO "Conversation" ("id", "userId", "title") VALUES (?, ?, ?)').run("legacy", "u1", "老会话");

    // 生产路径会跑内置的旧迁移 + 每个 *_additive.sql；解析器要求 Project.species
    // 在集合里，所以这里按同样顺序拼起来（缺表会 skipped-no-table，不报错）。
    const sql = `${additive.loadAdditiveSqliteSql()}\n${readFileSync(MIGRATION, "utf8")}`;
    const executor: additive.SqliteExecutor = {
      query: async (statement: string) => db.prepare(statement).all() as unknown,
      execute: async (statement: string) => {
        db.prepare(statement).run();
      },
    };

    const first = await additive.applyAdditiveSqliteColumns(executor, sql);
    for (const column of ["notes", "notesUpdatedAt"]) {
      const row = first.find((entry) => entry.table === "Conversation" && entry.column === column);
      assert.equal(row?.action, "added", `${column} must be added to a legacy DB`);
      assert.equal(row?.rows, 1, "ADD COLUMN must not rewrite rows");
    }

    const legacy = db
      .prepare('SELECT "notes", "notesUpdatedAt" FROM "Conversation" WHERE "id" = ?')
      .get("legacy") as { notes: string; notesUpdatedAt: number | null };
    assert.equal(legacy.notes, "", "legacy rows read as the empty note");
    assert.equal(legacy.notesUpdatedAt, null, "legacy rows have no write timestamp");

    db.prepare('UPDATE "Conversation" SET "notes" = ?, "notesUpdatedAt" = ? WHERE "id" = ?').run(
      "## 结果速记",
      1_760_000_000_000,
      "legacy",
    );
    const second = await additive.applyAdditiveSqliteColumns(executor, sql);
    for (const column of ["notes", "notesUpdatedAt"]) {
      const row = second.find((entry) => entry.table === "Conversation" && entry.column === column);
      assert.equal(row?.action, "present", "re-running must be a no-op");
    }
    const kept = db
      .prepare('SELECT "notes", "notesUpdatedAt" FROM "Conversation" WHERE "id" = ?')
      .get("legacy") as { notes: string; notesUpdatedAt: number | null };
    assert.equal(kept.notes, "## 结果速记", "an existing note must survive a re-run");
    assert.equal(kept.notesUpdatedAt, 1_760_000_000_000);
  } finally {
    db.close();
  }
});

test("notes: GET starts empty, PUT then GET returns exactly what was written", async () => {
  const store = fakeStore({ c1: { userId: "u1", notes: "", updatedAt: null } });

  const initial = await readConversationNotes(store, "c1", "u1");
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body, { notes: "", content: "", updatedAt: null });

  const written = "## 差异基因\n\n- FDR < 0.05\n- 共 312 个\n";
  const put = await writeConversationNotes(store, "c1", "u1", { notes: written });
  assert.equal(put.status, 200);
  assert.equal(put.body.notes, written);
  // 上游报文字段名是 `content`：同一份内容两个名字都回，移植过来的客户端能直读。
  assert.equal(put.body.content, written);
  assert.match(String(put.body.updatedAt), /^\d{4}-\d{2}-\d{2}T/);

  const after = await readConversationNotes(store, "c1", "u1");
  assert.deepEqual(after.body, put.body, "GET must return the same shape the PUT returned");

  // 清空是合法写入，不是「删笔记」的特例：上游清空后回读为空。
  const cleared = await writeConversationNotes(store, "c1", "u1", { notes: "" });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await readConversationNotes(store, "c1", "u1")).body.notes, "");
});

test("notes: another user's task is 404 for GET and PUT, even with an invalid body", async () => {
  const store = fakeStore({ c1: { userId: "u1", notes: "我的笔记", updatedAt: null } });

  const read = await readConversationNotes(store, "c1", "u2");
  assert.equal(read.status, 404, "a stranger must not learn the task exists");
  assert.equal(read.body.error, "conversation_not_found");

  const write = await writeConversationNotes(store, "c1", "u2", { notes: "覆盖" });
  assert.equal(write.status, 404);
  // 校验顺序不能泄露 id 是否存在：非法 body + 他人的 id 仍然是 404，不是 400。
  const invalid = await writeConversationNotes(store, "c1", "u2", { notes: 42 });
  assert.equal(invalid.status, 404);
  const missing = await readConversationNotes(store, "nope", "u1");
  assert.equal(missing.status, 404);

  assert.equal((await readConversationNotes(store, "c1", "u1")).body.notes, "我的笔记", "a rejected write must not mutate");
});

test("notes: more than 100k chars is 413, the boundary is allowed, non-strings are 400", async () => {
  const store = fakeStore({ c1: { userId: "u1", notes: "", updatedAt: null } });

  const tooLong = await writeConversationNotes(store, "c1", "u1", { notes: "x".repeat(NOTES_MAX_LENGTH + 1) });
  assert.equal(tooLong.status, 413);
  assert.equal(tooLong.body.error, "notes_too_large");
  assert.equal((await readConversationNotes(store, "c1", "u1")).body.notes, "", "a rejected write must not save a prefix");

  const atLimit = await writeConversationNotes(store, "c1", "u1", { notes: "y".repeat(NOTES_MAX_LENGTH) });
  assert.equal(atLimit.status, 200);

  assert.equal(parseNotesInput(null).ok, false);
  assert.equal(parseNotesInput({ notes: 123 }).ok, false);
  assert.equal(parseNotesInput({ content: "上游字段名" }).ok, true, "upstream spells the field `content`");
  const bad = await writeConversationNotes(store, "c1", "u1", { notes: 123 });
  assert.equal(bad.status, 400);
});

test("route wiring: auth comes from the session, not the body", () => {
  assert.equal(typeof GET, "function");
  assert.equal(typeof PUT, "function");
  const source = readFileSync(ROUTE, "utf8");
  assert.match(source, /requireLinkedUser\(req\)/, "must resolve the user from the session");
  assert.match(source, /userId instanceof NextResponse/, "auth failures must short-circuit");
  assert.match(source, /readConversationNotes|writeConversationNotes/, "route must delegate to the shared semantics");
  assert.match(source, /params: Promise<\{ id: string \}>/, "id comes from the path");
  assert.doesNotMatch(source, /body\.userId|raw\.userId/, "never trust a userId from the request body");
});

test("panel: server-backed with an 800ms debounce and bilingual empty state", () => {
  const panel = readFileSync(PANEL, "utf8");
  assert.match(panel, /export const NOTES_SAVE_DEBOUNCE_MS = 800;/, "800ms is the agreed debounce");
  assert.match(panel, /`\/api\/conversations\/\$\{encodeURIComponent\(conversationId\)\}\/notes`/, "reads/writes the notes route");
  assert.match(panel, /method: "PUT"/, "saves with PUT");
  assert.match(panel, /panel\.notesSyncHint/, "empty state mentions account sync");
  assert.match(panel, /store: "no-store"|cache: "no-store"/, "must not serve a stale note from the HTTP cache");
  // 旧的纯本地 350ms 定时保存不能再回来。
  assert.doesNotMatch(panel, /window\.localStorage\.setItem\(key, text\)/);
  assert.ok(MESSAGES.zh["panel.notesSyncHint"].length > 0);
  assert.ok(MESSAGES.en["panel.notesSyncHint"].length > 0);
  assert.notEqual(MESSAGES.zh["panel.notesSyncHint"], MESSAGES.en["panel.notesSyncHint"]);
});
