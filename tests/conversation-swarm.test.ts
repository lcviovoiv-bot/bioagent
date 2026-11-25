/**
 * Biomni Swarm slice 1 的契约测试：会话字段 + 迁移 + 只读 child-tree + 入参透传。
 *
 * 本轮**只做形状**：`agent_swarm` 只在为 true 时落库，child-tree 按真契约
 * （`{session_status, nodes[]}`）返回但数据面为空（没有 swarm 执行器）。
 * 证据与边界见 docs/biomni-parity/SPEC-20261125-swarm-slice1.md。
 *
 * 断言五件事：
 *   1. schema：四个字段的默认值/可空性不改变单会话语义（默认 false / NULL / 0）；
 *   2. 迁移：只含 additive 语句，连跑两遍幂等，老行读 false/0/NULL；
 *   3. 入参：`agent_swarm` 严格布尔，`"true"`/1/null 是 400；camelCase 同样接受；
 *   4. child-tree：形状、状态映射、鉴权（未登录 401）、只导 GET；
 *   5. 写路径：只有 `=== true` 才把 `agentSwarm` 写进 create data。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as additive from "../src/lib/sqlite-additive";
import {
  childTreeBody,
  isSwarmSession,
  parseAgentSwarm,
  sessionStatusOf,
  toChildTreeNode,
} from "../src/lib/conversations/swarm";
import { GET } from "../src/app/api/conversations/[id]/child-tree/route";

const SCHEMA = "prisma/schema.prisma";
const MIGRATION = "prisma/sql/20261125_conversation_swarm_additive.sql";
const MIGRATION_DOC = "prisma/sql/20261125_conversation_swarm_additive.md";
const ROUTE = "src/app/api/conversations/[id]/child-tree/route.ts";
const ENGINE = "src/lib/agent/engine.ts";
const CHAT_ROUTE = "src/app/api/chat/route.ts";
const STREAM_ROUTE = "src/app/api/chat/stream/route.ts";

function modelBlock(prismaSchema: string, model: string): string {
  const start = prismaSchema.indexOf(`model ${model} {`);
  assert.ok(start >= 0, `schema.prisma is missing model ${model}`);
  const end = prismaSchema.indexOf("\n}", start);
  assert.ok(end > start, `model ${model} has no closing brace`);
  return prismaSchema.slice(start, end);
}

function sqlExecutor(db: DatabaseSync): additive.SqliteExecutor {
  return {
    query: async (sql) => db.prepare(sql).all() as unknown[],
    execute: async (sql) => {
      db.exec(sql);
    },
  };
}

test("schema: swarm 字段的默认值保持单会话语义", () => {
  const conversation = modelBlock(readFileSync(SCHEMA, "utf8"), "Conversation");
  assert.match(conversation, /\bagentSwarm\s+Boolean\s+@default\(false\)/, "agentSwarm must default to false");
  assert.match(conversation, /\bparentSessionId\s+String\?/, "parentSessionId must be nullable (root sessions have none)");
  assert.match(conversation, /\brootSessionId\s+String\?/, "rootSessionId must be nullable");
  assert.match(conversation, /\bdescendantCount\s+Int\s+@default\(0\)/, "descendantCount must default to 0");
  // 老会话没有这些列时读到的就是 false / NULL / NULL / 0，所以单会话行为不变。
  assert.doesNotMatch(conversation, /\bagentSwarm\s+Boolean\?/, "a nullable switch would have three states");
  assert.doesNotMatch(conversation, /\bdescendantCount\s+Int\?/, "a nullable count would need a NULL branch everywhere");
  // 子会话列举与反查整棵树都要走索引，不能全表扫。
  assert.match(conversation, /@@index\(\[parentSessionId\]\)/, "child lookup needs an index");
  assert.match(conversation, /@@index\(\[rootSessionId\]\)/, "root lookup needs an index");
  // 列名必须与迁移一致（没有 @map）。
  assert.doesNotMatch(conversation, /\b(agentSwarm|parentSessionId|rootSessionId|descendantCount)\s+[^\n]*@map/);
});

test("migration: additive 形态，跑两遍幂等，老行读 false/0/NULL", async () => {
  assert.ok(existsSync(MIGRATION), "the additive migration must be collected by deploy.sh");
  assert.ok(existsSync(MIGRATION_DOC), "every additive migration ships a doc");
  const migration = readFileSync(MIGRATION, "utf8");
  // 执行器只认这几种形态；DROP/重建表一律会被它拒绝。
  assert.doesNotMatch(migration, /DROP\s+(COLUMN|TABLE)/i);
  for (const column of ["agentSwarm", "parentSessionId", "rootSessionId", "descendantCount"]) {
    assert.match(migration, new RegExp(`^-- column Conversation\\.${column}$`, "m"), `missing marker for ${column}`);
  }

  const db = new DatabaseSync(":memory:");
  try {
    // 只建最小表：老库里的 Conversation 只有 id，四个新列都还不存在。
    db.exec(`CREATE TABLE "Conversation" ("id" TEXT PRIMARY KEY); INSERT INTO "Conversation" ("id") VALUES ('legacy'), ('legacy2');`);
    const sql = `${additive.loadAdditiveSqliteSql()}\n${migration}`;
    const executor = sqlExecutor(db);

    const first = await additive.applyAdditiveSqliteColumns(executor, sql);
    const added = first.filter((row) => row.table === "Conversation");
    assert.deepEqual(
      added.map((row) => `${row.column}:${row.action}`),
      ["agentSwarm:added", "parentSessionId:added", "rootSessionId:added", "descendantCount:added"],
    );

    const legacy = db
      .prepare('SELECT "agentSwarm", "parentSessionId", "rootSessionId", "descendantCount" FROM "Conversation" WHERE "id" = ?')
      .get("legacy") as { agentSwarm: number; parentSessionId: string | null; rootSessionId: string | null; descendantCount: number };
    assert.equal(legacy.agentSwarm, 0, "a legacy row must read as not-swarm");
    assert.equal(legacy.parentSessionId, null, "a legacy row is a root, not a child");
    assert.equal(legacy.rootSessionId, null);
    assert.equal(legacy.descendantCount, 0);

    // 第二遍：全部 present，不许改行数、不许报错。
    const second = await additive.applyAdditiveSqliteColumns(executor, sql);
    assert.deepEqual(
      second.filter((row) => row.table === "Conversation").map((row) => row.action),
      ["present", "present", "present", "present"],
    );
    const count = db.prepare('SELECT COUNT(*) AS n FROM "Conversation"').get() as { n: number };
    assert.equal(count.n, 2, "an additive migration must not change row count");
  } finally {
    db.close();
  }
});

test("input: agent_swarm 是严格布尔，只有 true 才算开", () => {
  assert.deepEqual(parseAgentSwarm(undefined, undefined), { ok: true, value: false }, "absent means off");
  assert.deepEqual(parseAgentSwarm(false, undefined), { ok: true, value: false });
  assert.deepEqual(parseAgentSwarm(true, undefined), { ok: true, value: true });
  assert.deepEqual(parseAgentSwarm(undefined, true), { ok: true, value: true }, "camelCase alias is accepted");
  // 上游是 `===!0` 的严格比较：字符串/数字/null 都不是 true，也不做隐式转换。
  for (const bad of ["true", 1, 0, null, {}, []]) {
    assert.deepEqual(parseAgentSwarm(bad, undefined), { ok: false, error: "invalid_agent_swarm" }, `${JSON.stringify(bad)} must be rejected`);
  }
  // 两个名字同时出现时上游 wire 名优先。
  assert.deepEqual(parseAgentSwarm(true, false), { ok: true, value: true });
});

test("child-tree: 形状与状态映射，未知 run 状态回落到 pending", () => {
  assert.equal(sessionStatusOf(null), "pending", "a thread that never ran is pending");
  assert.equal(sessionStatusOf(undefined), "pending");
  assert.equal(sessionStatusOf("waiting_for_approval"), "awaiting_input");
  assert.equal(sessionStatusOf("running"), "running");
  assert.equal(sessionStatusOf("completed"), "completed");
  assert.equal(sessionStatusOf("failed"), "error");
  assert.equal(sessionStatusOf("cancelled"), "cancelled");
  assert.equal(sessionStatusOf("something_new"), "pending", "never guess an unknown state");

  const node = toChildTreeNode(
    { id: "c2", title: "子任务", parentSessionId: "c1", rootSessionId: "c1", descendantCount: 0 },
    "completed",
  );
  assert.deepEqual(node, {
    session_id: "c2",
    session_name: "子任务",
    task_name: "子任务",
    session_status: "completed",
    parent_session_id: "c1",
    root_session_id: "c1",
    descendant_count: 0,
    swarm_plan: null,
  });
  assert.deepEqual(childTreeBody("running", [node]), { session_status: "running", nodes: [node] });
  assert.deepEqual(childTreeBody(null, []), { session_status: "pending", nodes: [] }, "本轮数据面为空，但形状必须是真契约");
});

test("isSwarm: 只看开关/父子/后代数，不依赖 swarm 实体", () => {
  assert.equal(isSwarmSession({ agentSwarm: true }), true);
  assert.equal(isSwarmSession({ parentSessionId: "c1" }), true);
  assert.equal(isSwarmSession({ descendantCount: 3 }), true);
  assert.equal(isSwarmSession({ childCount: 2 }), true, "upstream falls back to child_count");
  assert.equal(isSwarmSession({ agentSwarm: false, parentSessionId: null, descendantCount: 0 }), false);
  assert.equal(isSwarmSession({}), false, "a plain session with no facts is not swarm");
});

test("route: 未登录 401，且只暴露只读 GET", async () => {
  const res = await GET(new Request("http://localhost/api/conversations/c1/child-tree"), {
    params: Promise.resolve({ id: "c1" }),
  });
  assert.equal(res.status, 401, "no session cookie must be a 401, never a 200 with an empty tree");
  const body = (await res.json()) as { error?: string };
  assert.equal(body.error, "unauthenticated");

  const source = readFileSync(ROUTE, "utf8");
  assert.match(source, /export async function GET\(/, "child-tree is read-only");
  assert.doesNotMatch(source, /export async function (POST|PUT|PATCH|DELETE)\(/, "no write verbs on the tree endpoint");
  assert.match(source, /requireLinkedUser\(req\)/, "auth comes from the session");
  assert.match(source, /userId instanceof NextResponse/, "auth failures must short-circuit");
  assert.match(source, /resolveConversationAccess\(/, "shared tasks stay readable, strangers get 404");
  assert.match(source, /private, no-store/, "the tree changes while a swarm runs: never cache it");
});

test("wiring: create-session 只在 agentSwarm === true 时写库，两条聊天路由都透传", () => {
  const engine = readFileSync(ENGINE, "utf8");
  const create = engine.slice(engine.indexOf("prisma.conversation.create"));
  assert.match(create.slice(0, 900), /input\.agentSwarm === true \? \{ agentSwarm: true \}/, "false/absent must not write the key");

  for (const route of [CHAT_ROUTE, STREAM_ROUTE]) {
    const source = readFileSync(route, "utf8");
    assert.match(source, /agent_swarm\?: unknown/, "the upstream wire name is accepted");
    assert.match(source, /agentSwarm\?: unknown/, "the repo-style alias is accepted");
    assert.match(source, /parseAgentSwarm\(body\.agent_swarm, body\.agentSwarm\)/, "both spellings go through one strict parser");
    assert.match(source, /agentSwarm\.value \? \{ agentSwarm: true \}/, "only true is forwarded to the engine");
  }
});
