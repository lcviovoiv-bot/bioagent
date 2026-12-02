import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { deriveMessageColumns, nextMessageIndexBase } from "../src/lib/agent/message-columns";

/**
 * 本套件不启动 Prisma Client：node_modules 是指向主仓的 junction，schema 里刚
 * 加的列还没生成到那份 client 上（跑 `prisma generate` 会污染主仓）。因此迁移
 * 重放与排序分页都用 sqlite3 CLI 对真实 SQLite 文件断言——它们本来也是 SQL 契约。
 */

const root = process.cwd();
const migration = join(root, "prisma", "sql", "20261202_message_columns_additive.sql");
const ensureScript = join(root, "deploy", "tencent-cloud", "ensure-sqlite-additive.sh");
const dbPath = join(root, "prisma", `message-columns-${process.pid}.db`).replace(/\\/g, "/");

function sqlite(sql: string): string {
  return execFileSync("sqlite3", [dbPath, sql], { encoding: "utf8" }).trim();
}

/** 上游 56 键的完整样本（缺值一律 null，键不省略）。 */
function upstreamPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const keys = [
    "app_context", "attached_files", "attached_resources", "attached_skills", "author",
    "citations", "clarification_questions", "clarification_response", "content", "created_at",
    "created_skills", "creation_context", "error", "execution_time_ms", "follow_up_questions",
    "is_auto_resolved", "is_clarification_response", "is_system_delegated", "is_visible", "llm",
    "message_id", "message_index", "message_kind", "model_profile", "molecular_data_confirmation",
    "notebook_cells", "parent_tool_call_id", "plan_review", "raw_token_usage", "referenced_tasks",
    "reminder_key", "reminder_payload", "result_files", "sandbox_metadata_id",
    "skill_load_confirmation", "source_documents", "subagent_display_name", "subagent_done",
    "subagent_id", "subagent_message_index", "subagent_name", "subagent_parent_run_id",
    "subagent_root_run_id", "subagent_run_id", "subagent_run_mode", "subagent_type",
    "subagent_write_scope", "system_event_type", "system_metadata", "tokens_used", "tool_call_id",
    "tool_calls", "tool_name", "trace_visibility", "type", "ui_type",
  ];
  assert.equal(keys.length, 56);
  const payload: Record<string, unknown> = Object.fromEntries(keys.map((key) => [key, null]));
  Object.assign(payload, {
    message_id: "msg_0123456789abcdef",
    type: "tool",
    content: "result text",
    creation_context: "conversation",
    created_at: "2026-12-02T10:00:00.000000",
    message_index: 7,
    message_kind: "tool_result",
    tool_call_id: "chatcmpl-tool-abc123",
    tool_name: "Write",
    parent_tool_call_id: "chatcmpl-tool-parent",
    system_event_type: "session_interrupted",
    tokens_used: 4229,
    is_visible: false,
  });
  return { ...payload, ...overrides };
}

describe("deriveMessageColumns", () => {
  it("maps the 9 column-bearing keys out of a 56-key payload", () => {
    const derived = deriveMessageColumns(JSON.stringify(upstreamPayload()), { index: 7 });
    assert.deepEqual(derived, {
      messageIndex: 7,
      externalId: "msg_0123456789abcdef",
      kind: "tool_result",
      toolCallId: "chatcmpl-tool-abc123",
      toolName: "Write",
      parentToolCallId: "chatcmpl-tool-parent",
      systemEventType: "session_interrupted",
      tokensUsed: 4229,
      isVisible: false,
    });
  });

  it("falls back to migration defaults when keys are absent or corrupt", () => {
    assert.deepEqual(deriveMessageColumns(undefined, { index: 1 }), {
      messageIndex: 1,
      externalId: null,
      kind: "",
      toolCallId: null,
      toolName: null,
      parentToolCallId: null,
      systemEventType: "",
      tokensUsed: 0,
      isVisible: true,
    });
    assert.deepEqual(deriveMessageColumns("not json", { index: 0 }), {
      messageIndex: 0,
      externalId: null,
      kind: "",
      toolCallId: null,
      toolName: null,
      parentToolCallId: null,
      systemEventType: "",
      tokensUsed: 0,
      isVisible: true,
    });
  });

  it("only hides a message when is_visible is explicitly false", () => {
    assert.equal(deriveMessageColumns(JSON.stringify({ is_visible: null }), { index: 1 }).isVisible, true);
    assert.equal(deriveMessageColumns(JSON.stringify({ is_visible: true }), { index: 1 }).isVisible, true);
    assert.equal(deriveMessageColumns(JSON.stringify({ is_visible: false }), { index: 1 }).isVisible, false);
    assert.equal(deriveMessageColumns(JSON.stringify({ isVisible: false }), { index: 1 }).isVisible, false);
  });

  it("accepts camelCase aliases and refuses non-positive token counts", () => {
    const derived = deriveMessageColumns(
      JSON.stringify({
        messageKind: "assistant_answer",
        toolCallId: "call-1",
        toolName: "Bash",
        parentToolCallId: "call-0",
        systemEventType: "machines_hibernated",
        tokensUsed: -3,
        id: "not-an-upstream-id",
      }),
      { index: 2 },
    );
    assert.equal(derived.kind, "assistant_answer");
    assert.equal(derived.toolCallId, "call-1");
    assert.equal(derived.toolName, "Bash");
    assert.equal(derived.parentToolCallId, "call-0");
    assert.equal(derived.systemEventType, "machines_hibernated");
    assert.equal(derived.tokensUsed, 0);
    assert.equal(derived.externalId, null);
  });

  it("takes a msg_<hex> id only when it has the upstream shape", () => {
    assert.equal(
      deriveMessageColumns(JSON.stringify({ id: "msg_deadbeef01" }), { index: 1 }).externalId,
      "msg_deadbeef01",
    );
    assert.equal(deriveMessageColumns(JSON.stringify({ id: "cuid_local" }), { index: 1 }).externalId, null);
  });
});

describe("Message additive migration (real SQLite)", () => {
  before(() => {
    mkdirSync(join(root, "prisma"), { recursive: true });
    rmSync(dbPath, { force: true });
    // 先用当前 schema 建出全部表，再把本轮的 9 列 DROP 掉，得到一份「迁移前」
    // 的真实旧库——比手搓一张 Message 更接近线上（additive 脚本还会给别的表
    // 建索引，缺表会直接报错）。
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      cwd: root,
      env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
      stdio: "pipe",
    });
    for (const column of [
      "messageIndex", "externalId", "kind", "toolCallId", "toolName",
      "parentToolCallId", "systemEventType", "tokensUsed", "isVisible",
    ]) {
      sqlite(`ALTER TABLE "Message" DROP COLUMN "${column}";`);
    }
    sqlite(`
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt") VALUES ('old-1','legacy','user','hi','2026-11-01 09:00:00');
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt") VALUES ('old-2','legacy','assistant','hello','2026-11-01 09:00:01');
    `);
  });

  after(() => {
    rmSync(dbPath, { force: true });
    rmSync(`${dbPath}-journal`, { force: true });
  });

  function runMigration(): string {
    return execFileSync("bash", [ensureScript, dbPath], {
      encoding: "utf8",
      env: { ...process.env, SQL_FILE: migration },
    });
  }

  it("adds all 9 columns once, then reports ok without touching rows", () => {
    const first = runMigration();
    for (const column of [
      "messageIndex", "externalId", "kind", "toolCallId", "toolName",
      "parentToolCallId", "systemEventType", "tokensUsed", "isVisible",
    ]) {
      assert.match(first, new RegExp(`added Message\\.${column} rows=2`), column);
    }
    assert.equal(sqlite('SELECT COUNT(*) FROM "Message";'), "2");

    const second = runMigration();
    assert.ok(second.includes("ok Message.messageIndex"), second);
    assert.ok(!second.includes("added Message."), second);
    assert.equal(sqlite('SELECT COUNT(*) FROM "Message";'), "2");
  });

  it("keeps legacy rows at defaults (index 0, visible, unknown tokens)", () => {
    assert.equal(
      sqlite(
        'SELECT messageIndex || \'|\' || kind || \'|\' || tokensUsed || \'|\' || isVisible FROM "Message" WHERE id=\'old-1\';',
      ),
      "0||0|1",
    );
    assert.equal(sqlite('SELECT COUNT(*) FROM pragma_table_info(\'Message\') WHERE name=\'externalId\';'), "1");
  });

  it("paginates by messageIndex when three rows share one second", () => {
    sqlite(`
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt","messageIndex")
        VALUES ('m1','c1','user','one','2026-12-02 10:00:00',1);
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt","messageIndex")
        VALUES ('m2','c1','assistant','two','2026-12-02 10:00:00',2);
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt","messageIndex")
        VALUES ('m3','c1','tool','three','2026-12-02 10:00:00',3);
    `);
    // 与 GET /tasks/{id}/messages 的游标谓词、ORDER BY 完全一致：after=m1, limit=1。
    const next = sqlite(`
      SELECT id FROM "Message"
      WHERE "conversationId"='c1' AND (
        "messageIndex" > 1
        OR ("messageIndex" = 1 AND "createdAt" > '2026-12-02 10:00:00')
        OR ("messageIndex" = 1 AND "createdAt" = '2026-12-02 10:00:00' AND "id" > 'm1')
      )
      ORDER BY "messageIndex" ASC, "createdAt" ASC, "id" ASC
      LIMIT 1;
    `);
    assert.equal(next, "m2");
    assert.equal(
      sqlite(`
        SELECT group_concat(id, ',') FROM (
          SELECT id FROM "Message" WHERE "conversationId"='c1'
          ORDER BY "messageIndex" ASC, "createdAt" ASC, "id" ASC
        );
      `),
      "m1,m2,m3",
    );
  });

  it("falls back to createdAt+id for a conversation written before the migration", () => {
    sqlite(`
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt")
        VALUES ('l2','legacy','user','later','2026-12-02 10:00:01');
      INSERT INTO "Message" ("id","conversationId","role","content","createdAt")
        VALUES ('l1','legacy','user','earlier','2026-12-02 10:00:00');
    `);
    assert.equal(
      sqlite(`
        SELECT group_concat(id, ',') FROM (
          SELECT id FROM "Message" WHERE "conversationId"='legacy'
          ORDER BY "createdAt" ASC, "id" ASC
        );
      `),
      "old-1,old-2,l1,l2",
    );
  });

  it("allocates from max(messageIndex) and falls back to count for legacy rows", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const client = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
    try {
      // c1 已有 1/2/3，下一个是 4；legacy 全是 0，退回 count(*)=4。
      assert.equal(await nextMessageIndexBase("c1", client), 3);
      assert.equal(await nextMessageIndexBase("legacy", client), 4);
    } finally {
      await client.$disconnect();
    }
  });
});
