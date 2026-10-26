import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "clarification-context-"));
const dbFile = join(root, "fixture.db");
const previousUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
let prisma: typeof import("../src/lib/db").prisma;
let state: typeof import("../src/lib/agent/clarification-state");
const owner = "context-integrity-owner";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  try { db.exec("PRAGMA user_version=0"); } finally { db.close(); }
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  state = await import("../src/lib/agent/clarification-state");
  await prisma.user.create({ data: { id: owner, nickname: "test", orgName: "test", phone: "13900000128" } });
});

after(async () => {
  try { await prisma?.$disconnect(); } finally {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    await rm(root, { recursive: true, force: true });
  }
});

function card(id: string) {
  return { kind: "clarification", version: 1, id, title: "选择比较组", questions: [{
    id: "comparison", title: "比较哪些组？", type: "single", required: true,
    allowCustomAnswer: false, options: [{ id: "case_control", label: "病例与对照" }],
  }] };
}

async function scenario(contextAnswers: unknown, inheritedPresent = true) {
  const conversation = await prisma.conversation.create({ data: { userId: owner } });
  const oldId = `old-${conversation.id}`;
  const currentId = `current-${conversation.id}`;
  await prisma.message.create({ data: {
    conversationId: conversation.id, role: "assistant", content: "older",
    createdAt: new Date(Date.now() - 2000),
    payload: JSON.stringify({ cards: [card(oldId)], clarification: { cardId: oldId, topic: "rna", status: "pending" } }),
  } });
  await prisma.message.create({ data: {
    conversationId: conversation.id, role: "assistant", content: "current", createdAt: new Date(),
    payload: JSON.stringify({ cards: [card(currentId)], clarification: {
      cardId: currentId, topic: "rna", status: "processing", submissionId: "current-attempt",
      ...(inheritedPresent ? { contextAnswers } : {}),
    } }),
  } });
  return { conversationId: conversation.id, userId: owner, currentCardId: currentId, topic: "rna" };
}

test("damaged inherited answers become an inactive history boundary without reviving older cards", async () => {
  const malformed = [
    {}, null, [null], [[]], [{ questionId: "thresholds", optionIds: "table" }],
    [{ questionId: "", optionIds: [] }], [{ questionId: "thresholds", optionIds: [42] }],
    [{ questionId: "thresholds", optionIds: [], text: {} }],
    [{ questionId: "thresholds", optionIds: [], text: "x".repeat(2001) }],
    [{ questionId: "thresholds", optionIds: Array.from({ length: 9 }, (_, i) => `v${i}`) }],
  ];
  for (const value of malformed) {
    const input = await scenario(value);
    const records = await state.listClarificationRecords(input);
    assert.equal(records.length, 2);
    assert.equal(records[1].record.status, "superseded", JSON.stringify(value));
    assert.equal(state.liveCard(records), null, "a damaged successor must not revive its predecessor");
    assert.deepEqual(await state.answeredSlotsForTopic(input), { questionIds: [], answers: [] });
  }
});

test("legacy records without inherited answers and empty inherited lists remain usable", async () => {
  for (const input of [await scenario(undefined, false), await scenario([])]) {
    const records = await state.listClarificationRecords(input);
    assert.equal(records[1].record.status, "processing");
    assert.deepEqual(await state.answeredSlotsForTopic(input), { questionIds: [], answers: [] });
  }
});

test("valid inherited answers outside the successor card preserve latest-answer semantics", async () => {
  const input = await scenario([
    { questionId: "thresholds", optionIds: [], text: "padj=0.05" },
    { questionId: "deliverables", optionIds: ["table"] },
    { questionId: "thresholds", optionIds: [], text: "padj=0.01" },
  ]);
  const records = await state.listClarificationRecords(input);
  assert.equal(records[1].record.status, "processing");
  assert.deepEqual(await state.answeredSlotsForTopic(input), {
    questionIds: ["thresholds", "deliverables"], answers: [
      { questionId: "thresholds", optionIds: [], text: "padj=0.01" },
      { questionId: "deliverables", optionIds: ["table"] },
    ],
  });
  assert.deepEqual(await state.answeredSlotsForTopic({ ...input, userId: "another-owner" }), { questionIds: [], answers: [] });
});
