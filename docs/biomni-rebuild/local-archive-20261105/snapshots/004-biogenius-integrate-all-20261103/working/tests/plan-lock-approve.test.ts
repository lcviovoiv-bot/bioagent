import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WorkflowGateError, assertCanSubmit } from "../src/lib/workflow/stages";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-plan-lock-"));
const dbFile = join(dbDir, "plan-lock.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";

before(async () => {
  const sqlite = new DatabaseSync(dbFile);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  for (const client of prismaClients) await client.$disconnect().catch(() => undefined);
  await (await import("../src/lib/db")).prisma.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

const prismaClients = new Set<PrismaClient>();
function newPrismaClient(): PrismaClient {
  const prisma = new PrismaClient();
  prismaClients.add(prisma);
  return prisma;
}

describe("plan summary and approve routing", () => {
  it("summarizes gateway steps and tools", async () => {
    const { summarizePlan, readPlanSummary } = await import("../src/lib/plan/summary");
    const paramsJson = JSON.stringify({
      plan: { plan: [{ description: "画火山图", tools: "plot" }, { description: "写出报告", tools: "report" }] },
    });
    const summary = summarizePlan({ pipelineId: "plot-agent-v1", estimateFen: 260, paramsJson });
    assert.deepEqual(
      summary.steps.map((s) => s.label),
      ["画火山图", "写出报告"],
    );
    assert.deepEqual(summary.tools, ["plot", "report"]);
    const locked = readPlanSummary({
      pipelineId: "plot-agent-v1",
      estimateFen: 1,
      paramsJson: JSON.stringify({ lockedSummary: { ...summary, lockedAt: "2026-01-01T00:00:00.000Z" } }),
    });
    assert.equal(locked.lockedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(locked.estimateFen, 260);
  });

  it("routes approve onto existing Tianhe adapters and keeps the gateway sidecar", async () => {
    const { resolveApproveAdapter } = await import("../src/lib/hpc/approve-adapter");
    const prev = process.env.HPC_ADAPTER;
    const prevAgent = process.env.BIOGENIUS_AGENT_PIPELINES;
    try {
      // 生产钉死规则（0ba253e）：集群适配器不得接收 requiresTianhe:"local"
      // 的 SKU —— 部署钉在 tianhe-yh 时本地 SKU 不能被拖去 yhbatch。
      process.env.HPC_ADAPTER = "tianhe-yh";
      process.env.BIOGENIUS_AGENT_PIPELINES = "";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "local");
      assert.equal(resolveApproveAdapter({ pipelineId: "biogenius-v1", chainOrchestration: false }), "biogenius");
      assert.equal(resolveApproveAdapter({ pipelineId: "bulk-rnaseq-v1", chainOrchestration: true }), "biogenius");
      // 需要天河的 SKU 仍按钉死配置上集群。
      assert.equal(resolveApproveAdapter({ pipelineId: "chipseq-v1", chainOrchestration: false }), "tianhe-yh");
      assert.equal(resolveApproveAdapter({ pipelineId: "bulk-rnaseq-fastq-v1", chainOrchestration: false }), "tianhe-yh");
      // 显式测试适配器（mock/tianhe-stub）与 local 保持生效，本地 SKU 也可测结算环路。
      process.env.HPC_ADAPTER = "mock";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "mock");
      process.env.HPC_ADAPTER = "tianhe-stub";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "tianhe-stub");
      process.env.HPC_ADAPTER = "local";
      process.env.BIOGENIUS_AGENT_PIPELINES = "bulk-rnaseq-fastq-v1";
      assert.equal(
        resolveApproveAdapter({ pipelineId: "bulk-rnaseq-fastq-v1", chainOrchestration: false }),
        "hpc-agent",
      );
      process.env.HPC_ADAPTER = "hpc-agent";
      process.env.BIOGENIUS_AGENT_PIPELINES = "";
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "local");
      assert.equal(resolveApproveAdapter({ pipelineId: "chipseq-v1", chainOrchestration: false }), "hpc-agent");
      // Non-empty allowlist: only pinned SKUs use the pull agent; other cluster
      // work falls back to tianhe-yh so jobs are not stuck unclaimed.
      process.env.HPC_ADAPTER = "hpc-agent";
      process.env.BIOGENIUS_AGENT_PIPELINES = "bulk-rnaseq-fastq-v1";
      assert.equal(
        resolveApproveAdapter({ pipelineId: "bulk-rnaseq-fastq-v1", chainOrchestration: false }),
        "hpc-agent",
      );
      assert.equal(resolveApproveAdapter({ pipelineId: "chipseq-v1", chainOrchestration: false }), "tianhe-yh");
      assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "local");
      // Unset HPC_ADAPTER: production defaults cluster work to tianhe-yh while
      // requiresTianhe:"local" SKUs stay in-process; dev/test default local.
      const prevNodeEnv = process.env.NODE_ENV;
      delete process.env.HPC_ADAPTER;
      process.env.BIOGENIUS_AGENT_PIPELINES = "";
      try {
        process.env.NODE_ENV = "production";
        assert.equal(resolveApproveAdapter({ pipelineId: "chipseq-v1", chainOrchestration: false }), "tianhe-yh");
        // plot-agent-v1 moved to pipelines/tianhe/host_offload.py (a97fdf04), so
        // production routes it to yhbatch; the requiresTianhe:"local" exemption
        // no longer applies to it.
        assert.equal(resolveApproveAdapter({ pipelineId: "plot-agent-v1", chainOrchestration: false }), "tianhe-yh");
        process.env.NODE_ENV = "development";
        assert.equal(resolveApproveAdapter({ pipelineId: "chipseq-v1", chainOrchestration: false }), "local");
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
      }
    } finally {
      if (prev === undefined) delete process.env.HPC_ADAPTER;
      else process.env.HPC_ADAPTER = prev;
      if (prevAgent === undefined) delete process.env.BIOGENIUS_AGENT_PIPELINES;
      else process.env.BIOGENIUS_AGENT_PIPELINES = prevAgent;
      process.env.HPC_ADAPTER = "mock";
      process.env.BIOGENIUS_AGENT_PIPELINES = "";
    }
  });

  it("refuses adapter.submit while a plan is only locked", () => {
    assert.throws(() => assertCanSubmit("locked", "plan"), (e: unknown) => e instanceof WorkflowGateError);
    const src = readFileSync(new URL("../src/lib/plan/lock.ts", import.meta.url), "utf8");
    assert.doesNotMatch(src, /confirmAndSubmit|getAdapter|freezeForJob|tianheAdapter|yhbatch/);
    const route = readFileSync(new URL("../src/app/api/plans/[id]/confirm/route.ts", import.meta.url), "utf8");
    assert.match(route, /status === "draft"/);
    assert.match(route, /billingRequest/);
  });
});

async function seed(uid: string, phone: string) {
  const prisma = newPrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

describe("chat lock then approve", () => {
  it("concurrent plan locks converge without reopening a confirmed plan", async () => {
    const prisma = newPrismaClient();
    const userId = "u-plan-lock-cas";
    const projectId = "p-plan-lock-cas";
    await prisma.user.create({ data: { id: userId, nickname: "cas", orgName: "test", phone: "13900002001", passwordHash: "" } });
    await prisma.project.create({ data: { id: projectId, userId, name: "CAS" } });
    const plan = await prisma.analysisPlan.create({
      data: {
        id: "plan-lock-cas",
        userId,
        projectId,
        conversationId: "conversation-lock-cas",
        pipelineId: "biomni-a1",
        paramsJson: JSON.stringify({ execution: "a1", goal: "preserve input" }),
        estimateFen: 300,
      },
    });
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const [first, second] = await Promise.all([
      lockChatPlan(plan.id, userId),
      lockChatPlan(plan.id, userId),
    ]);
    assert.equal(first.status, "locked");
    assert.equal(second.status, "locked");
    const confirmed = await prisma.analysisPlan.update({ where: { id: plan.id }, data: { status: "confirmed", workflowStage: "execute" } });
    await assert.rejects(() => lockChatPlan(plan.id, userId), /只有草稿计划可以锁定/);
    const after = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(after.status, confirmed.status);
    assert.equal(after.paramsJson, confirmed.paramsJson);
    await prisma.$disconnect();
  });

  it("lock does not freeze or submit; approve does", async () => {
    const { createDraftPlan, confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-lock";
    const { prisma, project } = await seed(uid, "13900001001");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
      params: { plan: { plan: [{ description: "读取表格", tools: "table" }] } },
    });
    const locked = await lockChatPlan(plan.id, uid);
    assert.equal(locked.status, "locked");
    const again = await lockChatPlan(plan.id, uid);
    assert.equal(again.id, locked.id);
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 20000);
    assert.equal(wallet.frozenFen, 0);
    const params = JSON.parse(locked.paramsJson) as { lockedSummary?: { steps?: { label: string }[]; tools?: string[] } };
    assert.equal(params.lockedSummary?.steps?.[0]?.label, "读取表格");
    assert.deepEqual(params.lockedSummary?.tools, ["table"]);

    process.env.HPC_ADAPTER = "mock";
    const job = await confirmAndSubmit(locked.id, uid, { useDemoData: true });
    assert.equal(job.adapter, "mock");
    const bills = await prisma.taskBill.findMany({ where: { userId: uid } });
    assert.equal(bills.length, 1);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "freeze" } });
    assert.equal(ledgers.length, 1);
    const after = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.ok(after.frozenFen > 0);
    assert.ok(after.availableFen < 20000);
    await prisma.$disconnect();
  });

  it("approve freezes through the Go proxy when the flag is on, then submits the existing adapter", async () => {
    const hits: { url: string; body: string }[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString("utf8");
      hits.push({ url: req.url || "", body });
      handleControl(req, res, body);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no port");

    const prevUrl = process.env.BIOGENIUS_CONTROL_URL;
    const prevFlag = process.env.BIOGENIUS_CONTROL_PROXY;
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${addr.port}`;
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.HPC_ADAPTER = "mock";

    const { createDraftPlan, confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-proxy";
    const { prisma, project } = await seed(uid, "13900001002");
    try {
      const plan = await createDraftPlan({
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        sampleCount: 1,
      });
      await lockChatPlan(plan.id, uid);
      const req = new Request("http://localhost/api/plans/x/confirm", {
        method: "POST",
        headers: { cookie: "zs_session=sess", "content-type": "application/json" },
        body: JSON.stringify({ useDemoData: true }),
      });
      const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true, billingRequest: req });
      assert.equal(job.adapter, "mock");
      assert.equal(hits.some((h) => h.url === "/v1/wallet/freeze"), true);
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 20000);
      assert.equal(wallet.frozenFen, 0);
      const bills = await prisma.taskBill.findMany({ where: { userId: uid } });
      assert.equal(bills.length, 1);
      assert.equal(bills[0]?.status, "running");
      const meta = JSON.parse(job.workflowMetaJson || "{}") as { billingAuthority?: string };
      assert.equal(meta.billingAuthority, "control");
      const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "freeze" } });
      assert.equal(ledgers.length, 0);
    } finally {
      if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
      else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
      if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
      process.env.BIOGENIUS_CONTROL_PROXY = "0";
      process.env.HPC_ADAPTER = "mock";
      await prisma.$disconnect();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});

function handleControl(req: IncomingMessage, res: ServerResponse, body: string) {
  if (req.url === "/v1/wallet/freeze" && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId?: string };
    const payload = JSON.stringify({
      id: "bill-control",
      jobId: parsed.jobId,
      status: "running",
      frozenFen: 130,
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(payload);
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
}
