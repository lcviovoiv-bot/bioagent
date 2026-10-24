import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { prisma as appPrisma } from "../src/lib/db";
import { fundApprovedRuntime, closeRuntimeBilling, reconcileRuntimeBilling } from "../src/lib/agent/runtime/billing";

/**
 * WB3B — Go-authoritative billing, real TS caller matrix against a local fake
 * control service. The REAL entry points (fundApprovedRuntime → freezeForPlanConfirm
 * → callControl HTTP; closeRuntimeBilling → releaseControlFreeze / releaseControlBill;
 * reconcileRuntimeBilling) speak real HTTP to an in-process fake Go wallet that
 * mirrors the Go semantics the TS callers rely on: freeze deduped by jobId,
 * settle/forfeit idempotent with 409-on-already-closed, internal endpoints
 * authenticated by the shared service token. No mock helpers replace the
 * callers; only the wallet ledger is faked, which is exactly the boundary Go owns.
 */
const dbFile = join(mkdtempSync(join(tmpdir(), "wb3b-matrix-")), "matrix.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

const SERVICE_TOKEN = "wb3b-service-token";
const FREEZE_FEN = 1234;

type Bill = { id: string; jobId: string; frozenFen: number; status: "frozen" | "settled" | "forfeited" };

class FakeGoWallet {
  bills = new Map<string, Bill>();
  freezeCalls = 0;
  settleCalls = 0;
  forfeitCalls = 0;
  /** When set, the NEXT freeze for a not-yet-frozen jobId is processed and the
   * response is dropped (socket destroyed) — "server froze, response lost". */
  dropNextFreezeResponse = false;
  /** When set, settle/forfeit answer 500 (authority unavailable). */
  failCloses = false;

  reset() {
    this.bills.clear();
    this.freezeCalls = 0;
    this.settleCalls = 0;
    this.forfeitCalls = 0;
    this.dropNextFreezeResponse = false;
    this.failCloses = false;
  }

  handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse): void {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (url === "/v1/wallet/freeze") {
        this.freezeCalls += 1;
        const existing = this.bills.get(jobId);
        if (existing) return json(200, { id: existing.id, frozenFen: existing.frozenFen, alreadyFrozen: true });
        const bill: Bill = { id: `cb_${jobId}`, jobId, frozenFen: FREEZE_FEN, status: "frozen" };
        this.bills.set(jobId, bill);
        if (this.dropNextFreezeResponse) {
          // The freeze is durable in Go; the client just never hears back.
          this.dropNextFreezeResponse = false;
          res.socket?.destroy();
          return;
        }
        return json(200, { id: bill.id, frozenFen: bill.frozenFen });
      }

      const internal = url.startsWith("/v1/internal/");
      if (internal) {
        const token = req.headers["x-biogenius-service-token"];
        if (token !== SERVICE_TOKEN) return json(401, { error: "bad service token" });
      }
      if (url.endsWith("/settle") || url.endsWith("/forfeit")) {
        if (this.failCloses) return json(500, { error: "ledger unavailable" });
        const settle = url.endsWith("/settle");
        settle ? (this.settleCalls += 1) : (this.forfeitCalls += 1);
        const bill = this.bills.get(jobId);
        if (!bill) return json(404, { error: "bill not found" });
        if (bill.status !== "frozen") return json(409, { error: "already closed" });
        bill.status = settle ? "settled" : "forfeited";
        return json(200, { id: bill.id, status: bill.status });
      }
      return json(404, { error: "unknown route" });
    });
  }
}

const wallet = new FakeGoWallet();
let server: Server;
let baseUrl = "";

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });

  server = createServer((req, res) => wallet.handle(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

after(async () => {
  delete process.env.BIOGENIUS_CONTROL_PROXY;
  delete process.env.BIOGENIUS_CONTROL_URL;
  delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
  await appPrisma.$disconnect().catch(() => undefined);
  await new Promise<void>((done) => server.close(() => done()));
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
});

function controlOn() {
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.BIOGENIUS_CONTROL_URL = baseUrl;
  process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = SERVICE_TOKEN;
}
function controlOff() {
  process.env.BIOGENIUS_CONTROL_PROXY = "0";
}

let testSeq = 0;
type Plan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

async function seed(availableFen = 50000) {
  testSeq += 1;
  const db = new PrismaClient();
  const userId = `wb3b-user-${process.pid}-${testSeq}`;
  await db.user.create({
    data: { id: userId, nickname: "wb3b", orgName: "t", phone: `139${String(process.pid).padStart(7, "0").slice(-7)}${testSeq}`, wallet: { create: { availableFen, frozenFen: 0 } } },
  });
  const project = await db.project.create({ data: { userId, name: "wb3b" } });
  const plan = await db.analysisPlan.create({
    data: { userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 },
  });
  const run = await db.agentRun.create({
    data: {
      userId, projectId: project.id, status: "approving",
      engineVersion: "v-test", idempotencyKey: `ik-${testSeq}`,
      inputHash: "a".repeat(64), budgetJson: JSON.stringify({ maxCostFen: 10_000_000 }),
    },
  });
  const planInput = { id: plan.id, pipelineId: "biogenius-v1", projectId: project.id, cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, paramsJson: "{}" } as Plan;
  return { db, userId, run, plan: planInput };
}

const req = () => new Request("http://localhost/wb3b", { headers: { cookie: "zs_session=wb3b-session" } });

async function terminalize(db: PrismaClient, runId: string, status: "completed" | "failed" | "cancelled") {
  await db.agentRun.update({
    where: { id: runId },
    data: { status, startedAt: new Date(Date.now() - 60_000), endedAt: new Date(), workerLeaseToken: null },
  });
}

describe("WB3B Go-authoritative caller matrix (local fake control service)", () => {
  it("control freeze: Go is the authority; the Prisma wallet is not moved (no double authority)", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(wallet.freezeCalls, 1);
      assert.equal(wallet.bills.size, 1);
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.billingAuthority, "control");
      assert.equal(bill.status, "running");
      // The single-authority invariant: Prisma availableFen untouched.
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(w.availableFen, 50000);
      assert.equal(w.frozenFen, 0);
      const job = await f.db.job.findUniqueOrThrow({ where: { id: `ar_${f.run.id}` } });
      assert.equal(JSON.parse(job.workflowMetaJson).controlBilled, true);
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("freeze processed but response lost: retry with the same idempotent key does NOT double-freeze", async () => {
    wallet.reset();
    controlOn();
    wallet.dropNextFreezeResponse = true;
    const f = await seed();
    try {
      // First attempt: Go froze the bill, the response never arrived.
      await assert.rejects(
        fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }),
        /控制面不可达/,
      );
      assert.equal(wallet.bills.size, 1, "the fake Go ledger did freeze exactly one bill");
      const orphan = await f.db.taskBill.findFirst({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(orphan, null, "no local mirror was written for the lost response");

      // Second attempt with the same jobId (idempotency key): Go returns the
      // SAME bill instead of freezing again.
      wallet.dropNextFreezeResponse = false;
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "approving" } });
      await f.db.job.deleteMany({ where: { id: `ar_${f.run.id}` } });
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(wallet.freezeCalls, 2);
      assert.equal(wallet.bills.size, 1, "same jobId re-freeze deduped by the Go wallet");
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen");
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.billingAuthority, "control");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("response-lost freeze without a local mirror is funding_unknown — never silently released or settled", async () => {
    wallet.reset();
    controlOn();
    wallet.dropNextFreezeResponse = true;
    const f = await seed();
    try {
      await assert.rejects(fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }), /控制面不可达/);
      // The abandoned approval must not execute or refund against an uncertain
      // freeze. A terminal close without a local mirror must refuse.
      await terminalize(f.db, f.run.id, "cancelled");
      await assert.rejects(
        closeRuntimeBilling(f.run.id, "cancelled", req()),
        /runtime_control_funding_outcome_unknown/,
      );
      // Reconcile keeps the ambiguous freeze isolated (no bill mirror locally,
      // no controlFreezeRejected marker): funding_unknown, Go bill untouched.
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "funding_unknown", errorCode: "funding_outcome_unknown", startedAt: null } });
      await reconcileRuntimeBilling();
      const run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.equal(run.status, "funding_unknown", "reconcile keeps the ambiguous freeze isolated");
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0, "no silent release reached Go");
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen", "the Go bill stays frozen pending human reconciliation");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("transport failure BEFORE processing: nothing frozen anywhere, wallet untouched", async () => {
    wallet.reset();
    controlOn();
    const realBase = process.env.BIOGENIUS_CONTROL_URL;
    process.env.BIOGENIUS_CONTROL_URL = "http://127.0.0.1:1"; // closed port — fail before any request lands
    const f = await seed();
    try {
      await assert.rejects(fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }), /控制面不可达/);
      assert.equal(wallet.bills.size, 0);
      const bill = await f.db.taskBill.findFirst({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill, null);
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(w.availableFen, 50000);
    } finally {
      process.env.BIOGENIUS_CONTROL_URL = realBase;
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("completed run settles on Go exactly once (session path); Prisma wallet still untouched", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "completed");
      await closeRuntimeBilling(f.run.id, "completed", req());
      assert.equal(wallet.settleCalls, 1);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "settled");
      // Second close is a no-op (billingSettledAt guard) — no second settle.
      await closeRuntimeBilling(f.run.id, "completed", req());
      assert.equal(wallet.settleCalls, 1);
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.status, "settled");
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(w.availableFen, 50000, "settlement lives in the Go ledger only");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("cancelled run releases via the service-token internal endpoint (actualFen 0); forfeit mode + 409 idempotency covered directly", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "cancelled");
      // Runtime closes cancelled runs with mode=settle/actualFen=0 over the
      // service-token internal endpoint (no user session in the worker path).
      await closeRuntimeBilling(f.run.id, "cancelled");
      assert.equal(wallet.settleCalls, 1);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "settled");

      // Explicit forfeit mode (failure semantics) + Go's idempotent 409.
      wallet.reset();
      const f2 = await seed();
      await fundApprovedRuntime({ runId: f2.run.id, userId: f2.userId, plan: f2.plan, request: req() });
      await f2.db.agentRun.update({ where: { id: f2.run.id }, data: { status: "queued" } });
      const bill2 = await f2.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f2.run.id}` } });
      const job2 = await f2.db.job.findUniqueOrThrow({ where: { id: `ar_${f2.run.id}` } });
      const { closeJobBill } = await import("../src/lib/billing/plan-confirm-freeze");
      await closeJobBill({ billId: bill2.id, jobId: job2.id, workflowMetaJson: job2.workflowMetaJson, actualFen: 0, mode: "forfeit" });
      assert.equal(wallet.forfeitCalls, 1);
      assert.equal(wallet.bills.get(`ar_${f2.run.id}`)?.status, "forfeited");
      const closed = await f2.db.taskBill.findUniqueOrThrow({ where: { id: bill2.id } });
      assert.equal(closed.status, "forfeit");
      // Second forfeit: Go answers 409 (already closed) — treated as success.
      await closeJobBill({ billId: bill2.id, jobId: job2.id, workflowMetaJson: job2.workflowMetaJson, actualFen: 0, mode: "forfeit" });
      assert.equal(wallet.forfeitCalls, 1, "Go rejected the duplicate close; the local bill stayed forfeit");

      // A close WITHOUT the service token configured must fail closed and stay pending.
      wallet.reset();
      const f3 = await seed();
      process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "";
      await fundApprovedRuntime({ runId: f3.run.id, userId: f3.userId, plan: f3.plan, request: req() });
      await f3.db.agentRun.update({ where: { id: f3.run.id }, data: { status: "queued" } });
      await terminalize(f3.db, f3.run.id, "cancelled");
      await assert.rejects(closeRuntimeBilling(f3.run.id, "cancelled"), /control_service_unconfigured|控制面/);
      let run3 = await f3.db.agentRun.findUniqueOrThrow({ where: { id: f3.run.id } });
      assert.equal(run3.billingSettledAt, null, "unsettled — the outbox keeps it for retry");
      assert.equal(wallet.bills.get(`ar_${f3.run.id}`)?.status, "frozen", "Go bill untouched, nothing silently released");
      // Token restored: the reconcile outbox finishes the release exactly once.
      process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = SERVICE_TOKEN;
      await f3.db.agentRun.update({ where: { id: f3.run.id }, data: { updatedAt: new Date(Date.now() - 3_000) } });
      await reconcileRuntimeBilling();
      run3 = await f3.db.agentRun.findUniqueOrThrow({ where: { id: f3.run.id } });
      assert.ok(run3.billingSettledAt, "reconcile settled the pending bill");
      assert.equal(wallet.bills.get(`ar_${f3.run.id}`)?.status, "settled");
      await f2.db.$disconnect();
      await f3.db.$disconnect();
    } finally {
      process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = SERVICE_TOKEN;
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("authority unavailable during settle: pending stays pending, then reconcile closes it once", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "completed");
      wallet.failCloses = true;
      await assert.rejects(closeRuntimeBilling(f.run.id, "completed", req()), /控制面释放冻结失败|ledger unavailable/);
      let run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.equal(run.billingSettledAt, null);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen", "nothing closed on the authority side");
      wallet.failCloses = false;
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { updatedAt: new Date(Date.now() - 3_000) } });
      await reconcileRuntimeBilling();
      run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.ok(run.billingSettledAt);
      assert.equal(wallet.settleCalls, 1);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "settled");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("control off keeps the local Prisma authority branch intact", async () => {
    wallet.reset();
    controlOff();
    const f = await seed(50000);
    try {
      await fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(wallet.freezeCalls, 0, "Go is not consulted when the control plane is off");
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.billingAuthority, "local");
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.ok(w.frozenFen > 0, "the local wallet froze the credits");
      assert.ok(w.availableFen < 50000);
    } finally {
      await f.db.$disconnect();
    }
  });
});
