import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { PrismaClient } from "@prisma/client";
import { retrievePipelines, selectPipelineFromQuery } from "../src/lib/agent/retrieve";
import { diagnoseFailure, isReviseIntent } from "../src/lib/agent/revise";
import { lexicalScore } from "../src/lib/agent/text";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });

const dbFile = join(mkdtempSync(join(tmpdir(), "retrieve-revise-")), "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
// Deterministic canned replies: tsx auto-loads the developer .env, which may
// provide the LLM key under either name — force the rule engine in tests.
process.env.DEEPSEEK_API_KEY = "";
delete process.env.LLM_API_KEY;
process.env.BIOGENIUS_CHAT_LLM = "0";
// Hermetic lesson store: diagnosis now retrieves historical lessons, and the
// repo's real data/lessons must not leak into assertion-sensitive reasons.
process.env.BIOGENIUS_LESSONS_ROOT = mkdtempSync(join(tmpdir(), "bg-lessons-revise-"));

describe("lexicalScore", () => {
  it("ranks longer exact alias hits above weak keyword overlap", () => {
    const bulk = lexicalScore("帮我做 bulk RNA-seq 差异分析", ["bulk rna-seq", "转录组"], ["counts", "deseq"]);
    const plot = lexicalScore("帮我做 bulk RNA-seq 差异分析", ["画图", "plot"], ["volcano"]);
    assert.ok(bulk > plot);
  });
});

describe("retrievePipelines / selectPipelineFromQuery", () => {
  it("selects Bulk RNA-Seq for counts / DESeq intents", () => {
    const hit = selectPipelineFromQuery("帮我做 bulk RNA-seq 差异分析");
    assert.equal(hit?.pipelineId, "bulk-rnaseq-v1");
    assert.ok(hit!.score >= 12);
    const counts = selectPipelineFromQuery("用 counts 矩阵做表达量分析");
    assert.equal(counts?.pipelineId, "bulk-rnaseq-v1");
  });

  it("selects Plot Agent for volcano / 画图 intents", () => {
    const hit = selectPipelineFromQuery("画一张火山图");
    assert.equal(hit?.pipelineId, "plot-agent-v1");
    assert.equal(hit?.params.kind, "volcano");
  });

  it("drafts the registered chart kind for specialized figure intents", () => {
    // The retrieval surface covers every kind in PLOT_KINDS, not only the
    // classic ten: umap / histogram / manhattan / cox_forest / venn each draft
    // their own kind instead of collapsing onto a generic chart.
    const umap = selectPipelineFromQuery("画一张 UMAP 图");
    assert.equal(umap?.pipelineId, "plot-agent-v1");
    assert.equal(umap?.params.kind, "umap");
    assert.equal(selectPipelineFromQuery("画一张直方图")?.params.kind, "histogram");
    assert.equal(selectPipelineFromQuery("画一张曼哈顿图")?.params.kind, "manhattan");
    assert.equal(selectPipelineFromQuery("画一张 Cox 森林图")?.params.kind, "cox_forest");
    assert.equal(selectPipelineFromQuery("画一张韦恩图")?.params.kind, "venn");
    assert.equal(selectPipelineFromQuery("画一张 Kaplan-Meier")?.params.kind, "km");
  });

  it("attaches species templates for bulk RNA-Seq", () => {
    const mouse = selectPipelineFromQuery("小鼠 RNA-seq 差异分析");
    assert.equal(mouse?.pipelineId, "bulk-rnaseq-v1");
    assert.equal(mouse?.params.species, "mouse");
    const plant = selectPipelineFromQuery("拟南芥转录组");
    assert.equal(plant?.pipelineId, "bulk-rnaseq-v1");
    assert.equal(plant?.params.species, "arabidopsis");
  });

  it("ranks plot above bulk for explicit draw intents", () => {
    const hits = retrievePipelines("科研画图 柱状图");
    assert.equal(hits[0]?.pipelineId, "plot-agent-v1");
  });

  it("falls back to regex intent when the lexical score is weak", () => {
    const hit = selectPipelineFromQuery("遗传度估计");
    assert.equal(hit?.pipelineId, "heritability-v1");
    assert.equal(hit?.source, "regex");
  });

  it("falls back to regex intent for specialized assays", () => {
    // A bare assay name scores below the lexical threshold, so the regex
    // intent table routes it; the RCTD variant also matches the SKU's own
    // catalog description and is therefore routed lexically.
    const hit = selectPipelineFromQuery("空间反卷积");
    assert.equal(hit?.pipelineId, "spatial-deconv-v1");
    assert.equal(hit?.source, "regex");
    assert.equal(selectPipelineFromQuery("空间反卷积 RCTD")?.pipelineId, "spatial-deconv-v1");
  });

  it("keeps the intent mode when a strong lexical hit picks the same pipeline", () => {
    const rctd = selectPipelineFromQuery("空间反卷积 RCTD");
    assert.equal(rctd?.pipelineId, "spatial-deconv-v1");
    assert.equal(rctd?.params.mode, "deconv");
    const mapping = selectPipelineFromQuery("single2spatial 映射到空间");
    assert.equal(mapping?.pipelineId, "spatial-deconv-v1");
    assert.equal(mapping?.params.mode, "mapping");
  });
});

describe("revise intent and diagnoseFailure", () => {
  it("detects revise phrasing", () => {
    assert.equal(isReviseIntent("根据日志修订计划"), true);
    assert.equal(isReviseIntent("帮我做 bulk RNA-seq"), false);
  });

  it("proposes more samples when groups are too small", () => {
    const proposal = diagnoseFailure({
      id: "job_x",
      pipelineId: "bulk-rnaseq-v1",
      error: "每个分组至少 2 个样本",
      logTail: "[deseq] treat=treat ctrl=ctrl genes=10 samples=2",
      params: { species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" },
      sampleCount: 2,
    });
    assert.ok(proposal.sampleCount >= 6);
    assert.equal(proposal.params.revisedFromJobId, "job_x");
    assert.match(proposal.reason, /分组/);
  });

  it("switches volcano to bar when log2FC is missing", () => {
    const proposal = diagnoseFailure({
      id: "job_plot",
      pipelineId: "plot-agent-v1",
      error: "差异表需要 gene 与 log2FC 列",
      logTail: "差异表需要 gene 与 log2FC 列",
      params: { kind: "volcano" },
      sampleCount: 1,
    });
    assert.equal(proposal.params.kind, "bar");
  });
});

describe("engine: revise creates draft without freeze", () => {
  let DatabaseSync: typeof import("node:sqlite").DatabaseSync;
  before(async () => {
    ({ DatabaseSync } = await import("node:sqlite"));
    const rawDb = new DatabaseSync(dbFile);
    rawDb.exec("PRAGMA user_version=0");
    rawDb.close();
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "inherit",
    });
    // `db push` cannot express the runtime CHECK constraints and triggers. The
    // chat draft now seals provenance and reads a funding epoch inside its own
    // transaction, and both compare `sqlite_master` text against the canonical
    // DDL — without them the revise turn answers a notice instead of a card.
    const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
    const migrated = new DatabaseSync(dbFile);
    try { installCanonicalRuntimeSchema(migrated as unknown as Parameters<typeof installCanonicalRuntimeSchema>[0]); } finally { migrated.close(); }
    // Synthetic funding epochs are authorized for this fixture database only.
    process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
    setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  });

  after(async () => {
    setFundingFixtureResolverForTests(undefined);
    const { unlink } = await import("fs/promises");
    await unlink(dbFile).catch(() => undefined);
  });

  it("drafts revision plan without charging", async () => {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const prisma = new PrismaClient();
    const uid = "u-revise-p0";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "revise",
        orgName: "x",
        phone: "13900000888",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });

    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    // Synthetic funding epoch for this fixture database only; a chat draft now
    // carries its funding origin from creation, exactly like `POST /api/runs`.
    const scopeJson = JSON.stringify({ projectId: project.id, userId: uid, version: 1 });
    const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
    const epoch = { epochId: `fixture-${uid}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
    await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
    const failedPlan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        pipelineId: "bulk-rnaseq-v1",
        status: "confirmed",
        paramsJson: JSON.stringify({ species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" }),
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        sampleCount: 2,
        estimateFen: 100,
      },
    });
    await prisma.job.create({
      data: {
        id: "job-revise-p0",
        userId: uid,
        projectId: project.id,
        planId: failedPlan.id,
        pipelineId: "bulk-rnaseq-v1",
        adapter: "mock",
        status: "failed",
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        error: "每个分组至少 2 个样本",
        logTail: "[deseq] samples=2\n每个分组至少 2 个样本\n",
      },
    });

    const revised = await runZhisheng({ query: "任务失败了，根据日志修订计划再跑一次", userId: uid });
    const revCard = revised.cards.find((c) => c.kind === "plan");
    assert.ok(revCard && revCard.kind === "plan");
    assert.equal(revCard.plan.status, "draft");
    assert.ok(revCard.plan.sampleCount >= 6);
    assert.equal(revCard.plan.params.revisedFromJobId, "job-revise-p0");
    assert.match(revised.reply, /修订计划/);
    assert.doesNotMatch(revised.reply, /已提交超算|已经扣费/);

    const bills = await prisma.taskBill.count({ where: { userId: uid } });
    assert.equal(bills, 0, "unconfirmed revision must not freeze credits");

    await prisma.$disconnect();
  });
});
