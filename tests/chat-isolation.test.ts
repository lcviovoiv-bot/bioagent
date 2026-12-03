// Must stay the first import: the client resolves a relative SQLite URL against
// the directory of the schema it was generated from, so a suite that assigned
// DATABASE_URL in its own body raced its own imports. It also keeps the fixture
// out of the checkout: a database left behind in `prisma/` made the next run
// reuse rows and fail on a duplicate primary key.
import { ownedDbDir, ownedDbFile } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const dbPath = ownedDbFile;
const dbUrl = `file:${dbPath}`;
process.env.BIOMNI_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const A = "u-iso-a";
const B = "u-iso-b";

/** Call a Next route handler with session headers, as the browser would. */
function call(
  handler: (req: Request) => Promise<Response>,
  url: string,
  init: { method?: string; body?: unknown; user?: { id: string; token: string } } = {},
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.user) {
    headers["x-user-id"] = init.user.id;
    headers["x-auth-token"] = init.user.token;
  }
  return handler(
    new Request(url, {
      method: init.method || "GET",
      headers,
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

let sessionA = "";
let sessionB = "";

before(async () => {
  await import("fs/promises").then((m) => m.rm(dbPath, { force: true }).catch(() => undefined));
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  for (const [id, phone] of [
    [A, "13900000721"],
    [B, "13900000722"],
  ] as const) {
    await prisma.user.create({
      data: {
        id,
        nickname: id,
        orgName: "x",
        phone,
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
  }
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(A);
  sessionB = await auth.createUserSession(B);
});

after(async () => {
  const { rm } = await import("fs/promises");
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("chat threads are per-user", () => {
  it("refuses an unauthenticated read instead of falling back to a demo account", async () => {
    const { GET } = await import("../src/app/api/chat/route");
    const res = await call(GET, "http://localhost/api/chat?conversationId=whatever");
    assert.equal(res.status, 401);
  });

  it("returns a user their own transcript only", async () => {
    const { POST, GET } = await import("../src/app/api/chat/route");
    const created = await (
      await call(POST, "http://localhost/api/chat", {
        method: "POST",
        body: { query: "做 bulk RNA-seq 差异分析" },
        user: { id: A, token: sessionA },
      })
    ).json();
    assert.ok(created.conversationId);

    const own = await (
      await call(GET, `http://localhost/api/chat?conversationId=${created.conversationId}`, {
        user: { id: A, token: sessionA },
      })
    ).json();
    assert.ok(own.messages.length >= 2);
    assert.equal(own.messages[0].content, "做 bulk RNA-seq 差异分析");

    // Same id, different account: nothing.
    const other = await (
      await call(GET, `http://localhost/api/chat?conversationId=${created.conversationId}`, {
        user: { id: B, token: sessionB },
      })
    ).json();
    assert.deepEqual(other.messages, []);
  });

  it("gives the other user a fresh thread rather than joining the first", async () => {
    const { POST, GET } = await import("../src/app/api/chat/route");
    const owner = await (
      await call(POST, "http://localhost/api/chat", {
        method: "POST",
        body: { query: "我的样本有 6 个" },
        user: { id: A, token: sessionA },
      })
    ).json();

    const intruder = await (
      await call(POST, "http://localhost/api/chat", {
        method: "POST",
        body: { query: "继续上一个话题", conversationId: owner.conversationId },
        user: { id: B, token: sessionB },
      })
    ).json();
    // A borrowed id must not graft onto A's thread.
    assert.notEqual(intruder.conversationId, owner.conversationId);

    // A's transcript is untouched by B's turn.
    const after = await (
      await call(GET, `http://localhost/api/chat?conversationId=${owner.conversationId}`, {
        user: { id: A, token: sessionA },
      })
    ).json();
    assert.equal(after.messages.length, 2);
    assert.ok(!after.messages.some((m: { content: string }) => m.content.includes("继续上一个话题")));

    // And B's own thread holds only B's turn.
    const bThread = await (
      await call(GET, `http://localhost/api/chat?conversationId=${intruder.conversationId}`, {
        user: { id: B, token: sessionB },
      })
    ).json();
    assert.equal(bThread.messages.length, 2);
    assert.ok(bThread.messages.every((m: { content: string }) => !m.content.includes("6 个")));
  });

  it("never loads another account's turn into the prompt", async () => {
    const prisma = new PrismaClient();
    const { loadConversationHistory } = await import("../src/lib/agent/history");

    const owner = await prisma.conversation.findFirstOrThrow({ where: { userId: A } });
    const mine = await loadConversationHistory({ conversationId: owner.id, userId: A });
    assert.ok(mine.length > 0);

    const foreign = await loadConversationHistory({ conversationId: owner.id, userId: B });
    assert.deepEqual(foreign, []);

    await prisma.$disconnect();
  });
});
