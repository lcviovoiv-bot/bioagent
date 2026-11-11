/**
 * Legacy non-conversation HTTP closed loop for BIOGENIUS_CONTROL_PROXY=1:
 * lock, approve, adapter terminal, Go settle. The current catalog POST creates
 * a conversation and locks to A1, so that path is covered separately below.
 * This compatibility case seeds a draft directly to retain legacy adapter and
 * Go-settlement coverage; it does not stand in for the current catalog flow.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-settle-loop-"));
const dbFile = join(dbDir, "settle-loop.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "1";
delete process.env.HPC_GATEWAY_HOST;
delete process.env.HPC_HIS_ACCOUNT;
delete process.env.HPC_SSH_KEY;
delete process.env.HPC_GATEWAY_KEY;
delete process.env.HPC_GATEWAY_PASSWORD;

type Hit = { method: string; url: string; body: string };

const hits: Hit[] = [];
let server: ReturnType<typeof createServer>;
let appPrisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const sqlite = new DatabaseSync(dbFile);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));

  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString("utf8");
    hits.push({ method: req.method || "", url: req.url || "", body });
    handleControl(req, res, body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
  await appPrisma?.$disconnect().catch(() => undefined);
  for (const client of prismaClients) await client.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

const prismaClients = new Set<PrismaClient>();
function newPrismaClient(): PrismaClient {
  const prisma = new PrismaClient();
  prismaClients.add(prisma);
  return prisma;
}

function handleControl(req: IncomingMessage, res: ServerResponse, body: string) {
  const url = req.url || "";
  if (url === "/v1/wallet/freeze" && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId?: string };
    json(res, 200, {
      id: `go-${parsed.jobId}`,
      jobId: parsed.jobId,
      status: "running",
      frozenFen: 130,
    });
    return;
  }
  if (
    (url === "/v1/wallet/settle" ||
      url === "/v1/wallet/forfeit" ||
      url === "/v1/internal/wallet/settle" ||
      url === "/v1/internal/wallet/forfeit") &&
    req.method === "POST"
  ) {
    const parsed = JSON.parse(body) as { jobId?: string; actualFen?: number };
    json(res, 200, {
      id: `go-${parsed.jobId}`,
      jobId: parsed.jobId,
      status: url.endsWith("/forfeit") ? "forfeit" : "settled",
      actualFen: parsed.actualFen,
    });
    return;
  }
  json(res, 404, { error: "not found" });
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function seedSession(uid: string, phone: string) {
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
  const { createUserSession } = await import("../src/lib/auth");
  const token = await createUserSession(uid);
  return { prisma, token };
}

function cookie(token: string) {
  return {
    cookie: `zs_session=${encodeURIComponent(token)}`,
    "content-type": "application/json",
  };
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("proxy lock approve terminal settle", () => {
  it("settles an already-frozen terminal job once through Go", async (t) => {
    const previousServiceToken = process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "fixture-settle-service";
    t.after(() => {
      if (previousServiceToken === undefined) delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
      else process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = previousServiceToken;
    });
    const userId = "u-settle-pre-upgrade";
    const { prisma, token } = await seedSession(userId, "13900002004");
    const project = await prisma.project.create({ data: { userId, name: "Legacy settlement" } });
    const jobId = "pre-upgrade-frozen-terminal";
    const controlBillId = `go-${jobId}`;
    const startedAt = new Date(Date.now() - 60_000);
    const endedAt = new Date();
    await prisma.job.create({ data: {
      id: jobId, userId, projectId: project.id, pipelineId: "plot-agent-v1",
      adapter: "mock", status: "failed", cpus: 2, memMb: 1024, timeSec: 60,
      startedAt, endedAt, workflowStage: "check",
      workflowMetaJson: JSON.stringify({ billingAuthority: "control", controlBilled: true, controlBillId }),
      bill: { create: { userId, estimateFen: 130, frozenFen: 130, tokenFen: 15, billingAuthority: "control", controlBillId } },
    } });

    const { GET: getJob } = await import("../src/app/api/jobs/[id]/route");
    const poll = () => getJob(new Request(`http://localhost/api/jobs/${jobId}`, { headers: cookie(token) }), {
      params: Promise.resolve({ id: jobId }),
    });
    const before = hits.length;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await poll();
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal((await response.json()).job.status, "failed");
    }
    const requests = hits.slice(before);
    assert.equal(requests.filter(({ url }) => url.endsWith("/freeze")).length, 0);
    const settlements = requests.filter(({ url }) => url.endsWith("/settle"));
    assert.equal(settlements.length, 1);
    const { jobId: settledJobId, actualFen } = JSON.parse(settlements[0].body);
    assert.equal(settledJobId, jobId);
    assert.ok(actualFen > 0);

    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.billingAuthority, "control");
    assert.equal(bill.controlBillId, controlBillId);
    assert.equal(bill.actualFen, actualFen);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.equal(wallet.availableFen, 20000);
    assert.equal(wallet.frozenFen, 0);
  });

  it("legacy non-conversation draft with mock adapter: lock does not bill, approve freezes, terminal calls Go settle", async () => {
    process.env.HPC_ADAPTER = "mock";
    await runSettleLoop({
      uid: "u-settle-mock",
      phone: "13900002001",
      adapter: "mock",
      waitMs: 1500,
    });
  });

  it("legacy non-conversation draft with Tianhe stub: approve submits without a login node, then Go settle", async () => {
    process.env.HPC_ADAPTER = "tianhe-stub";
    try {
      await runSettleLoop({
        uid: "u-settle-yh",
        phone: "13900002002",
        adapter: "tianhe-stub",
        waitMs: 0,
      });
    } finally {
      process.env.HPC_ADAPTER = "mock";
    }
  });

  it("an HTTP-created A1 draft locks and refuses demo confirmation before billing or job creation", async () => {
    process.env.HPC_ADAPTER = "mock";
    const before = hits.length;
    const uid = "u-settle-catalog-a1";
    const { prisma, token } = await seedSession(uid, "13900002003");
    const headers = cookie(token);
    const { POST: createPlan } = await import("../src/app/api/plans/route");
    const { POST: lockPlan } = await import("../src/app/api/plans/[id]/lock/route");
    const { POST: confirmPlan } = await import("../src/app/api/plans/[id]/confirm/route");
    try {
      const created = await createPlan(new Request("http://localhost/api/plans", {
        method: "POST",
        headers,
        body: JSON.stringify({ pipelineId: "biogenius-v1", sampleCount: 1, params: { execution: "a1", inputFileIds: [] } }),
      }));
      assert.equal(created.status, 200);
      const { plan } = (await created.json()) as { plan: { id: string; status: string; conversationId: string | null } };
      assert.equal(plan.status, "draft");
      assert.ok(plan.conversationId, "catalog route should create a conversation for a lockable plan");

      const locked = await lockPlan(
        new Request(`http://localhost/api/plans/${plan.id}/lock`, { method: "POST", headers }),
        { params: Promise.resolve({ id: plan.id }) },
      );
      assert.equal(locked.status, 200);
      const lockedBody = (await locked.json()) as { plan: { status: string; paramsJson: string }; submitted: boolean };
      assert.equal(lockedBody.plan.status, "locked");
      assert.equal(lockedBody.submitted, false);
      assert.equal(JSON.parse(lockedBody.plan.paramsJson).execution, "a1");

      const refused = await confirmPlan(
        new Request(`http://localhost/api/plans/${plan.id}/confirm`, {
          method: "POST",
          headers,
          body: JSON.stringify({ useDemoData: true }),
        }),
        { params: Promise.resolve({ id: plan.id }) },
      );
      assert.equal(refused.status, 409);
      assert.equal((await refused.json() as { code: string }).code, "a1_locked_inputs_required");
      assert.equal(hits.slice(before).some((hit) => hit.url === "/v1/wallet/freeze"), false);
      assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
      assert.equal(await prisma.taskBill.count({ where: { userId: uid } }), 0);
      assert.equal(await prisma.agentRun.count({ where: { userId: uid } }), 0);
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 20000);
      assert.equal(wallet.frozenFen, 0);
    } finally {
      await prisma.$disconnect();
    }
  });
});

async function runSettleLoop(input: { uid: string; phone: string; adapter: string; waitMs: number }) {
  const before = hits.length;
  const { prisma, token } = await seedSession(input.uid, input.phone);
  const headers = cookie(token);
  const { confirmAndSubmit, createDraftPlan, ensureProject } = await import("../src/lib/hpc/jobs");
  const { POST: lockPlan } = await import("../src/app/api/plans/[id]/lock/route");
  const { POST: confirmPlan } = await import("../src/app/api/plans/[id]/confirm/route");
  const { GET: listJobs } = await import("../src/app/api/jobs/route");
  const { GET: getJob } = await import("../src/app/api/jobs/[id]/route");

  try {
    // This deliberately bypasses the HTTP catalog route so the fixture has no
    // conversation. It preserves the legacy Go-settle + adapter contract while
    // the HTTP-created conversation/A1 flow is covered by its own regression.
    const project = await ensureProject(input.uid);
    const plan = await createDraftPlan({
      userId: input.uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    assert.equal(plan.status, "draft");
    assert.equal(plan.conversationId, null);

    const tooSoon = await confirmPlan(
      new Request(`http://localhost/api/plans/${plan.id}/confirm`, {
        method: "POST",
        headers,
        body: JSON.stringify({ useDemoData: true }),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    assert.equal(tooSoon.status, 409);
    assert.equal(hits.slice(before).some((hit) => hit.url === "/v1/wallet/freeze"), false);
    assert.equal(await prisma.job.count({ where: { userId: input.uid } }), 0);

    const locked = await lockPlan(
      new Request(`http://localhost/api/plans/${plan.id}/lock`, { method: "POST", headers }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    assert.equal(locked.status, 200);
    const lockedBody = (await locked.json()) as { plan: { status: string }; submitted: boolean };
    assert.equal(lockedBody.plan.status, "locked");
    assert.equal(lockedBody.submitted, false);
    const walletAfterLock = await prisma.userWallet.findUniqueOrThrow({ where: { userId: input.uid } });
    assert.equal(walletAfterLock.availableFen, 20000);
    assert.equal(walletAfterLock.frozenFen, 0);
    assert.equal(hits.slice(before).some((hit) => hit.url.startsWith("/v1/")), false);

    const retired = await confirmPlan(
      new Request(`http://localhost/api/plans/${plan.id}/confirm`, {
        method: "POST",
        headers,
        body: JSON.stringify({ useDemoData: true }),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    assert.equal(retired.status, 410);
    assert.equal((await retired.json()).error, "sku_track_removed");
    assert.equal(hits.slice(before).some((hit) => hit.url === "/v1/wallet/freeze"), false);
    assert.equal(await prisma.job.count({ where: { userId: input.uid } }), 0);
    // Recreate an old admission locally so the real historical read/settle
    // paths can be exercised without exposing that admission over HTTP.
    const job = await confirmAndSubmit(plan.id, input.uid, {
      useDemoData: true,
      billingRequest: new Request("http://localhost/isolated-legacy-admission", { headers }),
    });
    const approvedBody = { computeTarget: job.adapter, job };
    assert.equal(approvedBody.computeTarget, input.adapter);
    assert.equal(approvedBody.job.adapter, input.adapter);
    if (input.adapter === "tianhe-stub") {
      assert.match(approvedBody.job.externalId, /^yh-stub-/);
      assert.equal(approvedBody.job.externalId.startsWith("yh-"), true);
      assert.equal(/^yh-\d+/.test(approvedBody.job.externalId), false);
    }
    const meta = JSON.parse(approvedBody.job.workflowMetaJson || "{}") as {
      billingAuthority?: string;
      controlBillId?: string;
    };
    assert.equal(meta.billingAuthority, "control");
    assert.equal(meta.controlBillId, `go-${approvedBody.job.id}`);
    const freezes = hits.slice(before).filter((hit) => hit.url === "/v1/wallet/freeze");
    assert.equal(freezes.length, 1);
    assert.equal(JSON.parse(freezes[0].body).jobId, approvedBody.job.id);
    const walletAfterFreeze = await prisma.userWallet.findUniqueOrThrow({ where: { userId: input.uid } });
    assert.equal(walletAfterFreeze.availableFen, 20000);
    assert.equal(walletAfterFreeze.frozenFen, 0);

    if (input.waitMs) await sleep(input.waitMs);

    const listed = await listJobs(new Request("http://localhost/api/jobs", { headers }));
    assert.equal(listed.status, 200);
    const listedBody = (await listed.json()) as { jobs: { id: string; status: string }[] };
    assert.equal(listedBody.jobs.some((job) => job.id === approvedBody.job.id), true);

    const polled = await getJob(new Request(`http://localhost/api/jobs/${approvedBody.job.id}`, { headers }), {
      params: Promise.resolve({ id: approvedBody.job.id }),
    });
    const polledText = await polled.text();
    assert.equal(polled.status, 200, polledText);
    const polledBody = JSON.parse(polledText) as { job: { status: string; adapter: string } };
    assert.equal(polledBody.job.status, "completed");
    assert.equal(polledBody.job.adapter, input.adapter);

    const settles = hits.slice(before).filter((hit) => hit.url === "/v1/wallet/settle" || hit.url === "/v1/internal/wallet/settle");
    assert.ok(settles.length >= 1, "terminal job must call Go settle");
    const settleBody = JSON.parse(settles[0].body) as { jobId?: string; actualFen?: number };
    assert.equal(settleBody.jobId, approvedBody.job.id);
    assert.equal(typeof settleBody.actualFen, "number");
    assert.ok((settleBody.actualFen ?? 0) > 0);

    const bill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: approvedBody.job.id } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.billingAuthority, "control");
    assert.equal(bill.controlBillId, `go-${approvedBody.job.id}`);
    const walletAfterSettle = await prisma.userWallet.findUniqueOrThrow({ where: { userId: input.uid } });
    assert.equal(walletAfterSettle.availableFen, 20000);
    assert.equal(walletAfterSettle.frozenFen, 0);
    assert.equal(hits.slice(before).some((hit) => hit.url === "/v1/plans/" + plan.id + "/confirm"), false);
  } finally {
    await prisma.$disconnect();
  }
}
