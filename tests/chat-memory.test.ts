import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";

// Absolute file URL so the Prisma CLI (db push) and the generated Prisma client
// resolve the SAME file regardless of the schema dir the client was generated
// against; the file is created explicitly before db push.
const dbPath = join(process.cwd(), "prisma", "chat-memory.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
// Rule replies only, unless a test opts in by setting a key (see the LLM test).
process.env.BIOGENIUS_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const root = process.cwd();

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

type Turn = { role: "user" | "assistant"; content: string };

describe("windowHistory", () => {
  it("keeps the newest turns and never opens on an assistant line", async () => {
    const { windowHistory } = await import("../src/lib/agent/history");
    const turns: Turn[] = [];
    for (let i = 1; i <= 20; i++) {
      turns.push({ role: "user", content: `q${i}` });
      turns.push({ role: "assistant", content: `a${i}` });
    }
    const kept = windowHistory(turns);
    assert.equal(kept.length, 12);
    // Tail retained: the newest turn is still the newest.
    assert.equal(kept[kept.length - 1].content, "a20");
    assert.equal(kept[0].role, "user");
    // Head dropped: the oldest turn is gone for good.
    assert.ok(!kept.some((t) => t.content === "q1"));
  });

  it("drops a leading assistant turn so the transcript is not half a turn", async () => {
    const { windowHistory } = await import("../src/lib/agent/history");
    const kept = windowHistory([
      { role: "assistant", content: "orphan" },
      { role: "user", content: "q" },
      { role: "assistant", content: "a" },
    ]);
    assert.deepEqual(
      kept.map((t) => t.role),
      ["user", "assistant"],
    );
  });

  it("honours the total character budget by shedding the oldest first", async () => {
    const { windowHistory } = await import("../src/lib/agent/history");
    const kept = windowHistory(
      [
        { role: "user", content: "u".repeat(400) },
        { role: "assistant", content: "a".repeat(400) },
        { role: "user", content: "newest" },
      ],
      { maxChars: 500 },
    );
    assert.equal(kept.length, 1);
    assert.equal(kept[0].content, "newest");
  });

  it("clips an oversized message instead of dropping it", async () => {
    const { windowHistory, HISTORY_MAX_CHARS_PER_MESSAGE } = await import("../src/lib/agent/history");
    const kept = windowHistory([{ role: "user", content: "x".repeat(5000) }]);
    assert.equal(kept.length, 1);
    assert.ok(kept[0].content.length < 5000);
    assert.match(kept[0].content, /已截断/);
    assert.equal(kept[0].content.length, HISTORY_MAX_CHARS_PER_MESSAGE + "…（已截断）".length);
  });
});

describe("renderCardsDigest", () => {
  it("summarises what a turn actually produced, not just what it said", async () => {
    const { renderCardsDigest } = await import("../src/lib/agent/history");
    const payload = JSON.stringify({
      cards: [
        { kind: "plan", plan: { name: "Bulk RNA-Seq", estimateCredits: "12", status: "draft" } },
        { kind: "citations", docs: [{ id: "1" }, { id: "2" }] },
      ],
      mode: "orchestrate",
    });
    const digest = renderCardsDigest(payload);
    assert.match(digest, /已起草计划「Bulk RNA-Seq」/);
    assert.match(digest, /预估 12 积分/);
    assert.match(digest, /引用了 2 条内部依据/);
  });

  it("counts a catalog card so 「刚才那些流程」 stays answerable", async () => {
    const { renderCardsDigest } = await import("../src/lib/agent/history");
    const digest = renderCardsDigest(JSON.stringify({ cards: [{ kind: "pipelines", items: new Array(69).fill({ id: "x" }) }] }));
    assert.match(digest, /69 个分析项目目录/);
  });

  it("returns empty for a payload with no cards or invalid JSON", async () => {
    const { renderCardsDigest } = await import("../src/lib/agent/history");
    assert.equal(renderCardsDigest("{}"), "");
    assert.equal(renderCardsDigest("not json"), "");
    assert.equal(renderCardsDigest(JSON.stringify({ cards: [] })), "");
  });
});

describe("conversation memory (DB)", () => {
  before(async () => {
    const { mkdir, rm, writeFile } = await import("fs/promises");
    await mkdir(dirname(dbPath), { recursive: true });
    await rm(dbPath, { force: true }).catch(() => undefined);
    await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
    await writeFile(dbPath, "", "utf8");
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "inherit",
    });
  });

  after(async () => {
    const { unlink } = await import("fs/promises");
    await unlink(dbPath).catch(() => undefined);
  });

  it("replays the stored transcript and is scoped to its owner", async () => {
    const prisma = new PrismaClient();
    const { loadConversationHistory } = await import("../src/lib/agent/history");

    await prisma.user.create({
      data: {
        id: "u-mem-owner",
        nickname: "owner",
        orgName: "x",
        phone: "13900000701",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: "u-mem-owner", name: "p" } });
    const conv = await prisma.conversation.create({
      data: { userId: "u-mem-owner", projectId: project.id },
    });

    await prisma.message.create({
      data: { conversationId: conv.id, role: "user", content: "做单细胞 RNA-Seq 分析" },
    });
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        role: "assistant",
        content: "已按单细胞流程起草。",
        payload: JSON.stringify({
          cards: [{ kind: "plan", plan: { name: "scRNA-Seq", estimateCredits: "30", status: "draft" } }],
        }),
      },
    });

    const turns = await loadConversationHistory({ conversationId: conv.id, userId: "u-mem-owner" });
    assert.deepEqual(
      turns.map((t) => t.role),
      ["user", "assistant"],
    );
    assert.equal(turns[0].content, "做单细胞 RNA-Seq 分析");
    // The card digest rides along, so 智生 remembers it drafted a plan.
    assert.match(turns[1].content, /已起草计划「scRNA-Seq」/);

    // Someone else's id must not surface this transcript.
    const foreign = await loadConversationHistory({ conversationId: conv.id, userId: "u-mem-other" });
    assert.deepEqual(foreign, []);

    await prisma.$disconnect();
  });

  it("sends prior turns as real messages on the next LLM call", async () => {
    const prisma = new PrismaClient();
    await prisma.user.create({
      data: {
        id: "u-mem-llm",
        nickname: "llm",
        orgName: "x",
        phone: "13900000702",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });

    // Opt this test into the LLM path and capture what the engine actually posts.
    process.env.BIOGENIUS_CHAT_LLM = "";
    process.env.DEEPSEEK_API_KEY = "test-key";
    const calls: { messages: { role: string; content: string }[]; response_format?: unknown }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (String(url).includes("/chat/completions")) calls.push(body);
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "好的，我先起草计划。" } }],
          usage: { total_tokens: 20 },
        }),
      } as unknown as Response;
    }) as typeof globalThis.fetch;

    try {
      const { runZhisheng } = await import("../src/lib/agent/engine");
      // The turn planner is a structured call (JSON mode); the answer call is the
      // one that must replay the transcript, so the two are separated here.
      const answerCalls = () => calls.filter((call) => !call.response_format);

      const first = await runZhisheng({ query: "做单细胞 RNA-Seq 分析", userId: "u-mem-llm" });
      assert.equal(answerCalls().length, 0, "a clarifying turn asks before it answers");
      // A fresh conversation has nothing to replay.
      assert.deepEqual(
        calls[0].messages.map((m) => m.role),
        ["system", "user"],
      );

      await runZhisheng({
        query: "样本数改成 3",
        userId: "u-mem-llm",
        conversationId: first.conversationId,
      });
      assert.equal(answerCalls().length, 1);
      const second = answerCalls()[0].messages;
      assert.deepEqual(
        second.map((m) => m.role),
        ["system", "user", "assistant", "user"],
      );
      // The earlier user turn and the assistant reply are both replayed, and
      // the current query is not duplicated into them.
      assert.equal(second[1].content, "做单细胞 RNA-Seq 分析");
      assert.ok(second[2].content.startsWith(first.reply), "the stored reply is replayed verbatim");
      assert.match(second[2].content, /信息|补充|澄清/);
      assert.match(second[2].content, /本轮结果：发起了澄清/, "the card digest rides along");
      assert.equal(second[3].content, "样本数改成 3");
      assert.doesNotMatch(second[0].content, /做单细胞 RNA-Seq 分析/);
    } finally {
      globalThis.fetch = realFetch;
      process.env.BIOGENIUS_CHAT_LLM = "0";
      delete process.env.DEEPSEEK_API_KEY;
      await prisma.$disconnect();
    }
  });
  it("persists the effective scientific model snapshot before dispatch", async () => {
    const prisma = new PrismaClient();
    await prisma.user.create({ data: { id: "u-model-snapshot", nickname: "snapshot", orgName: "x", phone: "13900000703", wallet: { create: { availableFen: 20000, frozenFen: 0 } } } });
    const savedEnv = { ...process.env };
    const realFetch = globalThis.fetch;
    let persistedPayload = "";
    let requestModel = "";
    try {
      for (const key of Object.keys(process.env)) if (/^(BIOMNI_|LLM_|DEEPSEEK_|ANTHROPIC_|OPENAI_)/.test(key)) delete process.env[key];
      Object.assign(process.env, { BIOGENIUS_CHAT_LLM: "1", BIOMNI_SOURCE: "Custom", BIOMNI_LLM: "snapshot-model", BIOMNI_CUSTOM_BASE_URL: "https://model.invalid/v1", BIOMNI_CUSTOM_API_KEY: "snapshot-private-key", LLM_MAX_OUTPUT_TOKENS: "1024" });
      globalThis.fetch = (async (_url, init) => {
        requestModel = JSON.parse(String(init?.body)).model;
        const message = await prisma.message.findFirst({ where: { role: "user", conversation: { userId: "u-model-snapshot" } }, orderBy: { createdAt: "desc" } });
        persistedPayload = message?.payload ?? "";
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Observed answer." } }], usage: { total_tokens: 10 } }), { status: 200 });
      }) as typeof fetch;
      const { runZhisheng } = await import("../src/lib/agent/engine");
      const result = await runZhisheng({ query: "Explain this research concept", userId: "u-model-snapshot" });
      const stored = await prisma.message.findFirstOrThrow({ where: { role: "user", conversationId: result.conversationId } });
      assert.equal(stored.payload, persistedPayload, "the snapshot was durable before fetch");
      const snapshot = JSON.parse(persistedPayload).dialogueModelSnapshot;
      assert.equal(snapshot.model, requestModel);
      assert.equal(snapshot.provider, "openai-compatible");
      assert.equal(snapshot.maxOutputTokens, 1024);
      assert.match(snapshot.snapshotHash, /^[a-f0-9]{64}$/);
      assert.doesNotMatch(persistedPayload, /snapshot-private-key|model\.invalid|Authorization/);
    } finally {
      globalThis.fetch = realFetch;
      process.env = savedEnv;
      await prisma.$disconnect();
    }
  });
});

describe("ChatPane remembers the thread", () => {
  it("persists the conversation id per account and replays it on mount", () => {
    const chat = read("src/components/workbench/ChatPane.tsx");
    // The id is namespaced by user so two accounts on one browser never resume
    // each other's thread.
    assert.match(chat, /zs_chatCid:\$\{localStorage\.getItem\(USER_KEY\)/);
    assert.match(chat, /localStorage\.setItem\(key, payload\.conversationId\)/);
    // History is fetched from the (previously unused) GET endpoint on mount.
    assert.match(chat, /\/api\/chat\?conversationId=/);
    assert.match(chat, /localStorage\.removeItem\(key\)/);
    // The greeting waits for the restore so it does not flash over history.
    assert.match(chat, /!restoring && messages\.length === 0/);
    assert.match(chat, /新对话/);
  });

  it("serves history from the stored transcript", () => {
    const route = read("src/app/api/chat/route.ts");
    assert.match(route, /prisma\.message\.findMany/);
    assert.match(route, /conversation: \{ userId \}/);
  });
});
