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
  // Default A1 gate is biomni (D1); this suite exercises clarification intake.
  process.env.BIOGENIUS_A1_GATE = "frozen";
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

async function chat(body: object) {
  const { POST } = await import("../src/app/api/chat/route");
  const response = await POST(new Request("http://localhost/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json", "x-user-id": owner, "x-auth-token": token }, body: JSON.stringify(body),
  }));
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

it("returns all four questions and accepts saved preferences without a draft/error when files are absent", async () => {
  const first = await chat({ query: "I have RNA-seq data and want differential gene expression analysis and a volcano plot." });
  const card = first.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  assert.deepEqual(card.questions.map(q => q.id), ["data_source", "comparison", "thresholds", "deliverables"]);
  const answers = card.questions.map(q => ({ questionId: q.id, optionIds: [q.options[0].id] }));
  const accepted = await chat({ conversationId: first.conversationId, clarification: { cardId: card.id, submissionId: "rna-intake", answers } });
  assert.equal(accepted.clarificationState.status, "submitted");
  assert.equal(accepted.decision.action, "inspect");
  assert.doesNotMatch(accepted.reply, /还差一项|起草.*失败|ProposalNotReady/);
  const continued = await chat({ conversationId: first.conversationId, query: "continue" });
  assert.equal(continued.decision.action, "inspect");
  assert.doesNotMatch(continued.reply, /还差一项|起草.*失败|ProposalNotReady/);
  const { prisma } = await import("../src/lib/db");
  assert.equal(await prisma.analysisPlan.count(), 0);
  assert.equal(await prisma.job.count(), 0);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
});

it("carries strict thresholds and report preferences across the public accession successor card", async () => {
  const first = await chat({ query: "I have RNA-seq data and want differential gene expression analysis and a volcano plot." });
  const card = first.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  const answers = [
    { questionId: "data_source", optionIds: ["public"] },
    { questionId: "comparison", optionIds: ["paired"] },
    { questionId: "thresholds", optionIds: ["strict"] },
    { questionId: "deliverables", optionIds: ["report"] },
  ];
  const next = await chat({ conversationId: first.conversationId, clarification: { cardId: card.id, submissionId: "choose-public", answers } });
  const accession = next.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  assert.deepEqual(accession.questions.map(q => q.id), ["accession"]);
  await chat({ conversationId: first.conversationId, clarification: { cardId: accession.id, submissionId: "accession", answers: [{ questionId: "accession", optionIds: [], text: "GSE1234" }] } });
  const { answeredSlotsForTopic } = await import("../src/lib/agent/clarification-state");
  const saved = await answeredSlotsForTopic({ conversationId: first.conversationId, userId: owner, topic: "public_data:none" });
  assert.equal(saved.answers.find(a => a.questionId === "thresholds")?.optionIds[0], "strict");
  assert.equal(saved.answers.find(a => a.questionId === "deliverables")?.optionIds[0], "report");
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

it("accepts the legacy free-text table answer with no table without hitting the draft guard", async () => {
  const first = await chat({ query: "画个火山图" });
  const card = first.cards.find((c: { kind: string }) => c.kind === "clarification") as ClarificationCard;
  const accepted = await chat({ conversationId: first.conversationId, clarification: {
    cardId: card.id, submissionId: "legacy-first", answers: [{ questionId: "de_table", optionIds: [], text: "第一个" }],
  } });
  assert.equal(accepted.decision.action, "inspect");
  assert.doesNotMatch(accepted.reply, /还差一项|起草.*失败|ProposalNotReady/);
  assert.equal(await (await import("../src/lib/db")).prisma.analysisPlan.count(), 0);
});

it("includes inherited strict/report choices in the proposal while a successor card is processing", async () => {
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
  await prisma.message.create({ data: { conversationId: conversation.id, role: "assistant", content: "Follow-up", payload: JSON.stringify({ cards: [card], clarification: { cardId: card.id, status: "pending", topic: "rnaseq_generic:counts.tsv", contextAnswers: inherited } }) } });
  const result = await chat({ conversationId: conversation.id, clarification: { cardId: card.id, submissionId: "successor", answers: [{ questionId: "comparison", optionIds: [], text: "treated vs control" }] } });
  const planCard = result.cards.find((c: { kind: string }) => c.kind === "plan");
  assert.ok(planCard, JSON.stringify(result));
  const plan = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: planCard.plan.id } });
  const params = JSON.parse(plan.paramsJson);
  const context = params.a1ResearchContext;
  assert.equal(context.answers.find((a: { questionId: string }) => a.questionId === "thresholds").optionIds[0], "strict");
  assert.equal(context.answers.find((a: { questionId: string }) => a.questionId === "deliverables").optionIds[0], "report");
  assert.deepEqual(context.answers.find((a: { questionId: string }) => a.questionId === "thresholds").significance, { fdrLessThan: 0.01, absoluteLog2FCGreaterThan: 2 });
  assert.match(params.goal, /fdrLessThan.*0\.01/);
  assert.match(params.goal, /absoluteLog2FCGreaterThan.*2/);
  assert.match(params.goal, /GO\/pathway enrichment/);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);
});
