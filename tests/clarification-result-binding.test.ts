import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

/**
 * The durable `clarificationResult` marker must prove the same claim generation
 * as the stored `processing` record. These tests drive the real state/recovery
 * modules against an isolated SQLite database: no model, no worker, no network.
 *
 * Recovery is fail-closed by construction: zero candidates means the result was
 * never persisted, and two or more candidates (or a marker from another
 * generation) keeps the card processing instead of replaying an ambiguous one.
 */

const dir = mkdtempSync(join(tmpdir(), "clarification-binding-"));
const dbUrl = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";

const OWNER = "binding-owner";
const OTHER = "binding-other";

let prisma: PrismaClient;
let otherPrisma: PrismaClient;
let conversationId: string;
let otherConversationId: string;

before(async () => {
  writeFileSync(join(dir, "test.db"), "", { flag: "wx" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  prisma = new PrismaClient();
  // A second pool on the same file is how a competing writer (another request
  // or process) makes its insert visible without sharing an in-process client.
  otherPrisma = new PrismaClient();

  await prisma.user.create({ data: { id: OWNER, nickname: "owner", orgName: "x", phone: "13900008881", wallet: { create: { availableFen: 0, frozenFen: 0 } } } });
  const project = await prisma.project.create({ data: { userId: OWNER, name: "binding" } });
  conversationId = (await prisma.conversation.create({ data: { userId: OWNER, projectId: project.id } })).id;

  await prisma.user.create({ data: { id: OTHER, nickname: "other", orgName: "x", phone: "13900008882", wallet: { create: { availableFen: 0, frozenFen: 0 } } } });
  const otherProject = await prisma.project.create({ data: { userId: OTHER, name: "other" } });
  otherConversationId = (await prisma.conversation.create({ data: { userId: OTHER, projectId: otherProject.id } })).id;
});

after(async () => {
  await prisma?.$disconnect();
  await otherPrisma?.$disconnect();
  const singleton = await import("../src/lib/db");
  await singleton.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ANSWERS = [
  { questionId: "data_source", optionIds: ["counts"] },
  { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
  { questionId: "thresholds", optionIds: ["strict"] },
  { questionId: "deliverables", optionIds: ["qc_heatmap"] },
];

/** A server-authored pending card, persisted exactly like the engine does. */
async function createCard(cardId: string): Promise<{ id: string }> {
  const policy = await import("../src/lib/agent/dialogue-policy");
  const decideInput = { query: "帮我做个 RNA-seq 差异分析", facts: policy.emptyFacts() };
  const decision = policy.decideDialogueHeuristic(decideInput);
  assert.equal(decision.action, "clarify");
  const card = policy.buildClarificationCard(decision, decideInput, cardId);
  await prisma.message.create({
    data: {
      conversationId,
      role: "assistant",
      content: "信息",
      payload: JSON.stringify({ cards: [card], clarification: { cardId: card.id, status: "pending", topic: decision.topic } }),
    },
  });
  return { id: card.id };
}

async function claimCard(cardId: string, submissionId: string) {
  const state = await import("../src/lib/agent/clarification-state");
  const claim = await state.claimClarificationSubmission({
    userId: OWNER,
    conversationId,
    submission: { cardId, submissionId, answers: ANSWERS },
  });
  assert.equal(claim.kind, "claimed");
  if (claim.kind !== "claimed") throw new Error("claim failed");
  return claim;
}

type Marker = { cardId: string; submissionId: string; canonicalHash: string; claimId?: string; schemaVersion?: 2 };

/** Persist one assistant result row carrying a `clarificationResult` marker. */
async function addResult(
  marker: Marker,
  options: { reply?: string; cards?: unknown[]; payload?: Record<string, unknown> } = {},
  client: PrismaClient = prisma,
): Promise<string> {
  const payload = options.payload ?? { cards: options.cards ?? [], clarificationResult: marker };
  return (await client.message.create({
    data: { conversationId, role: "assistant", content: options.reply ?? "done", payload: JSON.stringify(payload) },
  })).id;
}

async function recover(cardId: string, submissionId: string, canonicalHash: string, userId = OWNER) {
  const recovery = await import("../src/lib/agent/clarification-recovery");
  return recovery.recoverClarificationIfComplete({ userId, conversationId, cardId, submissionId, canonicalHash });
}

async function storedRecord(messageId: string) {
  const row = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
  return JSON.parse(row.payload).clarification;
}

it("recovers a v2 claim only from a v2 marker carrying the same claimId", async () => {
  const card = await createCard("binding-v2-card");
  const claim = await claimCard(card.id, "binding-v2-sub");

  // A legacy (unversioned) marker with the exact three structural keys is not
  // generation proof for a v2 claim.
  const markerId = await addResult({ cardId: card.id, submissionId: "binding-v2-sub", canonicalHash: claim.canonicalHash });
  assert.deepEqual(await recover(card.id, "binding-v2-sub", claim.canonicalHash), { kind: "not_recoverable", reason: "result_not_persisted" });
  assert.equal((await storedRecord(claim.messageId)).status, "processing");

  // The same identity, now bound to the claim generation.
  await prisma.message.update({ where: { id: markerId }, data: { payload: JSON.stringify({ cards: [], clarificationResult: { cardId: card.id, submissionId: "binding-v2-sub", canonicalHash: claim.canonicalHash, claimId: claim.claimId, schemaVersion: 2 } }) } });
  const messagesBefore = await prisma.message.count({ where: { conversationId } });
  const recovered = await recover(card.id, "binding-v2-sub", claim.canonicalHash);
  assert.equal(recovered.kind, "recovered");
  if (recovered.kind !== "recovered") throw new Error("v2 recovery failed");
  assert.equal(await prisma.message.count({ where: { conversationId } }), messagesBefore, "recovery must not write a new message");
  const record = await storedRecord(claim.messageId);
  assert.equal(record.status, "submitted");
  assert.equal(record.claimId, claim.claimId);
  assert.equal(record.resultBindingVersion, 2);
  assert.deepEqual(record.answers, claim.answers);
  assert.deepEqual(record.outcome, { reply: "done", cards: [] });
});

it("rejects absent, legacy and wrong-generation markers for a v2 claim", async () => {
  const card = await createCard("binding-reject-card");
  const claim = await claimCard(card.id, "binding-reject-sub");
  const base = { cardId: card.id, submissionId: "binding-reject-sub", canonicalHash: claim.canonicalHash };

  // Absent marker: the result row was never fully persisted.
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");

  const markerId = await addResult(base);
  assert.deepEqual(await recover(card.id, base.submissionId, base.canonicalHash), { kind: "not_recoverable", reason: "result_not_persisted" });

  // Same identity, another generation.
  const setMarker = async (marker: Record<string, unknown>) =>
    prisma.message.update({ where: { id: markerId }, data: { payload: JSON.stringify({ cards: [], clarificationResult: marker }) } });

  await setMarker({ ...base, claimId: "another-generation", schemaVersion: 2 });
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");

  // Right generation, wrong canonical content.
  await setMarker({ ...base, claimId: claim.claimId, schemaVersion: 2, canonicalHash: "0".repeat(64) });
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");

  // Right generation and content, but not a complete result (no cards array).
  await prisma.message.update({ where: { id: markerId }, data: { payload: JSON.stringify({ clarificationResult: { ...base, claimId: claim.claimId, schemaVersion: 2 } }) } });
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");

  // Still processing after every rejection.
  assert.equal((await storedRecord(claim.messageId)).status, "processing");

  await setMarker({ ...base, claimId: claim.claimId, schemaVersion: 2 });
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "recovered");
});

it("rejects duplicate and conflicting result identities instead of picking one", async () => {
  const card = await createCard("binding-duplicate-card");
  const claim = await claimCard(card.id, "binding-duplicate-sub");
  const marker = { cardId: card.id, submissionId: "binding-duplicate-sub", canonicalHash: claim.canonicalHash, claimId: claim.claimId, schemaVersion: 2 as const };

  const first = await addResult(marker, { reply: "first" });
  const second = await addResult(marker, { reply: "second" });
  assert.deepEqual(await recover(card.id, marker.submissionId, marker.canonicalHash), { kind: "not_recoverable", reason: "result_not_persisted" });
  assert.equal((await storedRecord(claim.messageId)).status, "processing");

  // Conflicting content under the same identity is still ambiguity.
  await prisma.message.delete({ where: { id: second } });
  const conflicting = await addResult({ ...marker, canonicalHash: "f".repeat(64) });
  assert.equal((await recover(card.id, marker.submissionId, marker.canonicalHash)).kind, "not_recoverable");

  // Removing the conflict leaves exactly one provable result.
  await prisma.message.delete({ where: { id: conflicting } });
  const recovered = await recover(card.id, marker.submissionId, marker.canonicalHash);
  assert.equal(recovered.kind, "recovered");
  if (recovered.kind !== "recovered") throw new Error("recovery failed");
  assert.equal(recovered.reply, "first");
  assert.equal((await storedRecord(claim.messageId)).status, "submitted");
});

it("allows a legacy claim only its own unique unversioned marker", async () => {
  const state = await import("../src/lib/agent/clarification-state");
  const card = await createCard("binding-legacy-card");
  const claim = await claimCard(card.id, "binding-legacy-sub");
  const legacy = JSON.parse(claim.expectedPayload);
  delete legacy.clarification.claimId;
  delete legacy.clarification.resultBindingVersion;
  const expectedPayload = JSON.stringify(legacy);
  await prisma.message.update({ where: { id: claim.messageId }, data: { payload: expectedPayload } });

  const base = { cardId: card.id, submissionId: "binding-legacy-sub", canonicalHash: claim.canonicalHash };
  // A versioned marker must not satisfy an unversioned claim.
  const versioned = await addResult({ ...base, claimId: claim.claimId, schemaVersion: 2 });
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");
  await prisma.message.delete({ where: { id: versioned } });

  // Two unversioned markers are ambiguous even though each is individually valid.
  await addResult(base);
  const second = await addResult(base);
  assert.equal((await recover(card.id, base.submissionId, base.canonicalHash)).kind, "not_recoverable");
  await prisma.message.delete({ where: { id: second } });

  const recovered = await recover(card.id, base.submissionId, base.canonicalHash);
  assert.equal(recovered.kind, "recovered");
  if (recovered.kind !== "recovered") throw new Error("legacy recovery failed");
  assert.equal(recovered.reply, "done");
  const record = await storedRecord(claim.messageId);
  assert.equal(record.claimId, undefined);
  assert.equal(record.resultBindingVersion, undefined);
  assert.equal(record.status, "submitted");
});

it("does not let another account recover a card or marker", async () => {
  const card = await createCard("binding-owner-card");
  const claim = await claimCard(card.id, "binding-owner-sub");
  await addResult({ cardId: card.id, submissionId: "binding-owner-sub", canonicalHash: claim.canonicalHash, claimId: claim.claimId, schemaVersion: 2 });

  assert.deepEqual(await recover(card.id, "binding-owner-sub", claim.canonicalHash, OTHER), { kind: "not_recoverable", reason: "card_not_found" });
  assert.equal((await storedRecord(claim.messageId)).status, "processing");
  assert.notEqual(otherConversationId, conversationId);
});

it("sees a marker written by another connection and rejects a duplicate from it", async () => {
  const card = await createCard("binding-cross-card");
  const claim = await claimCard(card.id, "binding-cross-sub");
  const marker = { cardId: card.id, submissionId: "binding-cross-sub", canonicalHash: claim.canonicalHash, claimId: claim.claimId, schemaVersion: 2 as const };

  const fromOther = await addResult(marker, { reply: "other-connection" }, otherPrisma);
  assert.equal(await prisma.message.count({ where: { id: fromOther } }), 1, "second connection must share the database");
  const recovered = await recover(card.id, marker.submissionId, marker.canonicalHash);
  assert.equal(recovered.kind, "recovered");
  if (recovered.kind !== "recovered") throw new Error("cross-connection recovery failed");
  assert.equal(recovered.reply, "other-connection");

  const card2 = await createCard("binding-cross-duplicate-card");
  const claim2 = await claimCard(card2.id, "binding-cross-duplicate-sub");
  const marker2 = { cardId: card2.id, submissionId: "binding-cross-duplicate-sub", canonicalHash: claim2.canonicalHash, claimId: claim2.claimId, schemaVersion: 2 as const };
  const one = await addResult(marker2, { reply: "one" });
  const two = await addResult(marker2, { reply: "two" }, otherPrisma);
  assert.equal((await recover(card2.id, marker2.submissionId, marker2.canonicalHash)).kind, "not_recoverable");
  await otherPrisma.message.delete({ where: { id: two } });
  assert.equal((await recover(card2.id, marker2.submissionId, marker2.canonicalHash)).kind, "recovered");
  assert.equal(await prisma.message.count({ where: { id: one } }), 1);
});
