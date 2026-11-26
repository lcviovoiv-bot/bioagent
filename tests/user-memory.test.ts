/**
 * 用户级记忆（对齐上游 `GET/PUT /v2/users/me/memory`）。
 *
 * 只存不接线等于假对齐：存下来却从不进入模型上下文，就是一个骗人的文本框。
 * 所以这个文件同时钉住三件事：
 *   1. 端点语义：未写过回 ""/null、memory/content 双字段、401、400、413、用户隔离；
 *   2. 真注入：一次 `runZhisheng` 的模型请求里，system 消息确实含这段记忆；
 *      `BIOMNI_USER_MEMORY_INJECT=0` 时不含；A1 loop 的 system prompt 同样注入；
 *   3. 迁移幂等：create 文件连跑两遍不报错、唯一键与级联真的生效。
 *
 * 注入断言截获的是真实 fetch body（与 tests/scientific-dialogue.test.ts 同法），
 * 不是对格式化函数做单元断言——后者证明不了引擎有没有把它接上线。
 */
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PrismaClient } from "@prisma/client";

process.env.DATABASE_URL = ownedDbUrl;

const UA = "u-mem-a";
const UB = "u-mem-b";
const MARKER = "W10-MEMORY-MARKER 偏好：先给结论，再给依据";
const SESSION_TTL_MS = 3_600_000;

type Json = Record<string, unknown>;

let client: PrismaClient;
let sessionA = "";
let sessionB = "";
const realFetch = globalThis.fetch;
let originalEnv: NodeJS.ProcessEnv;

/** 模型请求体，按顺序保存；注入断言读它。 */
const modelRequests: Array<{ messages: Array<{ role: string; content: string }> }> = [];

function installModelStub(reply = "好的，我记住了。"): void {
  modelRequests.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/chat/completions")) {
      modelRequests.push(JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> });
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: reply } }],
          usage: { total_tokens: 7 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return realFetch(input as RequestInfo, init);
  }) as typeof fetch;
}

function call(
  handler: (req: Request) => Promise<Response>,
  method: string,
  init: { body?: unknown; userId?: string; session?: string; authenticated?: boolean } = {},
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.authenticated !== false) {
    headers["x-user-id"] = init.userId ?? UA;
    headers["x-auth-token"] = init.session ?? sessionA;
  }
  return handler(
    new Request("http://localhost/api/users/me/memory", {
      method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function getMemory(userId = UA, session = sessionA) {
  const { GET } = await import("../src/app/api/users/me/memory/route");
  return call(GET, "GET", { userId, session });
}

async function putMemory(body: unknown, userId = UA, session = sessionA) {
  const { PUT } = await import("../src/app/api/users/me/memory/route");
  return call(PUT, "PUT", { body, userId, session });
}

before(async () => {
  originalEnv = { ...process.env };
  execFileSync(
    process.execPath,
    [join(process.cwd(), "node_modules", "prisma", "build", "index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: process.env, stdio: "pipe" },
  );

  const { PrismaClient } = await import("@prisma/client");
  client = new PrismaClient();
  for (const [id, phone] of [
    [UA, "13900000941"],
    [UB, "13900000942"],
  ] as const) {
    await client.user.create({
      data: { id, nickname: id, orgName: "lab", phone, wallet: { create: { availableFen: 20000, frozenFen: 0 } } },
    });
    await client.project.create({ data: { userId: id, name: `project-${id}` } });
  }

  const auth = await import("../src/lib/auth");
  const { hashSessionToken } = auth;
  sessionA = "w10-memory-session-a";
  sessionB = "w10-memory-session-b";
  for (const [userId, token] of [
    [UA, sessionA],
    [UB, sessionB],
  ] as const) {
    await client.session.create({
      data: { userId, tokenHash: hashSessionToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
    });
  }
});

after(async () => {
  globalThis.fetch = realFetch;
  if (client) await client.$disconnect();
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect().catch(() => undefined);
  process.env = originalEnv;
  rmSync(ownedDbDir, { recursive: true, force: true });
});

describe("GET/PUT /api/users/me/memory", () => {
  it("returns an empty string and null updatedAt before anything is written", async () => {
    const res = await getMemory();
    assert.equal(res.status, 200);
    const body = (await res.json()) as Json;
    assert.equal(body.memory, "");
    assert.equal(body.content, "", "upstream field name carries the same value");
    assert.equal(body.updatedAt, null);
    assert.equal(body.updated_at, null, "upstream snake_case alias");
  });

  it("stores what the user wrote and echoes both field names", async () => {
    const res = await putMemory({ memory: MARKER });
    assert.equal(res.status, 200);
    const saved = (await res.json()) as Json;
    assert.equal(saved.memory, MARKER);
    assert.equal(saved.content, MARKER);
    assert.equal(typeof saved.updatedAt, "string");
    assert.equal(saved.updated_at, saved.updatedAt, "snake_case alias matches");
    assert.ok(!Number.isNaN(Date.parse(String(saved.updatedAt))), "updatedAt is an ISO timestamp");

    const again = (await (await getMemory()).json()) as Json;
    assert.equal(again.memory, MARKER);
    assert.equal(again.content, again.memory);
    assert.equal(again.updatedAt, saved.updatedAt);
  });

  it("accepts the upstream `content` alias on write", async () => {
    const res = await putMemory({ content: "只有上游字段名的写法" });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Json;
    assert.equal(body.memory, "只有上游字段名的写法");
    assert.equal(body.content, "只有上游字段名的写法");
    // restore the marker for the injection tests below
    await putMemory({ memory: MARKER });
  });

  it("keeps one user's memory invisible to another user", async () => {
    await putMemory({ memory: "A 的私人偏好" }, UA, sessionA);
    const b = (await (await getMemory(UB, sessionB)).json()) as Json;
    assert.equal(b.memory, "", "B must not see A's memory");
    assert.equal(b.updatedAt, null);

    const a = (await (await getMemory(UA, sessionA)).json()) as Json;
    assert.equal(a.memory, "A 的私人偏好");
  });

  it("rejects a non-string memory with 400 and leaves the stored value alone", async () => {
    await putMemory({ memory: "保留值" });
    for (const body of [{ memory: 42 }, { memory: null }, { content: ["x"] }, { memory: {} }]) {
      const res = await putMemory(body);
      assert.equal(res.status, 400, `body ${JSON.stringify(body)} must be rejected`);
      assert.equal(((await res.json()) as Json).error, "memory_must_be_string");
    }
    const missing = await putMemory({});
    assert.equal(missing.status, 400, "no memory/content field is also a client error");
    assert.equal(((await (await getMemory()).json()) as Json).memory, "保留值");
  });

  it("refuses 8000+ characters with 413 memory_too_large and does not truncate silently", async () => {
    await putMemory({ memory: "短" });
    const tooLong = "x".repeat(8001);
    const res = await putMemory({ memory: tooLong });
    assert.equal(res.status, 413);
    const body = (await res.json()) as Json;
    assert.equal(body.error, "memory_too_large");
    assert.equal(body.limit, 8000);
    assert.equal(body.length, 8001);
    assert.equal(((await (await getMemory()).json()) as Json).memory, "短", "rejected write must not persist");

    // Exactly the limit is allowed: the cap is > 8000, not >= 8000.
    const atLimit = await putMemory({ memory: "y".repeat(8000) });
    assert.equal(atLimit.status, 200);
    await putMemory({ memory: MARKER });
  });

  it("refuses an unauthenticated read and write", async () => {
    const { GET, PUT } = await import("../src/app/api/users/me/memory/route");
    const get = await call(GET, "GET", { authenticated: false });
    assert.equal(get.status, 401);
    const put = await call(PUT, "PUT", { authenticated: false, body: { memory: "匿名写入" } });
    assert.equal(put.status, 401);
  });
});

describe("memory reaches the model, and can be switched off", () => {
  it("injects a non-empty memory into the system prompt of a real dialogue turn", async () => {
    await putMemory({ memory: MARKER });
    Object.assign(process.env, {
      NODE_ENV: "test",
      BIOMNI_TEST_MODE: "1",
      BIOMNI_CHAT_LLM: "1",
      BIOMNI_CONTROL_PROXY: "0",
      BIOMNI_SOURCE: "Custom",
      BIOMNI_LLM: "w10-memory-model",
      BIOMNI_CUSTOM_BASE_URL: "https://model.invalid/v1",
      BIOMNI_CUSTOM_API_KEY: "synthetic-key",
    });
    delete process.env.BIOMNI_AGENT_PROTOCOL;
    installModelStub();

    const { runZhisheng } = await import("../src/lib/agent/engine");
    await runZhisheng({ query: "你好，简单介绍一下你自己", userId: UA });

    assert.ok(modelRequests.length >= 1, "the turn really called the model");
    const system = modelRequests[0].messages.find((message) => message.role === "system");
    assert.ok(system, "the request carries a system message");
    assert.match(system?.content ?? "", /用户记忆（由用户本人维护，供参考）/);
    assert.match(system?.content ?? "", new RegExp(MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(system?.content ?? "", /若与用户当前指令冲突，以当前指令为准/);
  });

  it("omits the memory when BIOMNI_USER_MEMORY_INJECT=0", async () => {
    const previous = process.env.BIOMNI_USER_MEMORY_INJECT;
    process.env.BIOMNI_USER_MEMORY_INJECT = "0";
    try {
      installModelStub();
      const { runZhisheng } = await import("../src/lib/agent/engine");
      await runZhisheng({ query: "再介绍一下你自己", userId: UA });
      assert.ok(modelRequests.length >= 1);
      const system = modelRequests[0].messages.find((message) => message.role === "system");
      assert.ok(system);
      assert.doesNotMatch(system?.content ?? "", /W10-MEMORY-MARKER/);
      assert.doesNotMatch(system?.content ?? "", /用户记忆（由用户本人维护，供参考）/);
    } finally {
      if (previous === undefined) delete process.env.BIOMNI_USER_MEMORY_INJECT;
      else process.env.BIOMNI_USER_MEMORY_INJECT = previous;
    }
  });

  it("injects into the strict A1 loop's system prompt too", async () => {
    const { runBiomniA1 } = await import("../src/lib/agent/biomni/a1-loop");
    const { formatUserMemoryBlock } = await import("../src/lib/users/memory");
    const seen: Array<Array<{ role: string; content: string }>> = [];
    const result = await runBiomniA1({
      userMemoryBlock: formatUserMemoryBlock(MARKER),
      complete: async (messages) => {
        seen.push(messages.map((message) => ({ role: message.role, content: message.content })));
        return { text: "<think>done</think><solution>ok</solution>", totalTokens: 3 };
      },
      executor: { execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }) },
      query: "hi",
    });
    assert.equal(result.answer, "ok");
    assert.match(seen[0][0].content, /W10-MEMORY-MARKER/);
    assert.match(seen[0][0].content, /以当前指令为准/);
  });

  it("degrades to no injection when the memory table cannot be read", async () => {
    const { loadUserMemoryBlock } = await import("../src/lib/users/memory");
    const broken = {
      $queryRawUnsafe: async () => {
        throw new Error("no such table: UserMemory");
      },
    } as unknown as import("@prisma/client").PrismaClient;
    const block = await loadUserMemoryBlock(UA, { ...process.env }, broken);
    assert.equal(block, "", "a failed read must not throw into the dialogue");
  });
});

describe("the create migration is idempotent and enforces the contract", () => {
  const CREATE_FILE = "prisma/sql/20261125_user_memory_create.sql";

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

  it("declares the model shape the migration must match", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const start = schema.indexOf("model UserMemory {");
    assert.ok(start >= 0, "schema.prisma is missing model UserMemory");
    const block = schema.slice(start, schema.indexOf("\n}", start));
    assert.match(block, /\buserId\s+String\s+@unique/);
    assert.match(block, /\bcontent\s+String\s+@default\(""\)/);
    assert.match(block, /\bupdatedAt\s+DateTime\s+@updatedAt/);
    assert.match(schema, /\bmemory\s+UserMemory\?/, "User must expose its memory row");
  });

  it("runs the create file twice without error and keeps one row per user", () => {
    const sql = readFileSync(join(process.cwd(), CREATE_FILE), "utf8");
    assert.match(CREATE_FILE, /_create\.sql$/, "the shell runner only discovers *_create.sql for DDL");

    const db = new DatabaseSync(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON");
      db.exec('CREATE TABLE "User" ("id" TEXT PRIMARY KEY)');
      db.prepare('INSERT INTO "User" ("id") VALUES (?)').run(UA);

      for (let run = 0; run < 2; run += 1) {
        for (const statement of ddlStatements(sql)) db.exec(statement);
      }

      db.prepare('INSERT INTO "UserMemory" ("id", "userId", "content", "updatedAt") VALUES (?, ?, ?, ?)').run(
        "m1",
        UA,
        "",
        Date.now(),
      );
      assert.throws(
        () =>
          db
            .prepare('INSERT INTO "UserMemory" ("id", "userId", "content", "updatedAt") VALUES (?, ?, ?, ?)')
            .run("m2", UA, "second", Date.now()),
        /UNIQUE/,
        "one row per user",
      );

      db.prepare('DELETE FROM "User" WHERE "id" = ?').run(UA);
      assert.equal(
        (db.prepare('SELECT COUNT(*) AS n FROM "UserMemory"').get() as { n: number }).n,
        0,
        "deleting the user must take the memory row with it",
      );
    } finally {
      db.close();
    }
  });
});
