import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "clarification-evidence-"));
const dbFile = join(root, "test.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_TEST_MODE = "1";
let prisma: typeof import("../src/lib/db").prisma;
let readEvidence: typeof import("../src/lib/agent/clarification-evidence").readClarificationEvidence;
let digest: typeof import("../src/lib/agent/clarification-state").canonicalAnswersDigest;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  ({ prisma } = await import("../src/lib/db"));
  ({ readClarificationEvidence: readEvidence } = await import("../src/lib/agent/clarification-evidence"));
  ({ canonicalAnswersDigest: digest } = await import("../src/lib/agent/clarification-state"));
});
after(async () => {
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
});

const card = { kind: "clarification", version: 1, id: "card-1", title: "Questions", questions: [
  { id: "choices", title: "Choices", type: "multiple", required: true, allowCustomAnswer: false, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
  { id: "detail", title: "Detail", type: "text", required: true, allowCustomAnswer: true, options: [] },
] };
const canonicalAnswers = [{ questionId: "choices", optionIds: ["a", "b"] }, { questionId: "detail", optionIds: [], text: "hello" }];
const rawAnswers = [{ questionId: "detail", optionIds: [], text: "  hello  " }, { questionId: "choices", optionIds: ["b", "a"] }];

async function fixture() {
  const userId = randomUUID();
  const otherId = randomUUID();
  await prisma.user.createMany({ data: [userId, otherId].map(id => ({ id, phone: id, nickname: id, orgName: "test" })) });
  const conversation = await prisma.conversation.create({ data: { userId } });
  const otherConversation = await prisma.conversation.create({ data: { userId } });
  const canonicalHash = digest(canonicalAnswers);
  const payload = { cards: [card], clarification: { cardId: card.id, status: "submitted", submissionId: "submission-1", canonicalHash, answers: rawAnswers, outcome: { reply: "done", cards: [] } } };
  const message = await prisma.message.create({ data: { conversationId: conversation.id, role: "assistant", content: "", payload: JSON.stringify(payload) } });
  const input = { userId, conversationId: conversation.id, cardId: card.id, submissionId: "submission-1", canonicalHash };
  return { input, payload, message, otherId, otherConversation };
}

test("reads owner-scoped completed evidence in canonical form without writes", async () => {
  const f = await fixture();
  const beforeRows = await prisma.message.findMany({ orderBy: { id: "asc" } });
  const beforeConversations = await prisma.conversation.findMany({ orderBy: { id: "asc" } });
  assert.deepEqual(await readEvidence(f.input), { schema: 1, conversationId: f.input.conversationId, cardId: card.id, submissionId: f.input.submissionId, canonicalHash: f.input.canonicalHash, hashAlgorithm: "sha256-canonical-answers-v1", answers: canonicalAnswers });
  assert.equal(await readEvidence({ ...f.input, userId: f.otherId }), null);
  assert.equal(await readEvidence({ ...f.input, conversationId: f.otherConversation.id }), null);
  assert.deepEqual(await prisma.message.findMany({ orderBy: { id: "asc" } }), beforeRows);
  assert.deepEqual(await prisma.conversation.findMany({ orderBy: { id: "asc" } }), beforeConversations);
});

test("rejects incomplete, non-submitted and tampered records", async () => {
  const f = await fixture();
  const cases: Array<[string, unknown]> = [
    ["missing outcome", { ...f.payload.clarification, outcome: undefined }],
    ["missing outcome reply", { ...f.payload.clarification, outcome: { cards: [] } }],
    ["missing outcome cards", { ...f.payload.clarification, outcome: { reply: "done" } }],
    ["missing answers", { ...f.payload.clarification, answers: undefined }],
    ["missing required answer", { ...f.payload.clarification, answers: [rawAnswers[0]] }],
    ["missing hash", { ...f.payload.clarification, canonicalHash: undefined }],
    ["processing", { ...f.payload.clarification, status: "processing" }],
    ["superseded", { ...f.payload.clarification, status: "superseded" }],
    ["tampered answers", { ...f.payload.clarification, answers: [{ ...rawAnswers[0], text: "changed" }, rawAnswers[1]] }],
  ];
  for (const [name, clarification] of cases) {
    await prisma.message.update({ where: { id: f.message.id }, data: { payload: JSON.stringify({ ...f.payload, clarification }) } });
    assert.equal(await readEvidence(f.input), null, name);
  }
  await prisma.message.update({ where: { id: f.message.id }, data: { payload: JSON.stringify(f.payload) } });
  assert.equal(await readEvidence({ ...f.input, canonicalHash: "0".repeat(64) }), null);
  await prisma.message.update({ where: { id: f.message.id }, data: { payload: JSON.stringify({ ...f.payload, clarification: { ...f.payload.clarification, canonicalHash: "0".repeat(64) } }) } });
  assert.equal(await readEvidence({ ...f.input, canonicalHash: "0".repeat(64) }), null);
  assert.equal(await readEvidence({ ...f.input, submissionId: "other" }), null);
});

test("rejects duplicate card IDs in messages or card definitions", async () => {
  const f = await fixture();
  const duplicate = await prisma.message.create({ data: { conversationId: f.input.conversationId, role: "assistant", content: "", payload: JSON.stringify({ clarification: { cardId: card.id } }) } });
  assert.equal(await readEvidence(f.input), null);
  await prisma.message.delete({ where: { id: duplicate.id } });
  await prisma.message.update({ where: { id: f.message.id }, data: { payload: JSON.stringify({ ...f.payload, cards: [card, card] }) } });
  assert.equal(await readEvidence(f.input), null);
  await prisma.message.update({ where: { id: f.message.id }, data: { payload: JSON.stringify({ ...f.payload, cards: [card, { ...card, questions: null }] }) } });
  assert.equal(await readEvidence(f.input), null);
});
