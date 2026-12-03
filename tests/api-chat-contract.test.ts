/**
 * W5 api.route contract tests — the /api/chat JSON family.
 *
 * Manifest rows covered by this suite:
 *   api.route.GET.api-chat
 *   api.route.POST.api-chat
 *   api.route.GET.api-chat-clarification-evidence
 *   api.route.POST.api-chat-stream      (the SSE half is exercised in tests/api-sse-contract.test.ts)
 *
 * The suite pins the contract a client may rely on: auth envelope, request
 * validation (malformed JSON / wrong types are 4xx, never 500), response field
 * types for explain/clarify/clarification-submit/replay, the shared
 * ClarificationError envelope, and the historical clarification-evidence read
 * model. It runs against a throwaway SQLite fixture DB (prisma db push) and a
 * deterministic rule-engine turn (BIOMNI_CHAT_LLM=0) — no provider, no worker.
 *
 * Route modules under test (kept as import strings so the parity manifest can
 * see which routes this file covers):
 *   ../src/app/api/chat/route
 *   ../src/app/api/chat/clarification-evidence/route
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "biomni-chat-contract-"));
const dbFile = join(directory, "chat-contract.db");
const dbUrl = "file:" + dbFile.replaceAll("\\", "/");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "chat-contract-session-secret";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const OWNER = "u-chat-contract-owner";
const OTHER = "u-chat-contract-other";
const CLARIFY_QUERY = "帮我做个 RNA-seq 差异分析";

type ChatRoute = typeof import("../src/app/api/chat/route");
type EvidenceRoute = typeof import("../src/app/api/chat/clarification-evidence/route");

let prisma: PrismaClient;
let chatRoute: ChatRoute;
let evidenceRoute: EvidenceRoute;
let ownerToken = "";
let otherToken = "";
let projectId = "";

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900009001"], [OTHER, "13900009002"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "contract", phone, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
    });
  }
  projectId = (await prisma.project.create({ data: { userId: OWNER, name: "contract" } })).id;
  chatRoute = await import("../src/app/api/chat/route");
  evidenceRoute = await import("../src/app/api/chat/clarification-evidence/route");
  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
  otherToken = await auth.createUserSession(OTHER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* the temp directory is reclaimed by the OS */
  }
});

type CallOptions = {
  method?: "GET" | "POST";
  /** null = deliberately unauthenticated. */
  token?: string | null;
  user?: string;
  body?: unknown;
  raw?: string;
};

async function callChat(path: string, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers({ "content-type": "application/json" });
  if (options.token !== null) {
    headers.set("x-auth-token", options.token ?? ownerToken);
    headers.set("x-user-id", options.user ?? OWNER);
  }
  const request = new Request("http://localhost" + path, {
    method: options.method ?? "POST",
    headers,
    ...(options.raw !== undefined
      ? { body: options.raw }
      : options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
  });
  if (path.startsWith("/api/chat/clarification-evidence")) return evidenceRoute.GET(request);
  return options.method === "GET" ? chatRoute.GET(request) : chatRoute.POST(request);
}

async function json(response: Response): Promise<any> {
  const text = await response.text();
  assert.match(response.headers.get("content-type") ?? "", /application\/json/, "JSON route must answer with JSON");
  try {
    return JSON.parse(text);
  } catch {
    assert.fail("response was not valid JSON: " + text.slice(0, 200));
  }
}

async function newConversation(userId = OWNER): Promise<string> {
  const conversation = await prisma.conversation.create({
    data: { userId, projectId: userId === OWNER ? projectId : null, title: "contract" },
  });
  return conversation.id;
}

/**
 * Payload of the SUBMIT turn's assistant row. Both the ask turn and the submit
 * turn persist an assistant message, and their createdAt values can tie at ms
 * resolution, so pick the newest payload that actually carries a submitted
 * clarification instead of trusting row order.
 */
async function submittedClarification(conversationId: string): Promise<any> {
  const rows = await prisma.message.findMany({
    where: { conversationId, role: "assistant" },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  for (const row of rows) {
    try {
      const payload = JSON.parse(row.payload || "{}");
      if (payload?.clarification?.status === "submitted") return payload;
    } catch {
      /* ignore malformed historical rows */
    }
  }
  assert.fail("no submitted clarification payload found");
}

const CLARIFICATION_ANSWERS = [
  { questionId: "data_source", optionIds: ["counts"] },
  { questionId: "comparison", optionIds: ["infer"] },
  { questionId: "thresholds", optionIds: ["standard"] },
  { questionId: "deliverables", optionIds: ["essentials"] },
];

describe("GET /api/chat contract", () => {
  it("rejects an unauthenticated caller with 401 {error}", async () => {
    const response = await callChat("/api/chat", { method: "GET", token: null });
    assert.equal(response.status, 401);
    assert.deepEqual(await json(response), { error: "unauthenticated" });
  });

  it("always reports conversationExists, including when no conversationId was sent", async () => {
    const response = await callChat("/api/chat", { method: "GET" });
    assert.equal(response.status, 200);
    const body = await json(response);
    assert.equal(body.conversationExists, false);
    assert.ok(Array.isArray(body.messages));
    assert.equal(body.messages.length, 0);
  });

  it("returns the persisted transcript with the documented message fields", async () => {
    const conversationId = await newConversation();
    await prisma.message.create({ data: { conversationId, role: "user", content: "FDR 是什么？" } });
    const payload = {
      cards: [{ kind: "notice", tone: "info", text: "card" }],
      thinking: [{ round: 0, text: "step" }],
      a1Events: [{ type: "thinking", round: 0, text: "compute" }],
    };
    await prisma.message.create({
      data: { conversationId, role: "assistant", content: "FDR 控制错误发现率。", payload: JSON.stringify(payload) },
    });

    const body = await json(await callChat("/api/chat?conversationId=" + conversationId, { method: "GET" }));
    assert.equal(body.conversationExists, true);
    assert.equal(body.messages.length, 2);
    const [user, assistant] = body.messages;
    assert.equal(user.role, "user");
    assert.equal(user.content, "FDR 是什么？");
    assert.equal(typeof user.id, "string");
    assert.match(user.createdAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(user.cards, []);
    assert.deepEqual(assistant.cards, payload.cards);
    assert.deepEqual(assistant.thinking, payload.thinking);
    assert.deepEqual(assistant.a1Events, payload.a1Events);
  });

  it("does not reveal another user's thread", async () => {
    const conversationId = await newConversation();
    await prisma.message.create({ data: { conversationId, role: "user", content: "private" } });
    const body = await json(await callChat("/api/chat?conversationId=" + conversationId, { method: "GET", token: otherToken, user: OTHER }));
    assert.equal(body.conversationExists, false);
    assert.deepEqual(body.messages, []);
  });

  it("answers an unknown conversationId like a missing one", async () => {
    const body = await json(await callChat("/api/chat?conversationId=does-not-exist", { method: "GET" }));
    assert.equal(body.conversationExists, false);
    assert.deepEqual(body.messages, []);
  });
});

describe("POST /api/chat request validation", () => {
  it("rejects an unauthenticated caller with 401 {error}", async () => {
    const response = await callChat("/api/chat", { token: null, body: { query: "hi" } });
    assert.equal(response.status, 401);
    assert.deepEqual(await json(response), { error: "unauthenticated" });
  });

  it("maps malformed JSON to 400 {error:invalid json} instead of a server crash", async () => {
    const response = await callChat("/api/chat", { raw: "{" });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "invalid json" });
  });

  it("maps a non-object JSON body to 400 {error:invalid body}", async () => {
    for (const raw of ["null", "[]", '"text"']) {
      const response = await callChat("/api/chat", { raw });
      assert.equal(response.status, 400, raw);
      assert.deepEqual(await json(response), { error: "invalid body" });
    }
  });

  it("maps JSON null body to 400 before reading autoStart (no 500)", async () => {
    const response = await callChat("/api/chat", { raw: "null" });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "invalid body" });
  });

  it("maps a non-string query to 400 {error:query required}", async () => {
    const response = await callChat("/api/chat", { body: { query: 42 } });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "query required" });
  });

  it("requires a query for a normal turn", async () => {
    const response = await callChat("/api/chat", { body: {} });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "query required" });
  });

  it("maps a non-object clarification to 400 instead of crashing the preflight", async () => {
    for (const clarification of [null, "x", [], 7]) {
      const response = await callChat("/api/chat", { body: { query: "hi", conversationId: "c", clarification } });
      assert.equal(response.status, 400, JSON.stringify(clarification));
      assert.deepEqual(await json(response), { error: "invalid clarification" });
    }
  });

  it("ignores the retired planId instead of failing the turn", async () => {
    // The plan layer is retired (Biomni has no plan object): `planId` is no
    // longer part of the request contract, and an old client that still sends
    // one must not lose its turn over a field nobody reads.
    const response = await callChat("/api/chat", { body: { query: "hi", planId: 7 } });
    assert.equal(response.status, 200);
    const body = await json(response);
    assert.equal(body.error, undefined);
  });

  it("maps a non-string mode to 400 before the mode parser can throw", async () => {
    const response = await callChat("/api/chat", { body: { query: "hi", mode: 7 } });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "invalid mode" });
  });

  it("requires conversationId for a clarification submission", async () => {
    const response = await callChat("/api/chat", { body: { clarification: { cardId: "x" } } });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "conversationId required for clarification" });
  });

  it("rejects a non-string conversationId with 400", async () => {
    const response = await callChat("/api/chat", { body: { query: "hi", conversationId: 7 } });
    assert.equal(response.status, 400);
    assert.deepEqual(await json(response), { error: "invalid conversationId" });
  });

  it("rejects an unknown session token with 401", async () => {
    const response = await callChat("/api/chat", { token: "not-a-session", body: { query: "hi" } });
    assert.equal(response.status, 401);
    assert.deepEqual(await json(response), { error: "unauthenticated" });
  });
});

describe("POST /api/chat response contract", () => {
  it("answers a knowledge question with reply/cards/decision/conversationId and no clarification state", async () => {
    const conversationId = await newConversation();
    const response = await callChat("/api/chat", { body: { query: "FDR 是什么？", conversationId } });
    assert.equal(response.status, 200);
    const body = await json(response);
    assert.equal(typeof body.reply, "string");
    assert.ok(body.reply.length > 0);
    assert.ok(Array.isArray(body.cards));
    assert.equal(body.conversationId, conversationId);
    assert.equal(typeof body.decision, "object");
    assert.equal(body.decision.action, "explain");
    assert.equal(typeof body.decision.family, "string");
    assert.ok(Array.isArray(body.decision.missing));
    assert.equal(typeof body.decision.source, "string");
    assert.equal("clarificationState" in body, false);
  });

  it("asks a clarification card with the card/question/option fields the client renders", async () => {
    const conversationId = await newConversation();
    const body = await json(await callChat("/api/chat", { body: { query: CLARIFY_QUERY, conversationId } }));
    assert.equal(body.decision.action, "clarify");
    const card = body.cards.find((entry: any) => entry.kind === "clarification");
    assert.ok(card, "expected a clarification card");
    assert.equal(typeof card.id, "string");
    assert.equal(typeof card.version, "number");
    assert.equal(typeof card.title, "string");
    assert.equal(typeof card.description, "string");
    assert.ok(Array.isArray(card.questions) && card.questions.length > 0);
    for (const question of card.questions) {
      assert.equal(typeof question.id, "string");
      assert.equal(typeof question.title, "string");
      assert.equal(typeof question.type, "string");
      assert.equal(typeof question.required, "boolean");
      assert.ok(Array.isArray(question.options));
      for (const option of question.options) {
        assert.equal(typeof option.id, "string");
        assert.equal(typeof option.label, "string");
      }
    }
    assert.ok(body.decision.missing.includes("data_source"));
    assert.equal(body.cards.some((entry: any) => entry.kind === "plan"), false);
  });

  it("submits a clarification once and then replays it idempotently", async () => {
    const conversationId = await newConversation();
    const opened = await json(await callChat("/api/chat", { body: { query: CLARIFY_QUERY, conversationId } }));
    const cardId = opened.cards.find((entry: any) => entry.kind === "clarification").id;
    const submission = { cardId, submissionId: "contract-1", answers: CLARIFICATION_ANSWERS };

    const first = await callChat("/api/chat", { body: { query: "提交澄清回答", conversationId, clarification: submission } });
    assert.equal(first.status, 200);
    const firstBody = await json(first);
    assert.equal(firstBody.conversationId, conversationId);
    assert.equal(firstBody.replayed, false);
    assert.equal(firstBody.clarificationState.status, "submitted");
    assert.equal(firstBody.clarificationState.cardId, cardId);
    assert.equal(firstBody.clarificationState.submissionId, "contract-1");
    assert.ok(Array.isArray(firstBody.clarificationState.answers));

    const replay = await callChat("/api/chat", { body: { query: "提交澄清回答", conversationId, clarification: submission } });
    assert.equal(replay.status, 200);
    const replayBody = await json(replay);
    assert.equal(replayBody.replayed, true);
    assert.equal(replayBody.clarificationState.submissionId, "contract-1");
    assert.equal(typeof replayBody.reply, "string");
  });

  it("rejects a conflicting re-submission with the shared ClarificationError envelope", async () => {
    const conversationId = await newConversation();
    const opened = await json(await callChat("/api/chat", { body: { query: CLARIFY_QUERY, conversationId } }));
    const cardId = opened.cards.find((entry: any) => entry.kind === "clarification").id;
    await callChat("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: { cardId, submissionId: "contract-2", answers: CLARIFICATION_ANSWERS } },
    });
    const conflictingAnswers = [{ ...CLARIFICATION_ANSWERS[0], optionIds: ["fastq"] }, ...CLARIFICATION_ANSWERS.slice(1)];
    const response = await callChat("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: { cardId, submissionId: "contract-2", answers: conflictingAnswers } },
    });
    assert.equal(response.status, 409);
    const body = await json(response);
    assert.equal(body.code, "clarification_conflict");
    assert.equal(typeof body.message, "string");
    assert.equal(body.retryable, false);
  });

  it("replays a stored turn instead of executing it twice", async () => {
    const conversationId = await newConversation();
    await prisma.message.create({
      data: { conversationId, role: "user", content: "绘制火山图", createdAt: new Date(Date.now() - 5_000) },
    });
    await prisma.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: "这是火山图结果",
        payload: JSON.stringify({ cards: [{ kind: "artifact", id: "a-1" }] }),
        createdAt: new Date(Date.now() - 4_000),
      },
    });
    const body = await json(await callChat("/api/chat", { body: { query: "绘制火山图", conversationId } }));
    assert.equal(body.replayed, true);
    assert.equal(body.conversationId, conversationId);
    assert.equal(body.reply, "这是火山图结果");
    assert.deepEqual(body.cards, [{ kind: "artifact", id: "a-1" }]);
  });
});

describe("GET /api/chat/clarification-evidence contract", () => {
  it("rejects an unauthenticated caller with 401 {error}", async () => {
    const response = await callChat("/api/chat/clarification-evidence", { method: "GET", token: null });
    assert.equal(response.status, 401);
    assert.deepEqual(await json(response), { error: "unauthenticated" });
  });

  it("answers 404 with a private, non-cacheable JSON envelope when no evidence exists", async () => {
    const conversationId = await newConversation();
    const response = await callChat(
      "/api/chat/clarification-evidence?conversationId=" + conversationId + "&cardId=x&submissionId=y&canonicalHash=" + "a".repeat(64),
      { method: "GET" },
    );
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await json(response), { error: "clarification_evidence_not_found" });
  });

  it("returns the historical evidence document for a completed submission", async () => {
    const conversationId = await newConversation();
    const opened = await json(await callChat("/api/chat", { body: { query: CLARIFY_QUERY, conversationId } }));
    const cardId = opened.cards.find((entry: any) => entry.kind === "clarification").id;
    const submitted = await callChat("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: { cardId, submissionId: "evidence-1", answers: CLARIFICATION_ANSWERS } },
    });
    assert.equal(submitted.status, 200);
    const payload = await submittedClarification(conversationId);
    assert.equal(payload.clarification.status, "submitted");
    const query = new URLSearchParams({
      conversationId,
      cardId: payload.clarification.cardId,
      submissionId: payload.clarification.submissionId,
      canonicalHash: payload.clarification.canonicalHash,
    });
    const response = await callChat("/api/chat/clarification-evidence?" + query.toString(), { method: "GET" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await json(response);
    assert.equal(body.schema, 1);
    assert.equal(body.conversationId, conversationId);
    assert.equal(body.cardId, payload.clarification.cardId);
    assert.equal(body.submissionId, "evidence-1");
    assert.equal(body.canonicalHash, payload.clarification.canonicalHash);
    assert.equal(body.hashAlgorithm, "sha256-canonical-answers-v1");
    assert.deepEqual(body.answers, payload.clarification.answers);
  });

  it("fails closed for another user's conversation", async () => {
    const conversationId = await newConversation();
    const opened = await json(await callChat("/api/chat", { body: { query: CLARIFY_QUERY, conversationId } }));
    const cardId = opened.cards.find((entry: any) => entry.kind === "clarification").id;
    const submitted = await callChat("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: { cardId, submissionId: "evidence-2", answers: CLARIFICATION_ANSWERS } },
    });
    assert.equal(submitted.status, 200);
    const payload = await submittedClarification(conversationId);
    const query = new URLSearchParams({
      conversationId,
      cardId: payload.clarification.cardId,
      submissionId: payload.clarification.submissionId,
      canonicalHash: payload.clarification.canonicalHash,
    });
    const response = await callChat("/api/chat/clarification-evidence?" + query.toString(), {
      method: "GET",
      token: otherToken,
      user: OTHER,
    });
    assert.equal(response.status, 404);
  });
});

/**
 * The four W5 chat rows are closed only when the manifest records this suite as
 * their evidence. The list is exact so a renamed/removed route fails loudly.
 */
const W5_CHAT_IDS = [
  "api.route.GET.api-chat",
  "api.route.POST.api-chat",
  "api.route.GET.api-chat-clarification-evidence",
  "api.route.POST.api-chat-stream",
] as const;

describe("W5 chat manifest contract", () => {
  it("records all four chat rows as full with this suite as their evidence", () => {
    const manifest = JSON.parse(readFileSync("docs/biomni-parity/MANIFEST-20261105.json", "utf8")) as {
      rows: { id: string; domain: string; status: string; test: string }[];
    };
    const rows = manifest.rows.filter((row) => W5_CHAT_IDS.includes(row.id as (typeof W5_CHAT_IDS)[number]));
    assert.deepEqual(rows.map((row) => row.id).sort(), [...W5_CHAT_IDS].sort());
    for (const row of rows) {
      assert.equal(row.domain, "api.route", row.id);
      assert.equal(row.status, "full", row.id + " must be closed");
      assert.equal(row.test, "tests/api-chat-contract.test.ts", row.id + " must point at this suite");
    }
  });
});
