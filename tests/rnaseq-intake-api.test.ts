import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClarificationCard } from "../src/lib/agent/clarification-contract";

let root: string;
const owner = "rna-intake-owner";
let token: string;
let projectId: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "rna-intake-"));
  const dbPath = join(root, "test.db");
  await writeFile(dbPath, "");
  process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, "/")}`;
  process.env.BIOGENIUS_CHAT_LLM = "0";
  process.env.HPC_ADAPTER = "mock";
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", timeout: 30000 });
  const { prisma } = await import("../src/lib/db");
  await prisma.user.create({ data: { id: owner, nickname: owner, orgName: "test", phone: "13900009991", wallet: { create: { availableFen: 50000 } } } });
  const project = await prisma.project.create({ data: { userId: owner, name: "RNA intake" } });
  projectId = project.id;
  token = await (await import("../src/lib/auth")).createUserSession(owner);
});
after(async () => {
  await (await import("../src/lib/db")).prisma.$disconnect();
  if (root) await rm(root, { recursive: true, force: true });
});

async function chatResponse(body: object) {
  const { POST } = await import("../src/app/api/chat/route");
  return POST(new Request("http://localhost/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify(body),
  }));
}

async function chat(body: object) {
  const response = await chatResponse(body);
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

it("rejects submissions to retired intake cards without creating a plan or freezing funds", async () => {
  const first = await chat({ query: "I have RNA-seq data and want differential gene expression analysis and a volcano plot." });
  const card = first.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  assert.deepEqual(card.questions.map(q => q.id), ["data_source", "comparison", "thresholds", "deliverables"]);
  const answers = card.questions.map(q => ({ questionId: q.id, optionIds: [q.options[0].id] }));
  const response = await chatResponse({ conversationId: first.conversationId, clarification: { cardId: card.id, submissionId: "rna-intake", answers } });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "clarification_disabled_in_biomni_mode");
  const { prisma } = await import("../src/lib/db");
  assert.equal(await prisma.analysisPlan.count(), 0);
  assert.equal(await prisma.job.count(), 0);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
});

it("ignores SVG/log outputs while acknowledging the actual FASTQ sample count", async () => {
  const { prisma } = await import("../src/lib/db");
  for (const name of ["fig_top_expressed_genes.svg", "fig_expression_distribution.svg", "featurecounts.log", "s1.fastq.gz", "s2.fastq.gz"]) {
    await prisma.projectFile.create({ data: { projectId, name, kind: "file", relPath: `test/${name}`, size: 1n, sha256: "test" } });
  }
  const result = await chat({ query: "I have RNA-seq data and want differential gene expression analysis and a volcano plot." });
  const card = result.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  assert.deepEqual(card.questions.map(q => q.id), ["comparison", "thresholds", "deliverables"]);
  assert.match(result.reply, /2 FASTQ samples/);
  assert.doesNotMatch(result.reply, /\.svg|featurecounts\.log|Which differential table/);
});

it("preserves historical successor answers when a new submission is rejected", async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.projectFile.create({ data: { projectId, name: "counts.tsv", kind: "counts", relPath: "test/counts.tsv", size: 1n, sha256: "test" } });
  const conversation = await prisma.conversation.create({ data: { userId: owner, projectId } });
  const card: ClarificationCard = {
    kind: "clarification", version: 1, id: "cl_successor", title: "Comparison",
    questions: [{ id: "comparison", title: "Which groups?", type: "text", required: true, allowCustomAnswer: true, options: [] }],
  };
  const inherited = [
    { questionId: "data_source", optionIds: ["counts"] },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["report"] },
  ];
  const message = await prisma.message.create({ data: { conversationId: conversation.id, role: "assistant", content: "Follow-up", payload: JSON.stringify({ cards: [card], clarification: { cardId: card.id, status: "pending", topic: "rnaseq_generic:counts.tsv", contextAnswers: inherited } }) } });
  const result = await chatResponse({ conversationId: conversation.id, clarification: { cardId: card.id, submissionId: "successor", answers: [{ questionId: "comparison", optionIds: [], text: "treated vs control" }] } });
  assert.equal(result.status, 409);
  assert.equal((await result.json()).code, "clarification_disabled_in_biomni_mode");
  const historical = await prisma.message.findUniqueOrThrow({ where: { id: message.id } });
  assert.equal(historical.payload, message.payload);
  assert.equal(await prisma.analysisPlan.count({ where: { conversationId: conversation.id } }), 0);
});
