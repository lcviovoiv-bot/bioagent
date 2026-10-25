/**
 * HTTP closed loop for BIOGENIUS_CONTROL_PROXY=1: lock, approve, adapter
 * terminal, Go settle. Depends on confirm freezing on Go once and submitting
 * through confirmAndSubmit (the control-proxy settle branch). This file does
 * not implement that route. A confirm that only proxies to
 * POST /v1/plans/:id/confirm fails here.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const dbUrl = "file:./settle-loop.db";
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

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/settle-loop.db", { force: true }).catch(() => undefined);
  await rm("prisma/settle-loop.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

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
  const { unlink } = await import("fs/promises");
  await unlink("prisma/settle-loop.db").catch(() => undefined);
  if (server) {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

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
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  // The settle loop is a catalog (non-chat) HPC path. Give the user a project
  // so createDraftPlan can run without a conversationId — a chat thread would
  // otherwise trip the A1 forced-upgrade on lock and reject demo inputs.
  await prisma.project.create({ data: { userId: uid, name: "默认项目" } });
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
  it("mock adapter: lock does not bill, approve freezes, terminal calls Go settle", async () => {
    process.env.HPC_ADAPTER = "mock";
    await runSettleLoop({
      uid: "u-settle-mock",
      phone: "13900002001",
      adapter: "mock",
      waitMs: 1500,
    });
  });

  it("tianhe stub: approve submits without a login node, then Go settle", async () => {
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
});

async function runSettleLoop(input: { uid: string; phone: string; adapter: string; waitMs: number }) {
  const before = hits.length;
  const { prisma, token } = await seedSession(input.uid, input.phone);
  const headers = cookie(token);
  const { ensureProject, createDraftPlan } = await import("../src/lib/hpc/jobs");
  const { POST: lockPlan } = await import("../src/app/api/plans/[id]/lock/route");
  const { POST: confirmPlan } = await import("../src/app/api/plans/[id]/confirm/route");
  const { GET: listJobs } = await import("../src/app/api/jobs/route");
  const { GET: getJob } = await import("../src/app/api/jobs/[id]/route");

  try {
    // Build the plan directly (no chat thread) so it stays a catalog HPC plan.
    // Going through POST /api/plans would auto-create a conversation and mark it
    // a chat plan, which the A1 gate upgrades to execution=a1 on lock and then
    // rejects useDemoData. The settle loop exercises the control-proxy HPC path.
    const project = await ensureProject(input.uid);
    const plan = await createDraftPlan({
      userId: input.uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    assert.equal(plan.status, "draft");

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

    const approved = await confirmPlan(
      new Request(`http://localhost/api/plans/${plan.id}/confirm`, {
        method: "POST",
        headers,
        body: JSON.stringify({ useDemoData: true }),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    const approvedText = await approved.text();
    assert.equal(approved.status, 200, approvedText);
    const approvedBody = JSON.parse(approvedText) as {
      computeTarget: string;
      job: { id: string; adapter: string; externalId: string; workflowMetaJson: string };
    };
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
