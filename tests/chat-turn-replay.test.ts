import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

/**
 * A chat turn that is retried after the server already answered it must replay
 * the stored answer. Otherwise the retry drafts a new plan, creates a second
 * AgentRun and pre-freezes the wallet again — one dropped SSE stream, two
 * charges. These cases pin the lookup that the chat stream uses for that.
 *
 * The database lives in a temp directory with an absolute URL: Prisma resolves
 * relative sqlite URLs against the generated client's schema directory, which is
 * the main checkout when the suite runs from a worktree.
 */
const dir = mkdtempSync(join(tmpdir(), "biogenius-replay-"));
const file = join(dir, "replay.db");
process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;

let prisma: PrismaClient;

before(() => {
  const sqlite = new DatabaseSync(file);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "ignore" },
  );
  prisma = new PrismaClient();
});

after(async () => {
  await prisma?.$disconnect();
  // Windows keeps the sqlite handle briefly after disconnect; a retry removes it
  // without turning a passing suite into a failure.
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* temp directory is reclaimed by the OS */
  }
});

async function seed(uid: string, phone: string) {
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  const conversation = await prisma.conversation.create({ data: { userId: uid, projectId: project.id, title: "t" } });
  return conversation;
}

async function ask(conversationId: string, content: string, atMsAgo: number) {
  const at = new Date(Date.now() - atMsAgo);
  const message = await prisma.message.create({ data: { conversationId, role: "user", content, createdAt: at } });
  return message;
}

async function answer(conversationId: string, content: string, atMsAgo: number, cards: unknown[] = []) {
  const at = new Date(Date.now() - atMsAgo);
  return prisma.message.create({
    data: { conversationId, role: "assistant", content, payload: JSON.stringify({ cards }), createdAt: at },
  });
}

describe("chat turn replay", () => {
  it("replays the answer for an immediate retry of the same query", async () => {
    const uid = "u-replay-1";
    const conv = await seed(uid, "13900003001");
    await ask(conv.id, "绘制火山图", 5_000);
    await answer(conv.id, "这是火山图结果", 4_000, [{ kind: "artifact", id: "a1" }]);

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    const replay = await findReplayableTurn({ userId: uid, conversationId: conv.id, query: "绘制火山图" });
    assert.ok(replay);
    assert.equal(replay.reply, "这是火山图结果");
    assert.deepEqual(replay.cards, [{ kind: "artifact", id: "a1" }]);
  });

  it("replays persisted A1 events with the answer", async () => {
    const uid = "u-replay-a1";
    const conv = await seed(uid, "13900003009");
    await ask(conv.id, "strict a1 retry", 5_000);
    await prisma.message.create({
      data: {
        conversationId: conv.id, role: "assistant", content: "42",
        payload: JSON.stringify({ cards: [], a1Events: [
          { type: "thinking", round: 0, text: "compute" },
          { type: "execute", round: 0, code: "print(42)" },
          { type: "solution", round: 1, text: "42" },
        ] }),
        createdAt: new Date(Date.now() - 4_000),
      },
    });

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    const replay = await findReplayableTurn({ userId: uid, conversationId: conv.id, query: "strict a1 retry" });
    assert.ok(replay);
    assert.equal(replay.reply, "42");
    assert.equal((replay.a1Events as unknown[]).length, 3);
  });

  it("ignores another user's conversation", async () => {
    const owner = "u-replay-2";
    const stranger = "u-replay-3";
    const conv = await seed(owner, "13900003002");
    await seed(stranger, "13900003003");
    await ask(conv.id, "绘制火山图", 5_000);
    await answer(conv.id, "这是火山图结果", 4_000);

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    assert.equal(await findReplayableTurn({ userId: stranger, conversationId: conv.id, query: "绘制火山图" }), null);
  });

  it("does not replay a question asked outside the retry window", async () => {
    const uid = "u-replay-4";
    const conv = await seed(uid, "13900003004");
    await ask(conv.id, "绘制火山图", 10 * 60_000);
    await answer(conv.id, "旧答案", 9 * 60_000);

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    assert.equal(await findReplayableTurn({ userId: uid, conversationId: conv.id, query: "绘制火山图" }), null);
  });

  it("does not replay while the previous turn has no answer yet", async () => {
    const uid = "u-replay-5";
    const conv = await seed(uid, "13900003005");
    await ask(conv.id, "绘制火山图", 3_000);

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    assert.equal(await findReplayableTurn({ userId: uid, conversationId: conv.id, query: "绘制火山图" }), null);
  });

  it("treats a different question in the same thread as a new turn", async () => {
    const uid = "u-replay-6";
    const conv = await seed(uid, "13900003006");
    await ask(conv.id, "绘制火山图", 5_000);
    await answer(conv.id, "这是火山图结果", 4_000);

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    assert.equal(await findReplayableTurn({ userId: uid, conversationId: conv.id, query: "做差异表达" }), null);
  });

  it("the stream route consults the replay guard before running a turn", async () => {
    const { readFileSync } = await import("node:fs");
    const route = readFileSync(new URL("../src/app/api/chat/stream/route.ts", import.meta.url), "utf8");
    assert.match(route, /findReplayableTurn\(/);
    // Clarification submissions have their own replay contract; the turn guard
    // must stay out of that path.
    assert.match(route, /!isClarification && conversationId && query\.trim\(\)/);
    assert.match(route, /findReplayableTurn\(\{\s*userId,\s*conversationId,\s*query,\s*attachmentIds\s*\}\)/);
    const guard = route.indexOf("findReplayableTurn({ userId, conversationId, query, attachmentIds })");
    const run = route.indexOf("await runZhisheng(");
    assert.ok(guard > 0 && run > 0 && guard < run, "guard must run before the turn executes");
  });

  it("the JSON chat route uses the same guard", async () => {
    const { readFileSync } = await import("node:fs");
    const route = readFileSync(new URL("../src/app/api/chat/route.ts", import.meta.url), "utf8");
    // Image-only turns normalize to queryText (attachment fallback) before the
    // replay guard — still the same call site shape as stream, before runZhisheng.
    assert.match(route, /attachmentIds/);
    const guard = route.indexOf("findReplayableTurn({");
    const run = route.indexOf("await runZhisheng({");
    assert.ok(guard > 0 && run > 0 && guard < run, "guard must run before the turn executes");
    assert.match(route.slice(guard, run), /query:\s*queryText/);
    assert.match(route.slice(guard, run), /attachmentIds/);
  });

  it("does not replay an image-only turn for a different attachment set", async () => {
    const uid = "u-replay-img-1";
    const conv = await seed(uid, "13900003007");
    const firstAsk = await prisma.message.create({
      data: {
        conversationId: conv.id,
        role: "user",
        content: "请查看附件中的图片。",
        payload: JSON.stringify({ attachmentIds: ["file_a"], attachments: [{ id: "file_a", name: "a.png" }] }),
        createdAt: new Date(Date.now() - 5_000),
      },
    });
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        role: "assistant",
        content: "图 A 的解读",
        createdAt: new Date(firstAsk.createdAt.getTime() + 1_000),
      },
    });

    const { findReplayableTurn } = await import("../src/lib/agent/chat-turn-replay");
    assert.equal(
      await findReplayableTurn({
        userId: uid,
        conversationId: conv.id,
        query: "请查看附件中的图片。",
        attachmentIds: ["file_b"],
      }),
      null,
    );
    const replay = await findReplayableTurn({
      userId: uid,
      conversationId: conv.id,
      query: "请查看附件中的图片。",
      attachmentIds: ["file_a"],
    });
    assert.ok(replay);
    assert.equal(replay.reply, "图 A 的解读");
  });
});
