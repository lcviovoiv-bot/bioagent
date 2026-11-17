import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * Persistent `processing` recovery (WB-DIALOGUE-03).
 *
 * `runZhisheng` writes the user turn, then the assistant result, then completes
 * the card. A crash between the last two writes leaves the card `processing`
 * while the full reply/cards are durable. `recoverClarificationIfComplete`
 * replays that durable result side-effect-free instead of re-running the model
 * or drafting another plan.
 *
 * The URL is ABSOLUTE (`file:<cwd>/prisma/...`) so the Prisma CLI and the
 * generated Prisma client resolve the same file; the file is created explicitly
 * before `db push` (see the sibling state/api test suites).
 */
const dbPath = join(process.cwd(), "prisma", "clarification-recovery.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const OWNER = "u-rec-owner";
const INTRUDER = "u-rec-intruder";
let ownerToken = "";
let conversationId = "";
let otherConversationId = "";

type ChatBody = { query?: string; conversationId?: string; clarification?: unknown; mode?: string };

function submission(cardId: string, submissionId = "attempt-1", optionId = "counts") {
  return { cardId, submissionId, answers: [
    { questionId: "data_source", optionIds: [optionId] },
    { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["qc_heatmap"] },
  ] };
}

/**
 * A `schemaVersion: 2` result marker bound to the claim generation that wrote
 * it. Recovery accepts a v2 marker only when its `claimId` equals the stored
 * claim, so fixtures for modern claims must carry both fields.
 */
function v2Marker(claim: { claimId: string; submissionId: string; canonicalHash: string }, cardId: string) {
  return { cardId, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash, claimId: claim.claimId, schemaVersion: 2 };
}

async function createCardMessage(input: {
  prisma: PrismaClient;
  conversationId: string;
  cardId: string;
  topic?: string;
  createdAt?: Date;
}): Promise<string> {
  const { buildClarificationCard, decideDialogueHeuristic, emptyFacts } = await import(
    "../src/lib/agent/dialogue-policy"
  );
  const decideInput = { query: "帮我做个 RNA-seq 差异分析", facts: emptyFacts() };
  const decision = decideDialogueHeuristic(decideInput);
  assert.equal(decision.action, "clarify");
  const card = buildClarificationCard(decision, decideInput, input.cardId);
  const message = await input.prisma.message.create({
    data: {
      conversationId: input.conversationId,
      role: "assistant",
      content: "还差一项信息",
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      payload: JSON.stringify({
        cards: [card],
        clarification: { cardId: card.id, status: "pending", topic: input.topic ?? decision.topic },
      }),
    },
  });
  return message.id;
}

/** Claim a card (→processing), then persist the user turn and (optionally) the assistant result. */
async function simulateStuckTurn(input: {
  prisma: PrismaClient;
  conversationId: string;
  cardId: string;
  submissionId?: string;
  withAssistantResult: boolean;
  markerCanonicalHash?: string;
  /** Override the assistant result payload (used by the shape/ownership tests). */
  resultPayload?: Record<string, unknown>;
}) {
  const state = await import("../src/lib/agent/clarification-state");
  const submissionId = input.submissionId ?? "attempt-1";
  const claim = await state.claimClarificationSubmission({
    userId: OWNER,
    conversationId: input.conversationId,
    submission: submission(input.cardId, submissionId),
  });
  assert.equal(claim.kind, "claimed");
  if (claim.kind !== "claimed") throw new Error("claim failed");

  await input.prisma.message.create({
    data: {
      conversationId: input.conversationId,
      role: "user",
      content: "澄清回答：数据来源：counts.tsv",
      payload: JSON.stringify({
        clarificationSubmission: {
          cardId: input.cardId,
          submissionId,
          answers: claim.answers,
          canonicalHash: claim.canonicalHash,
          at: new Date().toISOString(),
        },
      }),
    },
  });

  if (input.withAssistantResult) {
    await input.prisma.message.create({
      data: {
        conversationId: input.conversationId,
        role: "assistant",
        content: "已按你的数据起草",
        payload: JSON.stringify(
          input.resultPayload ?? {
            cards: [{ kind: "notice", tone: "info", text: "recovered-result" }],
            clarificationResult: v2Marker(
              { ...claim, canonicalHash: input.markerCanonicalHash ?? claim.canonicalHash },
              input.cardId,
            ),
          },
        ),
      },
    });
  }
  return claim;
}

async function counts(prisma: PrismaClient, conversationId: string) {
  const [messages, runs, jobs, bills, wallet] = await Promise.all([
    prisma.message.count({ where: { conversationId } }),
    prisma.agentRun.count({ where: { userId: OWNER } }),
    prisma.job.count({ where: { userId: OWNER } }),
    prisma.taskBill.count({ where: { userId: OWNER } }),
    prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } }),
  ]);
  return { messages, runs, jobs, bills, frozen: wallet.frozenFen, available: wallet.availableFen };
}

async function call(
  path: string,
  init: { method?: string; token?: string; user?: string; body?: ChatBody } = {},
): Promise<Response> {
  const request = new Request(`http://localhost${path}`, {
    method: init.method || "POST",
    headers: {
      "Content-Type": "application/json",
      "x-user-id": init.user ?? OWNER,
      "x-auth-token": init.token ?? ownerToken,
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (path.startsWith("/api/chat/stream")) {
    const { POST } = await import("../src/app/api/chat/stream/route");
    return POST(request);
  }
  const { GET, POST } = await import("../src/app/api/chat/route");
  return init.method === "GET" ? GET(request) : POST(request);
}

before(async () => {
  await mkdir(dirname(dbPath), { recursive: true });
  await rm(dbPath, { force: true }).catch(() => undefined);
  await rm(`${dbPath}-journal`, { force: true }).catch(() => undefined);
  await writeFile(dbPath, "", "utf8");
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  for (const [id, phone] of [
    [OWNER, "13900009201"],
    [INTRUDER, "13900009202"],
  ] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "x", phone, wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
    });
  }
  const project = await prisma.project.create({ data: { userId: OWNER, name: "rec" } });
  const ownerConv = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "rec" } });
  conversationId = ownerConv.id;
  const otherConv = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id, title: "rec2" } });
  otherConversationId = otherConv.id;
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
});

after(async () => {
  await unlink(`${dbPath}-journal`).catch(() => undefined);
  await unlink(dbPath).catch(() => undefined);
});

describe("recoverClarificationIfComplete", () => {
  it("recovers a legacy processing record without optional claim metadata", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_legacy_metadata";
    await createCardMessage({ prisma, conversationId, cardId });
    const claim = await simulateStuckTurn({ prisma, conversationId, cardId, withAssistantResult: false });
    const payload = JSON.parse(claim.expectedPayload);
    delete payload.clarification.claimedAt;
    delete payload.clarification.claimId;
    delete payload.clarification.resultBindingVersion;
    delete payload.clarification.answers;
    await prisma.message.update({ where: { id: claim.messageId }, data: { payload: JSON.stringify(payload) } });
    // Historical claims never wrote a versioned marker, so this is the only
    // shape they can legitimately recover from.
    await prisma.message.create({
      data: {
        conversationId,
        role: "assistant",
        content: "已按你的数据起草",
        payload: JSON.stringify({
          cards: [{ kind: "notice", tone: "info", text: "recovered-result" }],
          clarificationResult: { cardId, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash },
        }),
      },
    });
    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER, conversationId, cardId, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");
    if (result.kind === "recovered") {
      assert.equal(result.reply, "已按你的数据起草");
      assert.equal(result.state.answers, undefined, "missing historical answers must not become invalid empty answers");
    }
  });

  it("never replays a submitted record with a damaged or missing outcome", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const variants = [undefined, { reply: 123, cards: [] }, { reply: "ok", cards: "corrupt" }];
    for (const [index, outcome] of variants.entries()) {
      const cardId = `cl_rec_bad_outcome_${index}`;
      await createCardMessage({ prisma, conversationId, cardId });
      const claim = await simulateStuckTurn({ prisma, conversationId, cardId, withAssistantResult: false });
      const payload = JSON.parse(claim.expectedPayload);
      payload.clarification.status = "submitted";
      payload.clarification.outcome = outcome;
      await prisma.message.update({ where: { id: claim.messageId }, data: { payload: JSON.stringify(payload) } });
      const result = await recovery.recoverClarificationIfComplete({
        userId: OWNER, conversationId, cardId, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash,
      });
      assert.equal(result.kind, "not_recoverable");
    }
  });

  it("never promotes damaged processing answers even when a result is durable", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_bad_answers";
    await createCardMessage({ prisma, conversationId, cardId });
    const claim = await simulateStuckTurn({ prisma, conversationId, cardId, withAssistantResult: true });
    const payload = JSON.parse(claim.expectedPayload);
    payload.clarification.answers = {};
    await prisma.message.update({ where: { id: claim.messageId }, data: { payload: JSON.stringify(payload) } });
    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER, conversationId, cardId, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    assert.equal(JSON.parse((await prisma.message.findUniqueOrThrow({ where: { id: claim.messageId } })).payload).clarification.status, "processing");
  });

  it("recovers a card when the assistant result is durable but the card was never completed", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_recover_1";
    await createCardMessage({ prisma, conversationId, cardId });
    const claim = await simulateStuckTurn({ prisma, conversationId, cardId, withAssistantResult: true });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");
    if (result.kind === "recovered") {
      assert.equal(result.reply, "已按你的数据起草");
      assert.deepEqual(result.cards, [{ kind: "notice", tone: "info", text: "recovered-result" }]);
      assert.equal(result.state.status, "submitted");
      assert.equal(result.state.submissionId, claim.submissionId);
      assert.deepEqual(result.state.answers, claim.answers);
    }

    const records = await state.listClarificationRecords({ conversationId, userId: OWNER });
    const record = records.find((entry) => entry.card.id === cardId)!;
    assert.equal(record.record.status, "submitted");
    assert.equal(record.record.outcome?.reply, "已按你的数据起草");
    await prisma.$disconnect();
  });

  it("keeps processing when only the user turn persisted (no assistant result yet)", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_user_only_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: false,
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "result_not_persisted");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "processing");
    await prisma.$disconnect();
  });

  it("recovers without re-running the turn: no new message, plan, job, bill or usage", async () => {
    const prisma = new PrismaClient();
    const { runClarificationTurn } = await import("../src/lib/agent/engine");
    const cardId = "cl_rec_noop_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
    });

    const before = await counts(prisma, otherConversationId);
    const result = await runClarificationTurn({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId, claim.submissionId),
    });
    assert.equal(result.replayed, true);
    assert.equal(result.reply, "已按你的数据起草");
    assert.equal(result.clarificationState.status, "submitted");

    const after = await counts(prisma, otherConversationId);
    assert.equal(after.messages, before.messages, "recovery must not write a new message");
    assert.equal(after.runs, before.runs, "recovery must not draft another run");
    assert.equal(after.jobs, before.jobs, "recovery must not create a job");
    assert.equal(after.bills, before.bills, "recovery must not create a bill");
    assert.equal(after.frozen, before.frozen, "recovery must not freeze credits");
    assert.equal(after.available, before.available, "recovery must not debit credits");
    await prisma.$disconnect();
  });

  it("serialises concurrent recovery through the CAS: both observe the same submitted outcome", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_concurrent_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
    });

    const [first, second] = await Promise.all([
      recovery.recoverClarificationIfComplete({
        userId: OWNER,
        conversationId: otherConversationId,
        cardId,
        submissionId: claim.submissionId,
        canonicalHash: claim.canonicalHash,
      }),
      recovery.recoverClarificationIfComplete({
        userId: OWNER,
        conversationId: otherConversationId,
        cardId,
        submissionId: claim.submissionId,
        canonicalHash: claim.canonicalHash,
      }),
    ]);
    assert.equal(first.kind, "recovered");
    assert.equal(second.kind, "recovered");
    if (first.kind === "recovered" && second.kind === "recovered") {
      assert.equal(first.reply, second.reply);
      assert.deepEqual(first.cards, second.cards);
      assert.equal(first.state.status, "submitted");
      assert.equal(second.state.status, "submitted");
    }

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "submitted");
    await prisma.$disconnect();
  });

  it("does not recover on a canonicalHash mismatch (same id, different content)", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_hash_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: "deadbeef", // different content
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "content_mismatch");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "processing");
    await prisma.$disconnect();
  });

  it("does not recover a different submissionId (competing answer)", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_other_id_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: "attempt-2",
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "content_mismatch");
    await prisma.$disconnect();
  });

  it("refuses cross-owner recovery", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_owner_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: INTRUDER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "card_not_found");
    await prisma.$disconnect();
  });

  it("does not recover when the persisted result marker's hash does not match", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_marker_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await simulateStuckTurn({
      prisma,
      conversationId: otherConversationId,
      cardId,
      withAssistantResult: true,
      markerCanonicalHash: "another-hash",
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "result_not_persisted");
    await prisma.$disconnect();
  });
});

describe("JSON / SSE / GET consistency for a recovered card", () => {
  it("JSON recovers, then GET and SSE observe the submitted state", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_http_1";
    await createCardMessage({ prisma, conversationId, cardId });
    await simulateStuckTurn({ prisma, conversationId, cardId, withAssistantResult: true });

    const res = await call("/api/chat", {
      body: { query: "提交澄清回答", conversationId, clarification: submission(cardId) },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      replayed: boolean;
      reply: string;
      clarificationState: { status: string; submissionId: string; answers: unknown[] };
    };
    assert.equal(body.replayed, true);
    assert.equal(body.clarificationState.status, "submitted");
    assert.equal(body.clarificationState.submissionId, "attempt-1");
    assert.deepEqual(body.clarificationState.answers, submission(cardId).answers);

    const history = await call(`/api/chat?conversationId=${conversationId}`, { method: "GET" });
    const payload = (await history.json()) as {
      messages: { clarificationState?: { status: string; submissionId?: string; answers?: unknown[] } }[];
    };
    const withState = payload.messages.find((message) => message.clarificationState?.submissionId === "attempt-1");
    assert.ok(withState, "GET must surface the recovered card state");
    assert.equal(withState?.clarificationState?.status, "submitted");

    // Card already submitted: SSE now replays the stored result (not a 409).
    const sse = await call("/api/chat/stream", {
      body: { query: "提交澄清回答", conversationId, clarification: submission(cardId) },
    });
    assert.equal(sse.status, 200);
    const text = await sse.text();
    assert.match(text, /event: reply/);
    assert.match(text, /"replayed":true/);
    assert.match(text, /"status":"submitted"/);

    const records = await state.listClarificationRecords({ conversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "submitted");
    await prisma.$disconnect();
  });

  it("SSE recovers a stuck card on its own (preflight processing → replay)", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_sse_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    await simulateStuckTurn({ prisma, conversationId: otherConversationId, cardId, withAssistantResult: true });

    const res = await call("/api/chat/stream", {
      body: { query: "提交澄清回答", conversationId: otherConversationId, clarification: submission(cardId) },
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /event: reply/);
    assert.match(text, /event: cards/);
    assert.match(text, /"replayed":true/);
    assert.match(text, /"status":"submitted"/);

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "submitted");
    await prisma.$disconnect();
  });
});

describe("CTRL-230-payload-shape — malformed historical payloads never throw", () => {
  const malformedPayloads = ["null", "123", "\"text\"", "true", "[1,2,3]", "{not json"];

  it("skips null/primitive/array/corrupt payloads and still recovers the valid result", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_shape_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });

    for (const payload of malformedPayloads) {
      await prisma.message.create({
        data: { conversationId: otherConversationId, role: "assistant", content: "corrupt", payload },
      });
    }
    const claim = await claimCard(prisma, otherConversationId, cardId);
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "已按你的数据起草",
        payload: JSON.stringify({
          cards: [{ kind: "notice", tone: "info", text: "recovered-result" }],
          clarificationResult: v2Marker(claim, cardId),
        }),
      },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");
    if (result.kind === "recovered") {
      assert.deepEqual(result.cards, [{ kind: "notice", tone: "info", text: "recovered-result" }]);
      assert.equal(result.state.status, "submitted");
    }
    await prisma.$disconnect();
  });

  it("does not treat a marker without a cards array as a complete result", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_rec_shape_nocards_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await claimCard(prisma, otherConversationId, cardId);
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "x",
        payload: JSON.stringify({
          clarificationResult: v2Marker(claim, cardId),
        }),
      },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "result_not_persisted");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "processing");
    await prisma.$disconnect();
  });

  it("returns not_recoverable (and never throws) when only malformed rows exist", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const cardId = "cl_rec_shape_onlybad_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await claimCard(prisma, otherConversationId, cardId);

    for (const payload of malformedPayloads) {
      await prisma.message.create({
        data: { conversationId: otherConversationId, role: "assistant", content: "corrupt", payload },
      });
    }

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "result_not_persisted");
    await prisma.$disconnect();
  });
});

describe("CTRL-230-finalization — ownership-verified idempotent recovery", () => {
  async function ownerProject(prisma: PrismaClient) {
    return prisma.project.findFirstOrThrow({ where: { userId: OWNER } });
  }

  /** A sealed run is what a plan card points at now; only the id matters here. */
  async function createRunRow(prisma: PrismaClient, input: { userId: string; projectId: string; conversationId?: string | null }) {
    const id = `run_${crypto.randomUUID()}`;
    await prisma.agentRun.create({ data: {
      id, userId: input.userId, projectId: input.projectId, conversationId: input.conversationId ?? null,
      status: "waiting_for_approval", engineVersion: "test", idempotencyKey: `idem-${id}`, inputHash: "a".repeat(64),
    } });
    return id;
  }

  it("refuses to recover when the durable result references a foreign plan", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const intruderProject = await prisma.project.create({ data: { userId: INTRUDER, name: "intruder-p" } });
    const foreignRunId = await createRunRow(prisma, { userId: INTRUDER, projectId: intruderProject.id });
    const cardId = "cl_rec_own_foreign_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await claimCard(prisma, otherConversationId, cardId);
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "x",
        payload: JSON.stringify({
          cards: [{ kind: "plan", plan: { id: foreignRunId } }],
          clarificationResult: v2Marker(claim, cardId),
        }),
      },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "not_recoverable");
    if (result.kind === "not_recoverable") assert.equal(result.reason, "result_ownership_mismatch");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((entry) => entry.card.id === cardId)?.record.status, "processing");
    await prisma.$disconnect();
  });

  it("binds an unclaimed plan idempotently during recovery (never re-drafts)", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const project = await ownerProject(prisma);
    const unboundRunId = await createRunRow(prisma, { userId: OWNER, projectId: project.id });
    const cardId = "cl_rec_own_bind_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await claimCard(prisma, otherConversationId, cardId);
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "x",
        payload: JSON.stringify({
          cards: [{ kind: "plan", plan: { id: unboundRunId } }],
          clarificationResult: v2Marker(claim, cardId),
        }),
      },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");
    if (result.kind === "recovered") assert.equal(result.state.status, "submitted");

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: unboundRunId } });
    assert.equal(run.conversationId, otherConversationId, "recovery binds the unclaimed run to the thread");
    assert.equal(await prisma.agentRun.count({ where: { userId: OWNER, projectId: project.id } }), 1, "no second run was drafted");
    await prisma.$disconnect();
  });

  it("supersedes other pending cards as part of the idempotent finalization", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const older = "cl_rec_sweep_older_1";
    const newer = "cl_rec_sweep_newer_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId: older });
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId: newer });
    const claim = await claimCard(prisma, otherConversationId, newer);
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "x",
        payload: JSON.stringify({
          cards: [{ kind: "notice", tone: "info", text: "recovered-result" }],
          clarificationResult: v2Marker(claim, newer),
        }),
      },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId: newer,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    const olderRecord = records.find((entry) => entry.card.id === older);
    const newerRecord = records.find((entry) => entry.card.id === newer);
    assert.equal(olderRecord?.record.status, "superseded", "the skipped cleanup is replayed idempotently");
    assert.equal(newerRecord?.record.status, "submitted");
    await prisma.$disconnect();
  });

  it("accepts the concurrent winner when a null-plan bind loses the CAS (same user + thread)", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const project = await ownerProject(prisma);
    const unboundRunId = await createRunRow(prisma, { userId: OWNER, projectId: project.id });
    const cardId = "cl_rec_own_bind_loser_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await claimCard(prisma, otherConversationId, cardId);
    const resultPayload = {
      cards: [{ kind: "plan", plan: { id: unboundRunId } }],
      clarificationResult: v2Marker(claim, cardId),
    };
    await prisma.message.create({
      data: { conversationId: otherConversationId, role: "assistant", content: "x", payload: JSON.stringify(resultPayload) },
    });

    // Simulate the concurrent winner: another recovery bound the thread-less run
    // to this very thread before our call runs. Our `updateMany` will match zero
    // rows, and the re-read must accept this same-user/same-thread outcome.
    await prisma.agentRun.updateMany({
      where: { id: unboundRunId, userId: OWNER, conversationId: null },
      data: { conversationId: otherConversationId },
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered", "a lost null-plan CAS must re-read and accept the same-thread winner");
    if (result.kind === "recovered") assert.equal(result.state.status, "submitted");

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: unboundRunId } });
    assert.equal(run.conversationId, otherConversationId);
    await prisma.$disconnect();
  });

  it("does not supersede a pending card authored by a later turn when recovering an older card", async () => {
    const prisma = new PrismaClient();
    const recovery = await import("../src/lib/agent/clarification-recovery");
    const state = await import("../src/lib/agent/clarification-state");
    const older = "cl_rec_sweep_boundary_older_1";
    const later = "cl_rec_sweep_boundary_later_1";

    // Older card A: authored, claimed, and its durable result persisted at T0.
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId: older });
    const claim = await claimCard(prisma, otherConversationId, older);
    const resultAt = new Date("2026-10-23T10:00:00.000Z");
    await prisma.message.create({
      data: {
        conversationId: otherConversationId,
        role: "assistant",
        content: "x",
        createdAt: resultAt,
        payload: JSON.stringify({
          cards: [{ kind: "notice", tone: "info", text: "recovered-result" }],
          clarificationResult: v2Marker(claim, older),
        }),
      },
    });

    // A later turn authors a fresh pending card B, timestamped after A's result.
    await createCardMessage({
      prisma,
      conversationId: otherConversationId,
      cardId: later,
      topic: "some-other-topic",
      createdAt: new Date("2026-10-23T11:00:00.000Z"),
    });

    const result = await recovery.recoverClarificationIfComplete({
      userId: OWNER,
      conversationId: otherConversationId,
      cardId: older,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
    });
    assert.equal(result.kind, "recovered");

    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    const olderRecord = records.find((entry) => entry.card.id === older);
    const laterRecord = records.find((entry) => entry.card.id === later);
    assert.equal(olderRecord?.record.status, "submitted", "the older card is recovered");
    assert.equal(laterRecord?.record.status, "pending", "a later turn's pending card must stay live, not be superseded");
    await prisma.$disconnect();
  });
  it("keeps cards inserted after the durable result even at the exact same timestamp", async () => {
    const prisma = new PrismaClient();
    try {
      const recovery = await import("../src/lib/agent/clarification-recovery");
      const state = await import("../src/lib/agent/clarification-state");
      const at = new Date();
      const thread = await prisma.conversation.create({ data: { userId: OWNER, title: "same timestamp recovery" } });
      const earlier = "cl_rec_tie_earlier_1", active = "cl_rec_tie_active_1", later = "cl_rec_tie_later_1";
      await createCardMessage({ prisma, conversationId: thread.id, cardId: earlier, createdAt: at });
      await createCardMessage({ prisma, conversationId: thread.id, cardId: active, createdAt: at });
      const claim = await claimCard(prisma, thread.id, active);
      await prisma.message.create({ data: {
        conversationId: thread.id, role: "assistant", content: "result", createdAt: at,
        payload: JSON.stringify({ cards: [], clarificationResult: v2Marker(claim, active) }),
      } });
      await createCardMessage({ prisma, conversationId: thread.id, cardId: later, createdAt: at });
      const outcome = await recovery.recoverClarificationIfComplete({ userId: OWNER, conversationId: thread.id, cardId: active, submissionId: claim.submissionId, canonicalHash: claim.canonicalHash });
      assert.equal(outcome.kind, "recovered");
      const records = await state.listClarificationRecords({ userId: OWNER, conversationId: thread.id });
      assert.equal(records.find((r) => r.card.id === earlier)?.record.status, "superseded");
      assert.equal(records.find((r) => r.card.id === active)?.record.status, "submitted");
      assert.equal(records.find((r) => r.card.id === later)?.record.status, "pending");
    } finally { await prisma.$disconnect(); }
  });

  it("does not clean cards against a missing or foreign conversation result boundary", async () => {
    const prisma = new PrismaClient();
    try {
      const state = await import("../src/lib/agent/clarification-state");
      const thread = await prisma.conversation.create({ data: { userId: OWNER, title: "boundary scope" } });
      const other = await prisma.conversation.create({ data: { userId: OWNER, title: "other boundary scope" } });
      const cardId = "cl_rec_foreign_boundary_1";
      await createCardMessage({ prisma, conversationId: thread.id, cardId });
      const foreign = await prisma.message.create({ data: { conversationId: other.id, role: "assistant", content: "foreign result" } });
      for (const beforeMessageId of ["missing-boundary", foreign.id]) {
        assert.equal(await state.supersedePendingCards({ userId: OWNER, conversationId: thread.id, beforeMessageId }), 0);
      }
      const ownBoundary = await prisma.message.create({ data: { conversationId: thread.id, role: "assistant", content: "own result" } });
      assert.equal(await state.supersedePendingCards({ userId: INTRUDER, conversationId: thread.id, beforeMessageId: ownBoundary.id }), 0);
      const records = await state.listClarificationRecords({ userId: OWNER, conversationId: thread.id });
      assert.equal(records.find((r) => r.card.id === cardId)?.record.status, "pending");
    } finally { await prisma.$disconnect(); }
  });

});

/** Claim a card (→processing) and persist its user turn, returning the claim. */
async function claimCard(prisma: PrismaClient, conversationId: string, cardId: string, submissionId = "attempt-1") {
  const state = await import("../src/lib/agent/clarification-state");
  const claim = await state.claimClarificationSubmission({
    userId: OWNER,
    conversationId,
    submission: submission(cardId, submissionId),
  });
  assert.equal(claim.kind, "claimed");
  if (claim.kind !== "claimed") throw new Error("claim failed");
  await prisma.message.create({
    data: {
      conversationId,
      role: "user",
      content: "澄清回答：数据来源：counts.tsv",
      payload: JSON.stringify({
        clarificationSubmission: {
          cardId,
          submissionId: claim.submissionId,
          answers: claim.answers,
          canonicalHash: claim.canonicalHash,
          at: new Date().toISOString(),
        },
      }),
    },
  });
  return claim;
}
