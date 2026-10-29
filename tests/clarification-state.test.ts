import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * Clarification life cycle on a throwaway SQLite file. Nothing here inherits the
 * deployment DATABASE_URL: the URL is set before the app's Prisma singleton is
 * imported, and the schema is pushed into prisma/clarification-state.db.
 *
 * The URL is ABSOLUTE (`file:<cwd>/prisma/...`) so the Prisma CLI and the
 * generated Prisma client resolve the same file regardless of the schema dir
 * the client was generated against. The file is created explicitly before
 * `db push` so the push never depends on relative-path resolution.
 */
const dbPath = join(process.cwd(), "prisma", "clarification-state.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const OWNER = "u-cl-owner";
const INTRUDER = "u-cl-intruder";
let conversationId = "";
let otherConversationId = "";

async function seedUser(prisma: PrismaClient, id: string, phone: string) {
  await prisma.user.create({
    data: { id, nickname: id, orgName: "x", phone, wallet: { create: { availableFen: 10000, frozenFen: 0 } } },
  });
  const project = await prisma.project.create({ data: { userId: id, name: `p-${id}` } });
  return project;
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
      payload: JSON.stringify({
        cards: [card],
        clarification: { cardId: card.id, status: "pending", topic: input.topic ?? decision.topic },
      }),
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
  return message.id;
}

function submission(cardId: string, submissionId = "attempt-1", optionId = "counts") {
  return {
    cardId,
    submissionId,
    answers: [
      { questionId: "data_source", optionIds: [optionId] },
      { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
      { questionId: "thresholds", optionIds: ["strict"] },
      { questionId: "deliverables", optionIds: ["qc_heatmap"] },
    ],
  };
}

before(async () => {
  const { mkdir, rm, writeFile } = await import("node:fs/promises");
  await mkdir(dirname(dbPath), { recursive: true });
  await rm(dbPath, { force: true }).catch(() => undefined);
  await writeFile(dbPath, "", "utf8");
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  const prisma = new PrismaClient();
  const project = await seedUser(prisma, OWNER, "13900009001");
  await seedUser(prisma, INTRUDER, "13900009002");
  const conversation = await prisma.conversation.create({
    data: { userId: OWNER, projectId: project.id, title: "dialogue" },
  });
  conversationId = conversation.id;
  const other = await prisma.conversation.create({
    data: { userId: OWNER, projectId: project.id, title: "other" },
  });
  otherConversationId = other.id;
  await prisma.$disconnect();
});

after(async () => {
  const { unlink } = await import("node:fs/promises");
  await unlink(`${dbPath}-journal`).catch(() => undefined);
  await unlink(dbPath).catch(() => undefined);
});

describe("clarification claim is exactly-once and idempotent", () => {
  it("claims once, rejects the concurrent sibling, then replays the stored outcome", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_claim_1";
    const messageId = await createCardMessage({ prisma, conversationId, cardId });

    const [first, second] = await Promise.all([
      state.claimClarificationSubmission({ userId: OWNER, conversationId, submission: submission(cardId) }),
      state.claimClarificationSubmission({ userId: OWNER, conversationId, submission: submission(cardId) }),
    ]);
    const claimed = [first, second].filter((entry) => entry.kind === "claimed");
    const rejected = [first, second].filter((entry) => entry.kind !== "claimed");
    assert.equal(claimed.length, 1, "only one request may run the turn");
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].kind, "error");
    if (rejected[0].kind === "error") {
      assert.equal(rejected[0].status, 409);
      assert.equal(rejected[0].code, "clarification_processing");
    }

    const winner = claimed[0];
    assert.equal(winner.kind, "claimed");
    if (winner.kind !== "claimed") return;
    assert.equal(winner.messageId, messageId);
    assert.deepEqual(winner.answers, submission(cardId).answers);

    const completed = await state.completeClarificationSubmission({
      messageId: winner.messageId,
      expectedPayload: winner.expectedPayload,
      submissionId: winner.submissionId,
      canonicalHash: winner.canonicalHash,
      answers: winner.answers,
      reply: "已按你的数据起草",
      cards: [{ kind: "notice", tone: "info", text: "x" }],
    });
    assert.equal(completed, true);

    // Same submissionId + same canonical answers: replay, never a second run.
    const replay = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(cardId),
    });
    assert.equal(replay.kind, "replay");
    if (replay.kind === "replay") {
      assert.equal(replay.reply, "已按你的数据起草");
      assert.equal(replay.state.status, "submitted");
      assert.equal(replay.state.submissionId, "attempt-1");
    }
    await prisma.$disconnect();
  });

  it("rejects changed answers under the same submissionId, and a second submission for one card", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_cl_claim_2";
    await createCardMessage({ prisma, conversationId, cardId });
    const claim = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(cardId, "attempt-a", "counts"),
    });
    assert.equal(claim.kind, "claimed");
    if (claim.kind !== "claimed") return;
    await state.completeClarificationSubmission({
      messageId: claim.messageId,
      expectedPayload: claim.expectedPayload,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
      answers: claim.answers,
      reply: "ok",
      cards: [],
    });

    const changed = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(cardId, "attempt-a", "fastq"),
    });
    assert.equal(changed.kind, "error");
    if (changed.kind === "error") {
      assert.equal(changed.status, 409);
      assert.equal(changed.code, "clarification_conflict");
    }

    const secondAttempt = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(cardId, "attempt-b", "counts"),
    });
    assert.equal(secondAttempt.kind, "error");
    if (secondAttempt.kind === "error") assert.equal(secondAttempt.code, "clarification_conflict");
    await prisma.$disconnect();
  });

  it("rejects forged options and a missing required answer with 400", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_claim_3";
    await createCardMessage({ prisma, conversationId, cardId });

    const forged = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(cardId, "attempt-1", "not-an-option"),
    });
    assert.equal(forged.kind, "error");
    if (forged.kind === "error") {
      assert.equal(forged.status, 400);
      assert.equal(forged.code, "clarification_invalid");
    }

    const empty = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: { cardId, submissionId: "attempt-1", answers: [] },
    });
    assert.equal(empty.kind, "error");
    if (empty.kind === "error") {
      assert.equal(empty.status, 400);
      assert.equal(empty.code, "clarification_invalid");
    }
    await prisma.$disconnect();
  });

  it("keeps ownership: another account cannot claim a card of this conversation", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_claim_4";
    await createCardMessage({ prisma, conversationId, cardId });
    const foreign = await state.claimClarificationSubmission({
      userId: INTRUDER,
      conversationId,
      submission: submission(cardId),
    });
    assert.equal(foreign.kind, "error");
    if (foreign.kind === "error") assert.equal(foreign.status, 404);

    const unknownCard = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission("cl_does_not_exist"),
    });
    assert.equal(unknownCard.kind, "error");
    if (unknownCard.kind === "error") assert.equal(unknownCard.code, "clarification_not_found");
    await prisma.$disconnect();
  });
});

describe("clarification supersession, expiry and recovery", () => {
  it("only keeps the newest card live", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const older = "cl_sup_1";
    const newer = "cl_sup_2";
    const olderMessageId = await createCardMessage({ prisma, conversationId, cardId: older });
    await createCardMessage({ prisma, conversationId, cardId: newer });

    const records = await state.listClarificationRecords({ conversationId, userId: OWNER });
    const olderRecord = records.find((entry) => entry.messageId === olderMessageId);
    assert.ok(olderRecord);
    const later = records.slice(records.indexOf(olderRecord) + 1);
    assert.equal(state.effectiveStatus(olderRecord, later), "superseded");
    assert.ok(state.liveCard(records));

    const attempt = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId,
      submission: submission(older),
    });
    assert.equal(attempt.kind, "error");
    if (attempt.kind === "error") assert.equal(attempt.code, "clarification_superseded");
    await prisma.$disconnect();
  });

  it("expires a card that nobody answered within the TTL", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_ttl_1";
    const conversation = await prisma.conversation.create({
      data: { userId: OWNER, projectId: (await prisma.project.findFirstOrThrow({ where: { userId: OWNER } })).id },
    });
    await createCardMessage({
      prisma,
      conversationId: conversation.id,
      cardId,
      createdAt: new Date(Date.now() - state.CLARIFICATION_TTL_MS - 60_000),
    });
    const records = await state.listClarificationRecords({ conversationId: conversation.id, userId: OWNER });
    assert.equal(records.length, 1);
    assert.equal(state.effectiveStatus(records[0], []), "superseded");
    const attempt = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: conversation.id,
      submission: submission(cardId),
    });
    assert.equal(attempt.kind, "error");
    if (attempt.kind === "error") assert.equal(attempt.code, "clarification_superseded");
    await prisma.$disconnect();
  });

  it("a stale release cannot reopen a newer claim of the same submission", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_stale_release";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const input = { userId: OWNER, conversationId: otherConversationId, submission: submission(cardId) };
    const first = await state.claimClarificationSubmission(input);
    assert.equal(first.kind, "claimed");
    if (first.kind !== "claimed") return;
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: first.messageId } })).payload, first.expectedPayload);
    assert.equal(await state.releaseClarificationClaim({ ...first, error: "first failure" }), true);
    const second = await state.claimClarificationSubmission(input);
    assert.equal(second.kind, "claimed");
    if (second.kind !== "claimed") return;
    assert.notEqual(first.expectedPayload, second.expectedPayload, "each claim has its own generation");
    assert.equal(await state.releaseClarificationClaim({ ...first, error: "late first failure" }), false);
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: second.messageId } })).payload, second.expectedPayload);
    const blocked = await state.claimClarificationSubmission(input);
    assert.equal(blocked.kind, "error");
    if (blocked.kind === "error") assert.equal(blocked.code, "clarification_processing");
    assert.equal(await state.releaseClarificationClaim({ ...second, error: "second failure" }), true);
  });

  it("rejects malformed persisted answers and outcomes without exposing them as history", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const state = await import("../src/lib/agent/clarification-state");
    const project = await prisma.project.findFirstOrThrow({ where: { userId: OWNER } });
    const conversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id } });
    const olderCardId = "cl_before_damaged";
    await createCardMessage({ prisma, conversationId: conversation.id, cardId: olderCardId });
    const damaged = [
      { answers: {} },
      { answers: [null] },
      { answers: [{ questionId: "data_source", optionIds: [123] }] },
      { answers: [{ questionId: "unknown", optionIds: [] }] },
      { answers: [{ questionId: "data_source", optionIds: ["unknown"] }] },
      { outcome: { reply: 123, cards: [] } },
      { outcome: { reply: "ok", cards: "corrupt" } },
    ];
    for (const [index, damage] of damaged.entries()) {
      const cardId = `cl_damaged_${index}`;
      const id = await createCardMessage({ prisma, conversationId: conversation.id, cardId, topic: "damaged" });
      const row = await prisma.message.findUniqueOrThrow({ where: { id } });
      const payload = JSON.parse(row.payload);
      payload.clarification = { ...payload.clarification, status: "submitted", ...damage };
      await prisma.message.update({ where: { id }, data: { payload: JSON.stringify(payload) } });
    }
    const records = await state.listClarificationRecords({ conversationId: conversation.id, userId: OWNER });
    assert.equal(records.length, damaged.length + 1, "damaged cards must remain inactive history boundaries");
    for (const record of records.slice(1)) {
      assert.equal(state.toClarificationState(record, []).status, "superseded");
      assert.equal(record.record.answers, undefined);
      assert.equal(record.record.outcome, undefined);
    }
    assert.equal(state.liveCard(records), null, "a damaged newer card cannot revive an older pending card");
    const staleClaim = await state.claimClarificationSubmission({
      userId: OWNER, conversationId: conversation.id, submission: submission(olderCardId),
    });
    assert.equal(staleClaim.kind, "error");
    if (staleClaim.kind === "error") assert.equal(staleClaim.code, "clarification_superseded");
    assert.deepEqual(await state.answeredSlotsForTopic({ conversationId: conversation.id, userId: OWNER, topic: "damaged" }), {
      questionIds: [], answers: [],
    });
  });

  it("a legacy submitted record without an outcome is history but not a successful replay", async (t) => {
    const prisma = new PrismaClient();
    t.after(() => prisma.$disconnect());
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_missing_outcome";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const input = { userId: OWNER, conversationId: otherConversationId, submission: submission(cardId) };
    const claim = await state.claimClarificationSubmission(input);
    assert.equal(claim.kind, "claimed");
    if (claim.kind !== "claimed") return;
    const payload = JSON.parse(claim.expectedPayload);
    payload.clarification.status = "submitted";
    delete payload.clarification.claimedAt;
    delete payload.clarification.claimId;
    delete payload.clarification.resultBindingVersion;
    await prisma.message.update({ where: { id: claim.messageId }, data: { payload: JSON.stringify(payload) } });
    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    assert.equal(records.find((record) => record.messageId === claim.messageId)?.record.status, "submitted");
    const replay = await state.claimClarificationSubmission(input);
    assert.equal(replay.kind, "error");
    if (replay.kind === "error") assert.equal(replay.code, "clarification_failed");
  });

  it("releases a caught failure back to pending so a retry can succeed", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_recover_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId),
    });
    assert.equal(claim.kind, "claimed");
    if (claim.kind !== "claimed") return;

    // While claimed, a retry is told to recover rather than being re-run.
    const blocked = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId),
    });
    assert.equal(blocked.kind, "error");
    if (blocked.kind === "error") assert.equal(blocked.retryable, true);

    const released = await state.releaseClarificationClaim({
      messageId: claim.messageId,
      expectedPayload: claim.expectedPayload,
      error: "model timeout",
    });
    assert.equal(released, true);

    const retry = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId),
    });
    assert.equal(retry.kind, "claimed");
    await prisma.$disconnect();
  });

  it("surfaces processing as processing (not submitted), so a stuck claim is never reported done (P2-③)", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_processing_state_1";
    const messageId = await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId),
    });
    assert.equal(claim.kind, "claimed");
    if (claim.kind !== "claimed") return;

    // Side effects were persisted but the turn did not complete: the record
    // stays `processing`. It must NOT be reported as submitted (no result), and
    // NOT reopened as pending (a retry would re-run the model and re-draft).
    const records = await state.listClarificationRecords({ conversationId: otherConversationId, userId: OWNER });
    const record = records.find((entry) => entry.messageId === messageId);
    assert.ok(record);
    const stateView = state.toClarificationState(record!, []);
    assert.equal(stateView.status, "processing");
    assert.equal(stateView.submissionId, "attempt-1");
    assert.equal(stateView.answers, undefined, "no canonical answers until submitted");

    // A same-payload retry hits the in-progress conflict and does not re-run.
    const retry = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId),
    });
    assert.equal(retry.kind, "error");
    if (retry.kind === "error") {
      assert.equal(retry.status, 409);
      assert.equal(retry.code, "clarification_processing");
      assert.equal(retry.retryable, true);
    }
    await prisma.$disconnect();
  });

  it("classifies a processing retry by submission AND content (same id same content, same id changed content, different id)", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_processing_conflict_1";
    await createCardMessage({ prisma, conversationId: otherConversationId, cardId });
    const claim = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId, "attempt-1", "counts"),
    });
    assert.equal(claim.kind, "claimed");

    // Same submissionId + same canonical content: an in-flight retry (retryable).
    const same = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId, "attempt-1", "counts"),
    });
    assert.equal(same.kind, "error");
    if (same.kind === "error") {
      assert.equal(same.status, 409);
      assert.equal(same.code, "clarification_processing");
      assert.equal(same.retryable, true);
    }

    // Same submissionId + different content: a conflict, NOT a retryable retry.
    const changed = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId, "attempt-1", "fastq"),
    });
    assert.equal(changed.kind, "error");
    if (changed.kind === "error") {
      assert.equal(changed.status, 409);
      assert.equal(changed.code, "clarification_conflict");
      assert.equal(changed.retryable, false);
    }

    // Different submissionId: a competing answer, NOT a retryable retry.
    const other = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: otherConversationId,
      submission: submission(cardId, "attempt-2", "counts"),
    });
    assert.equal(other.kind, "error");
    if (other.kind === "error") {
      assert.equal(other.status, 409);
      assert.equal(other.code, "clarification_conflict");
      assert.equal(other.retryable, false);
    }
    await prisma.$disconnect();
  });

  it("remembers answered slots per topic so the next turn does not re-ask them", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const cardId = "cl_answered_1";
    const conversation = await prisma.conversation.create({
      data: { userId: OWNER, projectId: (await prisma.project.findFirstOrThrow({ where: { userId: OWNER } })).id },
    });
    await createCardMessage({
      prisma,
      conversationId: conversation.id,
      cardId,
      topic: "rnaseq_generic:counts.tsv",
    });
    const claim = await state.claimClarificationSubmission({
      userId: OWNER,
      conversationId: conversation.id,
      submission: submission(cardId),
    });
    assert.equal(claim.kind, "claimed");
    if (claim.kind !== "claimed") return;
    await state.completeClarificationSubmission({
      messageId: claim.messageId,
      expectedPayload: claim.expectedPayload,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
      answers: claim.answers,
      reply: "ok",
      cards: [],
    });

    const answered = await state.answeredSlotsForTopic({
      conversationId: conversation.id,
      userId: OWNER,
      topic: "rnaseq_generic:counts.tsv",
    });
    assert.deepEqual(answered.questionIds, ["data_source", "comparison", "thresholds", "deliverables"]);
    const otherTopic = await state.answeredSlotsForTopic({
      conversationId: conversation.id,
      userId: OWNER,
      topic: "fastq_pipeline:fastq4",
    });
    assert.deepEqual(otherTopic.questionIds, []);
    await prisma.$disconnect();
  });

  it("supersedes older pending cards without touching the one just authored", async () => {
    const prisma = new PrismaClient();
    const state = await import("../src/lib/agent/clarification-state");
    const conversation = await prisma.conversation.create({
      data: { userId: OWNER, projectId: (await prisma.project.findFirstOrThrow({ where: { userId: OWNER } })).id },
    });
    const first = "cl_sweep_1";
    const second = "cl_sweep_2";
    await createCardMessage({ prisma, conversationId: conversation.id, cardId: first });
    await createCardMessage({ prisma, conversationId: conversation.id, cardId: second });
    const swept = await state.supersedePendingCards({
      conversationId: conversation.id,
      userId: OWNER,
      keepCardId: second,
    });
    assert.equal(swept, 1);
    const records = await state.listClarificationRecords({ conversationId: conversation.id, userId: OWNER });
    const statuses = records.map((entry) => state.effectiveStatus(entry, records.slice(records.indexOf(entry) + 1)));
    assert.equal(statuses[1], "pending");
    await prisma.$disconnect();
  });
});
