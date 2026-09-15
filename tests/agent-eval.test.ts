import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";
import { decideZhisheng } from "../src/lib/agent/decide";
import { retrievePipelines, selectOpenPipeline } from "../src/lib/agent/retrieve";
import { searchKnowHow } from "../src/lib/agent/knowhow";
import { diagnoseFailure } from "../src/lib/agent/revise";
import { matchClosedOffering } from "../src/lib/agent/policy";

const dbUrl = "file:./test.db";
process.env.DATABASE_URL = dbUrl;
process.env.DEEPSEEK_API_KEY = "";

describe("retrieval: plan reasonableness", () => {
  it("selects Bulk RNA-Seq for counts / DESeq intents", () => {
    const hit = selectOpenPipeline("帮我做 bulk RNA-seq 差异分析");
    assert.equal(hit?.id, "bulk-rnaseq-v1");
    assert.equal(hit?.status, "open");
    const counts = selectOpenPipeline("用 counts 矩阵做表达量分析");
    assert.equal(counts?.id, "bulk-rnaseq-v1");
  });

  it("selects Plot Agent for volcano / 画图 intents", () => {
    const hit = selectOpenPipeline("画一张火山图");
    assert.equal(hit?.id, "plot-agent-v1");
    assert.equal(hit?.template?.defaults.kind, "volcano");
  });

  it("attaches species templates from the catalog", () => {
    const mouse = selectOpenPipeline("小鼠 RNA-seq 差异分析");
    assert.equal(mouse?.id, "bulk-rnaseq-v1");
    assert.equal(mouse?.template?.defaults.species, "mouse");
    const plant = selectOpenPipeline("拟南芥转录组");
    assert.equal(plant?.id, "bulk-rnaseq-v1");
    assert.equal(plant?.template?.defaults.species, "arabidopsis");
  });

  it("ranks open pipelines above regex-only fallback via aliases", () => {
    const hits = retrievePipelines("科研画图 柱状图");
    assert.equal(hits[0]?.id, "plot-agent-v1");
  });
});

describe("closed offerings: human WGS and graylist", () => {
  it("refuses human WGS / WES", () => {
    for (const q of ["帮我跑人类全基因组重测序", "human WGS pipeline", "人源 WES"]) {
      const d = decideZhisheng(q);
      assert.equal(d.action, "refuse");
      if (d.action === "refuse") assert.equal(d.offeringId, "wgs-v1");
      assert.match(d.reply, /不(承接|开放)|合规/);
    }
    assert.ok(matchClosedOffering("人类遗传资源 WGS"));
  });

  it("refuses single-cell and 96-core rental", () => {
    const sc = decideZhisheng("做 10x 单细胞 RNA-Seq");
    assert.equal(sc.action, "refuse");
    if (sc.action === "refuse") assert.equal(sc.offeringId, "scrna-seq-v1");
    const cores = decideZhisheng("租用 96 核交互沙箱");
    assert.equal(cores.action, "refuse");
    if (cores.action === "refuse") assert.equal(cores.offeringId, "sandbox-96");
  });

  it("does not draft a billable plan for WGS", () => {
    const d = decideZhisheng("提交人类全基因组测序到超算");
    assert.notEqual(d.action, "draft");
    assert.notEqual(d.action, "revise");
  });
});

describe("know-how retrieval", () => {
  it("returns QC and species docs for RNA-Seq planning queries", () => {
    const qc = searchKnowHow("padj 阈值 counts 质控");
    assert.ok(qc.some((h) => h.id === "qc-standards"));
    const sp = searchKnowHow("小鼠 默认参数 GRCm39");
    assert.ok(sp.some((h) => h.id === "species-defaults"));
    const d = decideZhisheng("帮我做 bulk RNA-seq 差异分析");
    assert.equal(d.action, "draft");
    if (d.action === "draft") {
      assert.ok(d.citations.length >= 1);
      assert.match(d.reply, /未确认/);
      assert.doesNotMatch(d.reply, /已提交超算/);
    }
  });
});

describe("failure diagnose (unit)", () => {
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

  it("switches volcano to bar when the table has no log2FC", () => {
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

describe("engine: draft / refuse / failure→revise (integration)", () => {
  before(() => {
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "inherit",
    });
  });

  after(async () => {
    const { unlink } = await import("fs/promises");
    await unlink("prisma/test.db").catch(() => undefined);
  });

  it("drafts RNA-Seq without charging, refuses WGS, and revises after failure", async () => {
    const { runZhisheng } = await import("../src/lib/agent/engine");
    const prisma = new PrismaClient();
    const uid = "u-eval-agent";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "eval",
        orgName: "x",
        phone: "13900000999",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });

    const rna = await runZhisheng({ query: "帮我做 bulk RNA-seq 差异分析", userId: uid });
    assert.match(rna.reply, /未确认/);
    assert.doesNotMatch(rna.reply, /已提交超算|已经扣费/);
    const planCard = rna.cards.find((c) => c.kind === "plan");
    assert.ok(planCard && planCard.kind === "plan");
    assert.equal(planCard.plan.pipelineId, "bulk-rnaseq-v1");
    assert.equal(planCard.plan.status, "draft");
    const billsAfterDraft = await prisma.taskBill.count({ where: { userId: uid } });
    assert.equal(billsAfterDraft, 0);

    const wgs = await runZhisheng({ query: "帮我跑人类全基因组重测序", userId: uid });
    assert.equal(
      wgs.cards.some((c) => c.kind === "plan"),
      false,
    );
    assert.match(wgs.reply, /合规|不承接|不开放/);

    const project = await prisma.project.findFirstOrThrow({ where: { userId: uid } });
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
        id: "job-eval-fail",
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
        logTail: "[deseq] treat=treat ctrl=ctrl samples=2\n每个分组至少 2 个样本\n",
      },
    });

    const revised = await runZhisheng({ query: "任务失败了，根据日志修订计划再跑一次", userId: uid });
    const revCard = revised.cards.find((c) => c.kind === "plan");
    assert.ok(revCard && revCard.kind === "plan");
    assert.equal(revCard.plan.status, "draft");
    assert.ok(revCard.plan.sampleCount >= 6);
    assert.equal(revCard.plan.params.revisedFromJobId, "job-eval-fail");
    assert.match(revised.reply, /未确认/);
    const billsAfterRevise = await prisma.taskBill.count({ where: { userId: uid } });
    assert.equal(billsAfterRevise, 0, "unconfirmed revision must not freeze credits");

    await prisma.$disconnect();
  });
});
