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

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-control-ledger-loop-"));
const dbFile = join(dbDir, "ledger-loop.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_CONTROL_PROXY = "0";

type GoBill = { id: string; jobId: string; frozen: number; status: string; actual: number };
const goBills = new Map<string, GoBill>();
let goAvailable = 20000;
let goFrozen = 0;
const hits: { url: string; body: string; service: string }[] = [];

function resetGo(available = 20000) {
  goBills.clear();
  goAvailable = available;
  goFrozen = 0;
  hits.length = 0;
}

function closeGo(jobId: string, actualFen: number, status: "settled" | "forfeit") {
  const bill = goBills.get(jobId);
  if (!bill) return { code: 404, body: { error: "bill not found" } };
  if (bill.status !== "running") {
    return { code: 200, body: { id: bill.id, jobId, status: bill.status, actualFen: bill.actual, frozenFen: bill.frozen } };
  }
  const charge = Math.min(Math.max(0, actualFen), bill.frozen);
  const refund = bill.frozen - charge;
  goAvailable += refund;
  goFrozen = Math.max(0, goFrozen - bill.frozen);
  bill.status = status;
  bill.actual = charge;
  return { code: 200, body: { id: bill.id, jobId, status, actualFen: charge, frozenFen: bill.frozen } };
}

function handleControl(req: IncomingMessage, res: ServerResponse, body: string) {
  const url = req.url || "";
  hits.push({ url, body, service: String(req.headers["x-biogenius-service-token"] || "") });
  const json = (status: number, payload: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };
  if (url === "/v1/wallet" && req.method === "GET") {
    json(401, { error: "unauthorized" });
    return;
  }
  const phoneLookup = url.match(/^\/v1\/internal\/wallets\/(\d+)$/);
  if (phoneLookup && req.method === "GET") {
    json(404, { error: "user not found" });
    return;
  }
  if (url === "/v1/wallet/freeze" && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId: string };
    const frozenFen = 500;
    if (goAvailable < frozenFen) {
      json(402, { error: "余额不足", needFen: frozenFen, availableFen: goAvailable });
      return;
    }
    goAvailable -= frozenFen;
    goFrozen += frozenFen;
    const bill: GoBill = { id: `go-${parsed.jobId}`, jobId: parsed.jobId, frozen: frozenFen, status: "running", actual: 0 };
    goBills.set(parsed.jobId, bill);
    json(200, { id: bill.id, jobId: parsed.jobId, status: "running", frozenFen });
    return;
  }
  if ((url === "/v1/wallet/settle" || url === "/v1/internal/wallet/settle") && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId: string; actualFen: number };
    const out = closeGo(parsed.jobId, parsed.actualFen, "settled");
    json(out.code, out.body);
    return;
  }
  if ((url === "/v1/wallet/forfeit" || url === "/v1/internal/wallet/forfeit") && req.method === "POST") {
    const parsed = JSON.parse(body) as { jobId: string; actualFen: number };
    const out = closeGo(parsed.jobId, parsed.actualFen, "forfeit");
    json(out.code, out.body);
    return;
  }
  json(404, { error: "not found" });
}

let server: ReturnType<typeof createServer>;
let DEMO_LOGIN_PASSWORD: string;
let DEMO_LOGIN_PHONE: string;
let DEMO_SEED_AVAILABLE_FEN: number;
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
  ({ DEMO_LOGIN_PASSWORD, DEMO_LOGIN_PHONE, DEMO_SEED_AVAILABLE_FEN } = await import("../src/lib/auth"));
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    handleControl(req, res, Buffer.concat(chunks).toString("utf8"));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${addr.port}`;
  process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-ledger";
});

after(async () => {
  process.env.BIOGENIUS_CONTROL_PROXY = "0";
  delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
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

async function seed(uid: string, phone: string, availableFen = 20000) {
  const prisma = newPrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

describe("demo seed alignment", () => {
  it("lists the same phone, password, and balance in Go and Prisma", () => {
    const go = readFileSync(new URL("../control/internal/db/db.go", import.meta.url), "utf8");
    const readme = readFileSync(new URL("../control/README.md", import.meta.url), "utf8");
    const seedSrc = readFileSync(new URL("../prisma/seed.ts", import.meta.url), "utf8");
    assert.match(go, new RegExp(`DemoPhone\\s+=\\s+"${DEMO_LOGIN_PHONE}"`));
    assert.match(go, new RegExp(`DemoPassword\\s+=\\s+"${DEMO_LOGIN_PASSWORD}"`));
    assert.match(go, new RegExp(`DemoAvailableFen\\s+=\\s+${DEMO_SEED_AVAILABLE_FEN}`));
    assert.match(readme, new RegExp(DEMO_LOGIN_PHONE));
    assert.match(readme, new RegExp(DEMO_LOGIN_PASSWORD));
    assert.match(readme, new RegExp(String(DEMO_SEED_AVAILABLE_FEN)));
    assert.match(seedSrc, /DEMO_LOGIN_PHONE/);
    assert.match(seedSrc, /DEMO_LOGIN_PASSWORD/);
    assert.match(seedSrc, /DEMO_SEED_AVAILABLE_FEN/);
    assert.equal(DEMO_LOGIN_PHONE, "13800138000");
    assert.equal(DEMO_LOGIN_PASSWORD, "demo1234");
    assert.equal(DEMO_SEED_AVAILABLE_FEN, 20000);
  });
});

describe("proxy ledger closed loop", () => {
  it("flag off still freezes and settles Prisma", async () => {
    resetGo();
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    process.env.HPC_ADAPTER = "mock";
    const { createDraftPlan, confirmAndSubmit, syncJob } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-ledger-local";
    const { prisma, project } = await seed(uid, "13900001901");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const before = hits.length;
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(hits.length, before);
    const frozen = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.ok(frozen.frozenFen > 0);
    assert.ok(frozen.availableFen < 20000);
    assert.ok(frozen.availableFen > 0);
    await prisma.job.update({ where: { id: job.id }, data: { status: "completed" } });
    await syncJob(job.id);
    const settled = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.billingAuthority, "local");
    assert.equal(settled.frozenFen, 0);
    assert.ok(settled.availableFen > 0);
    assert.equal(hits.length, before);
    await prisma.$disconnect();
  });

  it("proxy on freezes Go, settles Go on terminal, and leaves Prisma untouched", async () => {
    resetGo();
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.HPC_ADAPTER = "mock";
    const { createDraftPlan, confirmAndSubmit, syncJob } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const uid = "u-ledger-go";
    const { prisma, project } = await seed(uid, "13900001902");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const req = new Request("http://localhost/api/plans/x/confirm", {
      method: "POST",
      headers: { cookie: "zs_session=sess-go", "content-type": "application/json" },
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true, billingRequest: req });
    assert.equal(job.adapter, "mock");
    assert.equal(hits.some((hit) => hit.url === "/v1/wallet/freeze"), true);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 20000);
    assert.equal(wallet.frozenFen, 0);
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    assert.equal(bill.status, "running");
    assert.equal(bill.billingAuthority, "control");
    assert.equal(bill.controlBillId, `go-${job.id}`);
    const meta = JSON.parse(job.workflowMetaJson || "{}") as { billingAuthority?: string; controlBilled?: boolean; controlBillId?: string };
    assert.equal(meta.billingAuthority, "control");
    assert.equal(meta.controlBilled, true);
    assert.equal(meta.controlBillId, `go-${job.id}`);
    assert.equal(goFrozen, 500);
    assert.equal(goAvailable, 19500);

    await prisma.job.update({ where: { id: job.id }, data: { status: "failed" } });
    const settleHits = hits.length;
    await syncJob(job.id);
    assert.equal(hits.slice(settleHits).some((hit) => hit.url === "/v1/internal/wallet/settle"), true);
    assert.equal(hits.slice(settleHits).some((hit) => hit.service === "svc-ledger"), true);
    const after = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(after.availableFen, 20000);
    assert.equal(after.frozenFen, 0);
    const closed = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    assert.equal(closed.status, "settled");
    assert.equal(goFrozen, 0);
    assert.ok(goAvailable > 0);
    assert.equal(goAvailable, 20000 - (goBills.get(job.id)?.actual ?? 0));
    const again = hits.length;
    await syncJob(job.id);
    assert.equal(hits.length, again);
    await prisma.$disconnect();
  });

  it("cancel forfeits Go and does not refund the Prisma wallet", async () => {
    resetGo();
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.HPC_ADAPTER = "mock";
    const { createDraftPlan, confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const { createUserSession } = await import("../src/lib/auth");
    const uid = "u-ledger-cancel";
    const { prisma, project } = await seed(uid, "13900001903");
    const token = await createUserSession(uid);
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const { POST } = await import("../src/app/api/plans/[id]/confirm/route");
    const approved = await POST(
      new Request("http://localhost/api/plans/x/confirm", {
        method: "POST",
        headers: { cookie: `zs_session=${token}`, "content-type": "application/json" },
        body: JSON.stringify({ useDemoData: true }),
      }),
      { params: Promise.resolve({ id: plan.id }) },
    );
    assert.equal(approved.status, 200);
    const approvedBody = (await approved.json()) as { job: { id: string; adapter: string }; computeTarget: string };
    assert.equal(approvedBody.job.adapter, "mock");
    assert.equal(approvedBody.computeTarget, "mock");
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 20000);
    assert.equal(wallet.frozenFen, 0);

    const { DELETE } = await import("../src/app/api/jobs/[id]/route");
    const before = hits.length;
    const cancelled = await DELETE(
      new Request(`http://localhost/api/jobs/${approvedBody.job.id}`, {
        method: "DELETE",
        headers: { cookie: `zs_session=${token}` },
      }),
      { params: Promise.resolve({ id: approvedBody.job.id }) },
    );
    assert.equal(cancelled.status, 200);
    const body = (await cancelled.json()) as { job: { status: string } };
    assert.equal(body.job.status, "cancelled");
    assert.equal(hits.slice(before).some((hit) => hit.url === "/v1/wallet/forfeit"), true);
    const after = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(after.availableFen, 20000);
    assert.equal(after.frozenFen, 0);
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: approvedBody.job.id } });
    assert.equal(bill.status, "forfeit");
    assert.equal(goFrozen, 0);
    assert.ok(goAvailable > 0);
    await prisma.$disconnect();
  });

  it("watchdog forfeits Go instead of crediting Prisma", async () => {
    resetGo();
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.HPC_ADAPTER = "mock";
    const { createDraftPlan, confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { lockChatPlan } = await import("../src/lib/plan/lock");
    const { tickWatchdog } = await import("../src/lib/billing/watchdog");
    const uid = "u-ledger-watch";
    const { prisma, project } = await seed(uid, "13900001904");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    await lockChatPlan(plan.id, uid);
    const req = new Request("http://localhost/api/plans/x/confirm", {
      headers: { cookie: "zs_session=sess-watch" },
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true, billingRequest: req });
    await prisma.job.update({ where: { id: job.id }, data: { forceAccruedFen: 10000, status: "running" } });
    const results = await tickWatchdog(job.id);
    assert.equal(results.some((row) => row.action === "paused_forfeit"), true);
    assert.equal(hits.some((hit) => hit.url === "/v1/internal/wallet/forfeit"), true);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 20000);
    assert.equal(wallet.frozenFen, 0);
    const row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(row.status, "paused_forfeit");
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: job.id } });
    assert.equal(bill.status, "forfeit");
    assert.ok(goAvailable > 0);
    assert.equal(goFrozen, 0);
    await prisma.$disconnect();
  });

  it("wallet GET says the Go user is missing for the session phone", async () => {
    resetGo();
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    const { createUserSession } = await import("../src/lib/auth");
    const uid = "u-ledger-missing";
    const { prisma } = await seed(uid, "13900001905");
    const token = await createUserSession(uid);
    const { GET } = await import("../src/app/api/wallet/route");
    const res = await GET(new Request("http://localhost/api/wallet", { headers: { cookie: `zs_session=${token}` } }));
    assert.equal(res.status, 409);
    const body = (await res.json()) as { error: string; phone: string };
    assert.equal(body.error, "control_user_missing");
    assert.equal(body.phone, "13900001905");
    await prisma.$disconnect();
  });
});
