import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  decideDialogueHeuristic,
  emptyFacts,
  isBareContinuation,
  type ProjectFacts,
} from "../src/lib/agent/dialogue-policy";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });

/**
 * WB1A — 多话题动态澄清的多轮边界。
 *
 * Layer 1 locks the pure policy contracts: what a bare continuation is, that a
 * resumed topic (hint + persisted answers + fresh facts) actually proposes, and
 * that topic switches never inherit another topic's questions.
 *
 * Layer 2 drives the real HTTP entries end-to-end: answered card → upload →
 * bare "继续" must RESUME the topic and draft (previously it fell to meta/inspect
 * and stalled), while a switched free-text query gets its own topic's questions.
 * Every negative case asserts database side effects: no AnalysisPlan/Job/TaskBill
 * and no wallet freeze from a clarification answer or a continuation.
 */
const testRoot = mkdtempSync(join(tmpdir(), "bioagent-wb1a-"));
const dbPath = join(testRoot, "chat-dynamic-boundary.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const OWNER = "u-wb1a-owner";
let ownerToken = "";
let projectId = "";

type ChatBody = { query?: string; conversationId?: string; clarification?: unknown };

async function call(
  path: string,
  init: { body?: ChatBody } = {},
): Promise<Response> {
  const request = new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-user-id": OWNER, "x-auth-token": ownerToken },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const { POST } = await import("../src/app/api/chat/route");
  return POST(request);
}

async function counts(prisma: PrismaClient) {
  const [plans, runs, jobs, bills, wallet] = await Promise.all([
    prisma.analysisPlan.count({ where: { userId: OWNER } }),
    prisma.agentRun.count({ where: { userId: OWNER } }),
    prisma.job.count({ where: { userId: OWNER } }),
    prisma.taskBill.count({ where: { userId: OWNER } }),
    prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } }),
  ]);
  return { plans, runs, jobs, bills, frozen: wallet.frozenFen };
}

function factsWith(over: Partial<ProjectFacts>): ProjectFacts {
  return { ...emptyFacts(), ...over };
}

const completeRnaFacts = factsWith({
  countsFiles: ["counts.tsv"],
  metadataFiles: ["meta.tsv"],
  metadataColumns: ["sample", "group"],
  metadataGroupColumn: "group",
  metadataGroupCount: 2,
});

describe("dialogue policy: bare continuation detection", () => {
  it("accepts bare continuations in both languages", () => {
    for (const q of ["继续", "继续。", "接着", "开始吧", "好的，继续", "可以开始", "go ahead", "proceed", "Continue"]) {
      assert.ok(isBareContinuation(q), `expected bare continuation: ${q}`);
    }
  });
  it("rejects anything that carries new intent — those classify fresh", () => {
    for (const q of ["继续教育是什么", "继续用单细胞做聚类", "继续分析但换成小鼠", "确认计划", "批准", ""]) {
      assert.ok(!isBareContinuation(q), `must NOT be a bare continuation: ${q}`);
    }
  });
});

describe("dialogue policy: a resumed topic proposes from fresh facts", () => {
  it("resumes with hint + persisted answers and proposes once data arrived", () => {
    const decision = decideDialogueHeuristic({
      query: "继续",
      facts: completeRnaFacts,
      answeredSlots: ["data_source", "comparison", "thresholds", "deliverables"],
      answers: [],
      familyHint: "rnaseq_generic",
      fromClarification: true,
    });
    assert.equal(decision.action, "propose");
    assert.equal(decision.family, "rnaseq_generic");
    assert.deepEqual(decision.missing, []);
    assert.equal(decision.pipelineId, "bulk-rnaseq-v1");
  });

  it("without the hint the same turn honestly stays read-only (no invented draft)", () => {
    const decision = decideDialogueHeuristic({ query: "继续", facts: completeRnaFacts });
    assert.equal(decision.action, "inspect");
    assert.equal(decision.family, "meta");
  });

  it("a resumed topic without new data does not re-ask what was already answered", () => {
    const decision = decideDialogueHeuristic({
      query: "继续",
      facts: emptyFacts(),
      answeredSlots: ["data_source", "comparison", "thresholds", "deliverables"],
      answers: [],
      familyHint: "rnaseq_generic",
      fromClarification: true,
    });
    assert.equal(decision.action, "inspect");
    assert.deepEqual(decision.missing, [], "answered data_source is never re-asked; no data → no draft");
  });
});

describe("dialogue policy: topic switches never inherit another topic's questions", () => {
  it("a reproduction request asks for the paper, not the RNA data source", () => {
    const decision = decideDialogueHeuristic({ query: "帮我复现这篇论文的图", facts: emptyFacts() });
    assert.equal(decision.family, "literature_reproduce");
    assert.deepEqual(decision.missing, ["pdf"]);
  });
  it("a mid-conversation switch to plotting asks for the DE table, not FASTQ or data_source", () => {
    const decision = decideDialogueHeuristic({ query: "算了，先画个火山图", facts: emptyFacts() });
    assert.equal(decision.family, "de_visualization");
    assert.deepEqual(decision.missing, ["de_table"]);
  });
  it("single-cell asks its own format/species questions, not the bulk RNA template", () => {
    const decision = decideDialogueHeuristic({ query: "分析我的单细胞数据", facts: emptyFacts() });
    assert.equal(decision.family, "single_cell");
    assert.deepEqual(decision.missing, ["single_cell_input", "species"]);
  });
  it("a data_source=public answer switches the family and asks for the accession", () => {
    const decision = decideDialogueHeuristic({
      query: "用公共数据（GEO/SRA）",
      facts: emptyFacts(),
      answeredSlots: ["data_source", "comparison", "thresholds", "deliverables"],
      answers: [{ questionId: "data_source", optionIds: ["public"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
      familyHint: "counts_differential",
      fromClarification: true,
    });
    assert.equal(decision.family, "public_data");
    assert.deepEqual(decision.missing, ["accession"]);
  });
});

before(async () => {
  await mkdir(dirname(dbPath), { recursive: true });
  await rm(dbPath, { force: true }).catch(() => undefined);
  await writeFile(dbPath, "", "utf8");
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
    timeout: 30000,
  });
  // `db push` cannot express the runtime CHECK constraints and triggers. The
  // resumed turn drafts through the same run-proposal path as any other chat
  // draft, and that path seals provenance + reads a funding epoch inside its
  // own transaction — both compare `sqlite_master` text against the canonical
  // DDL. Without them the resume answers `provenance_schema_not_ready`.
  const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
  const { DatabaseSync } = await import("node:sqlite");
  const migrated = new DatabaseSync(dbPath);
  try { installCanonicalRuntimeSchema(migrated as unknown as Parameters<typeof installCanonicalRuntimeSchema>[0]); } finally { migrated.close(); }
  // Synthetic funding epochs are authorized for this fixture database only.
  process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: { id: OWNER, nickname: OWNER, orgName: "x", phone: "13900009301", wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
  });
  const project = await prisma.project.create({ data: { userId: OWNER, name: "wb1a" } });
  projectId = project.id;
  // Synthetic funding epoch for this fixture database only; a resumed draft now
  // carries its funding origin from creation, exactly like `POST /api/runs`.
  const scopeJson = JSON.stringify({ projectId, userId: OWNER, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${OWNER}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  ownerToken = await auth.createUserSession(OWNER);
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await unlink(`${dbPath}-journal`).catch(() => undefined);
  await unlink(dbPath).catch(() => undefined);
  await rm(testRoot, { recursive: true, force: true });
});

describe("POST /api/chat — multi-turn continuation through the real entries", () => {
  it("does not resume an old submitted analysis after a later knowledge-only turn", async () => {
    const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    try {
      const conversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: null } });
      const asked = await call("/api/chat", { body: { query: "帮我分析转录组数据", conversationId: conversation.id } });
      const body = await asked.json();
      const card = body.cards.find((entry: { kind: string }) => entry.kind === "clarification");
      assert.ok(card);
      const answered = await call("/api/chat", { body: {
        conversationId: conversation.id,
        clarification: { cardId: card.id, submissionId: "knowledge-boundary", answers: [{ questionId: "data_source", optionIds: ["counts"] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }] },
      } });
      assert.equal(answered.status, 200);
      const knowledge = await call("/api/chat", { body: { query: "什么是 FDR", conversationId: conversation.id } });
      const knowledgeBody = await knowledge.json();
      assert.equal(knowledgeBody.decision.action, "explain");
      const continued = await call("/api/chat", { body: { query: "继续", conversationId: conversation.id } });
      const result = await continued.json();
      assert.equal(result.decision.family, "meta", "a non-card topic change must invalidate the old analysis continuation");
    } finally {
      await prisma.$disconnect();
    }
  });
  it("answered card + upload + bare 继续 resumes the topic and drafts, without freezing", async (t) => {
    const prisma = new PrismaClient();
    const conversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: null } });
    const conversationId = conversation.id;

    // T1: no files at all — the assistant must ask for the data source, not price a run.
    const asked = await call("/api/chat", { body: { query: "帮我分析转录组数据", conversationId } });
    assert.equal(asked.status, 200);
    const askedBody = (await asked.json()) as {
      decision: { action: string; missing: string[] };
      cards: { kind: string; id: string; questions: { id: string; options: { id: string }[] }[] }[];
    };
    assert.equal(askedBody.decision.action, "clarify");
    assert.deepEqual(askedBody.decision.missing, ["data_source", "comparison", "thresholds", "deliverables"]);
    const card = askedBody.cards.find((entry) => entry.kind === "clarification")!;
    const countsOption = card.questions[0].options.find((option) => option.id === "counts")!;
    assert.equal((await counts(prisma)).plans, 0, "asking must not draft");

    // T2: the user answers "我上传表达矩阵（counts）" — still no file, so no draft.
    const answered = await call("/api/chat", {
      body: {
        query: "提交澄清回答",
        conversationId,
        clarification: {
          cardId: card.id,
          submissionId: "wb1a-cont-1",
          answers: [{ questionId: "data_source", optionIds: [countsOption.id] }, { questionId: "comparison", optionIds: ["infer"] }, { questionId: "thresholds", optionIds: ["standard"] }, { questionId: "deliverables", optionIds: ["essentials"] }],
        },
      },
    });
    assert.equal(answered.status, 200);
    assert.equal((await counts(prisma)).plans, 0, "answering without data must not draft");
    assert.equal((await counts(prisma)).jobs, 0);
    assert.equal((await counts(prisma)).frozen, 0, "a clarification answer never freezes credits");

    // The upload the user promised: counts + metadata whose `group` column is
    // auto-derivable, so the resumed topic has everything it needs.
    const dir = join(process.cwd(), "blobs", OWNER, projectId, "in");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "wb1a_counts.tsv"), "gene\tctrl1\tctrl2\ttreat1\ttreat2\nTp53\t1\t2\t3\t4\n", "utf8");
    await writeFile(join(dir, "wb1a_meta.tsv"), "sample\tgroup\nctrl1\tcontrol\nctrl2\tcontrol\ntreat1\ttreated\ntreat2\ttreated\n", "utf8");
    await prisma.projectFile.createMany({
      data: [
        { projectId, kind: "counts", name: "wb1a_counts.tsv", relPath: `${OWNER}/${projectId}/in/wb1a_counts.tsv`, size: 44 },
        { projectId, kind: "metadata", name: "wb1a_meta.tsv", relPath: `${OWNER}/${projectId}/in/wb1a_meta.tsv`, size: 66 },
      ],
    });
    t.after(async () => {
      await prisma.projectFile.deleteMany({ where: { projectId } });
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await prisma.$disconnect();
    });

    // T3: bare "继续" — previously classified as meta/inspect and stalled; it must
    // resume the answered topic off the fresh facts and draft.
    const resumed = await call("/api/chat", { body: { query: "继续", conversationId } });
    assert.equal(resumed.status, 200);
    const resumedBody = (await resumed.json()) as {
      decision: { action: string };
      cards: { kind: string; plan?: { status: string; pipelineId: string } }[];
    };
    assert.equal(resumedBody.decision.action, "propose", "continuation must resume the topic and propose");
    const planCard = resumedBody.cards.find((entry) => entry.kind === "plan");
    assert.ok(planCard?.plan, `a complete resumed flow drafts a plan: ${JSON.stringify(resumedBody)}`);
    assert.equal(planCard?.plan?.status, "draft");
    assert.equal(planCard?.plan?.pipelineId, "bulk-rnaseq-v1");
    // The draft is a run: the plan card's id *is* the run id, and the inherited
    // answers live on the sealed revision 1 rather than on an AnalysisPlan row.
    const drafted = await prisma.agentRun.findUniqueOrThrow({ where: { id: planCard!.plan!.id }, select: { planId: true } });
    assert.equal(drafted.planId, null, "a continuation draft writes a run, not a plan row");
    const sealed = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: planCard!.plan!.id, revision: 1 } });
    const a1Params = (JSON.parse(sealed.planJson) as { params: Record<string, unknown> }).params;
    assert.equal(a1Params.execution, "a1");
    assert.match(a1Params.goal, /rnaseq_generic/);
    assert.match(a1Params.goal, /wb1a_counts.tsv/);
    assert.equal(a1Params.a1ResearchContext.family, "rnaseq_generic");

    const snapshot = await counts(prisma);
    assert.equal(snapshot.runs, 1, "the continuation drafts exactly one run");
    assert.equal(snapshot.plans, 0, "and still writes no AnalysisPlan row");
    assert.equal(snapshot.jobs, 0, "a continuation draft is not a submitted job");
    assert.equal(snapshot.bills, 0);
    assert.equal(snapshot.frozen, 0, "continuing never freezes credits");
  });

  it("a bare 继续 with no prior topic stays read-only instead of crashing", async () => {
    const prisma = new PrismaClient();
    const conversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: null } });
    const before = await counts(prisma);
    const res = await call("/api/chat", { body: { query: "继续", conversationId: conversation.id } });
    assert.equal(res.status, 200);
    const after = await counts(prisma);
    assert.equal(after.plans, before.plans, "nothing to resume → nothing to draft");
    assert.equal(after.jobs, before.jobs);
    await prisma.$disconnect();
  });

  it("a free-text switch gets the new topic's questions and never the old card's", async () => {
    const prisma = new PrismaClient();
    const conversation = await prisma.conversation.create({ data: { userId: OWNER, projectId: null } });
    const conversationId = conversation.id;
    const before = await counts(prisma);

    const asked = await call("/api/chat", { body: { query: "帮我分析转录组数据", conversationId } });
    const askedBody = (await asked.json()) as {
      cards: { kind: string; id: string; questions: { id: string }[] }[];
    };
    const card = askedBody.cards.find((entry) => entry.kind === "clarification")!;
    assert.equal(card.questions[0].id, "data_source");

    // Free-text switch (not a continuation, not a submission): the pending RNA
    // card must NOT bleed its data_source question into the new topic.
    const switched = await call("/api/chat", { body: { query: "算了，先画个火山图", conversationId } });
    assert.equal(switched.status, 200);
    const switchedBody = (await switched.json()) as {
      decision: { action: string; family: string; missing: string[] };
      cards: { kind: string; id: string; questions: { id: string }[] }[];
    };
    assert.equal(switchedBody.decision.family, "de_visualization");
    assert.deepEqual(switchedBody.decision.missing, ["de_table"]);
    const newCard = switchedBody.cards.find((entry) => entry.kind === "clarification")!;
    assert.equal(newCard.id !== card.id, true, "the new topic gets its own card");
    assert.deepEqual(
      newCard.questions.map((question) => question.id),
      ["de_table"],
      "no RNA-template question inherits across the switch",
    );
    const after = await counts(prisma);
    assert.equal(after.plans, before.plans, "a topic switch clarifies — it never drafts");
    await prisma.$disconnect();
  });
});
