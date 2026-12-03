import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOMNI_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { assertNoPlanLayer } from "./support/plan-layer";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ClarificationCard } from "../src/lib/agent/clarification-contract";
import { removeTempDir } from "./support/temp-cleanup";

let root: string;
const owner = "rna-intake-owner";
let token: string;
let projectId: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "rna-intake-"));
  const dbPath = join(root, "test.db");
  await writeFile(dbPath, "");
  process.env.DATABASE_URL = `file:${dbPath.replace(/\\/g, "/")}`;
  process.env.BIOMNI_CHAT_LLM = "0";
  process.env.HPC_ADAPTER = "mock";
  // Default A1 gate is biomni (D1); this suite exercises clarification intake.
  process.env.BIOMNI_A1_GATE = "frozen";
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { stdio: "pipe", timeout: 30000 });
  // `db push` cannot express the runtime CHECK constraints and triggers: the
  // draft path seals provenance and reads a funding epoch inside its own
  // transaction, and both compare `sqlite_master` text against the canonical
  // DDL. Replay that SQL on the freshly pushed, still-empty database.
  const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
  const { DatabaseSync } = await import("node:sqlite");
  const migrated = new DatabaseSync(dbPath);
  try { installCanonicalRuntimeSchema(migrated as unknown as Parameters<typeof installCanonicalRuntimeSchema>[0]); } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  const { prisma } = await import("../src/lib/db");
  await prisma.user.create({ data: { id: owner, nickname: owner, orgName: "test", phone: "13900009991", wallet: { create: { availableFen: 50000 } } } });
  const project = await prisma.project.create({ data: { userId: owner, name: "RNA intake" } });
  projectId = project.id;
  // Synthetic funding epoch for this fixture database only; a chat draft now
  // carries its funding origin from creation, exactly like `POST /api/runs`.
  const scopeJson = JSON.stringify({ projectId, userId: owner, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${owner}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
  token = await (await import("../src/lib/auth")).createUserSession(owner);
});
after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  await (await import("../src/lib/db")).prisma.$disconnect();
  if (root) await removeTempDir(root);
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
  await assertNoPlanLayer(prisma);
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
  await assertNoPlanLayer((await import("../src/lib/db")).prisma);
});

it("includes inherited strict/report choices in the turn context while a successor card is processing", async () => {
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

  // The plan layer is retired: answering a card runs the A1 turn directly, so
  // this turn must not come back with a plan card, a drafted run or a freeze.
  // (This used to be asserted the other way round — a plan card whose id was the
  // run id, read back off the sealed agentPlanRevision revision 1.)
  assert.equal(result.cards.some((c: { kind: string }) => c.kind === "plan"), false, JSON.stringify(result.cards));
  assert.notEqual(result.decision.action, "propose");
  assert.equal(await prisma.agentRun.count(), 0);
  await assertNoPlanLayer(prisma);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: owner } })).frozenFen, 0);

  // The point of the successor card is that only `comparison` is still open: the
  // inherited data_source/thresholds/deliverables answers must not be re-asked.
  const followUpCards = result.cards.filter((c: { kind: string }) => c.kind === "clarification") as ClarificationCard[];
  const reAsked = followUpCards.flatMap(c => c.questions.map(q => q.id)).filter(id => ["data_source", "thresholds", "deliverables"].includes(id));
  assert.deepEqual(reAsked, []);
  assert.doesNotMatch(result.reply, /还差一项/);

  // ...and they are still on the topic record the next turn reads them from,
  // together with the answer submitted against the successor card.
  const { answeredSlotsForTopic } = await import("../src/lib/agent/clarification-state");
  const saved = await answeredSlotsForTopic({ conversationId: conversation.id, userId: owner, topic: "rnaseq_generic:counts.tsv" });
  const savedAnswer = (id: string) => saved.answers.find(a => a.questionId === id)!;
  assert.equal(savedAnswer("data_source").optionIds[0], "counts");
  assert.equal(savedAnswer("thresholds").optionIds[0], "strict");
  assert.equal(savedAnswer("deliverables").optionIds[0], "report");
  assert.equal(savedAnswer("comparison").text, "treated vs control");

  // The scientific meaning of those choice ids is materialised by the same
  // annotator the A1 research context is built from. The retired plan goal string
  // (which used to carry `fdrLessThan` / `GO/pathway enrichment` verbatim) is no
  // longer the place that holds them.
  const { researchAnswerContext } = await import("../src/lib/agent/dialogue-policy");
  const annotated = researchAnswerContext(saved.answers);
  const answer = (id: string) => annotated.find(a => a.questionId === id)!;
  assert.deepEqual(answer("thresholds").significance, { fdrLessThan: 0.01, absoluteLog2FCGreaterThan: 2 });
  assert.ok(answer("deliverables").requestedOutputs?.includes("GO/pathway enrichment"), JSON.stringify(answer("deliverables")));
  assert.ok(answer("deliverables").requestedOutputs?.includes("written summary report"), JSON.stringify(answer("deliverables")));
});
