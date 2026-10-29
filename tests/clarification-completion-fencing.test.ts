import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const dir = mkdtempSync(join(tmpdir(), "clarification-fencing-"));
const dbUrl = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
let prisma: PrismaClient;
let conversationId: string;

before(async () => {
  writeFileSync(join(dir, "test.db"), "", { flag: "wx" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  prisma = new PrismaClient();
  await prisma.user.create({ data: { id: "fence-owner", nickname: "owner", orgName: "x", phone: "13900009991", wallet: { create: { availableFen: 0, frozenFen: 0 } } } });
  const project = await prisma.project.create({ data: { userId: "fence-owner", name: "test" } });
  const conversation = await prisma.conversation.create({ data: { userId: "fence-owner", projectId: project.id } });
  conversationId = conversation.id;
});
after(async () => {
  await prisma?.$disconnect();
  const singleton = await import("../src/lib/db");
  await singleton.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

it("fences claim generations and acknowledges only identical concurrent completions", async () => {
  const policy = await import("../src/lib/agent/dialogue-policy");
  const state = await import("../src/lib/agent/clarification-state");
  const decideInput = { query: "帮我做个 RNA-seq 差异分析", facts: policy.emptyFacts() };
  const decision = policy.decideDialogueHeuristic(decideInput);
  assert.equal(decision.action, "clarify");
  const card = policy.buildClarificationCard(decision, decideInput, "fence-card");
  await prisma.message.create({ data: { conversationId, role: "assistant", content: "信息", payload: JSON.stringify({ cards: [card], clarification: { cardId: card.id, status: "pending", topic: decision.topic } }) } });
  const submission = { cardId: card.id, submissionId: "same", answers: [
    { questionId: "data_source", optionIds: ["counts"] },
    { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["qc_heatmap"] },
  ] };
  const input = { userId: "fence-owner", conversationId, submission };
  const a = await state.claimClarificationSubmission(input);
  assert.equal(a.kind, "claimed");
  if (a.kind !== "claimed") throw new Error("claim A failed");
  assert.equal(await state.releaseClarificationClaim({ ...a, error: "retry" }), true);
  const b = await state.claimClarificationSubmission(input);
  assert.equal(b.kind, "claimed");
  if (b.kind !== "claimed") throw new Error("claim B failed");
  assert.notEqual(JSON.parse(a.expectedPayload).clarification.claimId, JSON.parse(b.expectedPayload).clarification.claimId);
  const outcome = { reply: "done", cards: [] };
  assert.equal(await state.completeClarificationSubmission({ ...a, ...outcome }), false);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: b.messageId } })).payload, b.expectedPayload);
  const results = await Promise.all(Array.from({ length: 5 }, () => state.completeClarificationSubmission({ ...b, ...outcome })));
  assert.deepEqual(results, [true, true, true, true, true]);
  const saved = (await prisma.message.findUniqueOrThrow({ where: { id: b.messageId } })).payload;
  const record = JSON.parse(saved).clarification;
  assert.equal(record.status, "submitted");
  assert.deepEqual(record.outcome, outcome);
  assert.equal(record.claimId, JSON.parse(b.expectedPayload).clarification.claimId);
  assert.equal(await state.completeClarificationSubmission({ ...b, ...outcome, canonicalHash: "different" }), false);
  assert.deepEqual(await Promise.all([state.completeClarificationSubmission({ ...b, ...outcome }), state.completeClarificationSubmission({ ...b, ...outcome, reply: "different" })]), [true, false]);
  assert.equal(await state.completeClarificationSubmission({ ...a, ...outcome }), false);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: b.messageId } })).payload, saved);
});



it("replays a legacy claim without a claimId only for its exact completion", async () => {
  const policy = await import("../src/lib/agent/dialogue-policy");
  const state = await import("../src/lib/agent/clarification-state");
  const decideInput = { query: "帮我做个 RNA-seq 差异分析", facts: policy.emptyFacts() };
  const decision = policy.decideDialogueHeuristic(decideInput);
  assert.equal(decision.action, "clarify");
  const card = policy.buildClarificationCard(decision, decideInput, "legacy-fence-card");
  await prisma.message.create({ data: { conversationId, role: "assistant", content: "信息", payload: JSON.stringify({ cards: [card], clarification: { cardId: card.id, status: "pending", topic: decision.topic } }) } });
  const submission = { cardId: card.id, submissionId: "legacy", answers: [
    { questionId: "data_source", optionIds: ["counts"] },
    { questionId: "comparison", optionIds: ["two_groups"], text: "treated vs control" },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["qc_heatmap"] },
  ] };
  const claim = await state.claimClarificationSubmission({ userId: "fence-owner", conversationId, submission });
  assert.equal(claim.kind, "claimed");
  if (claim.kind !== "claimed") throw new Error("legacy claim failed");
  const legacy = JSON.parse(claim.expectedPayload);
  delete legacy.clarification.claimId;
  delete legacy.clarification.resultBindingVersion;
  const expectedPayload = JSON.stringify(legacy);
  await prisma.message.update({ where: { id: claim.messageId }, data: { payload: expectedPayload } });
  const outcome = { reply: "legacy done", cards: [] };
  const completion = { ...claim, expectedPayload, ...outcome };
  assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => state.completeClarificationSubmission(completion))), [true, true, true, true, true]);
  const saved = (await prisma.message.findUniqueOrThrow({ where: { id: claim.messageId } })).payload;
  const record = JSON.parse(saved).clarification;
  assert.equal(record.status, "submitted");
  assert.equal(record.claimId, undefined);
  assert.deepEqual(record.outcome, outcome);
  assert.equal(await state.completeClarificationSubmission({ ...claim, ...outcome }), false, "a modern claim must not match a legacy completion");
  assert.equal(await state.completeClarificationSubmission({ ...completion, reply: "different" }), false);
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: claim.messageId } })).payload, saved);
});
