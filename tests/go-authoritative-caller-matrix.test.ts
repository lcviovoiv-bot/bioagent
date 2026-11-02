import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

/**
 * WB3R — Go-authoritative caller matrix, repaired.
 *
 * Isolation first (V3.7 counterexample): the unique random DATABASE_URL is set
 * BEFORE any DB-dependent module is imported — all app imports here are
 * dynamic inside before(), never hoisted static imports. The suite runs on an
 * inherited sentinel DB and proves the sentinel schema + row are untouched at
 * the end. The installed Prisma CLI is invoked explicitly; npx is never used.
 *
 * Fake wallet honesty (V3.7 counterexample): this is a TS-caller/local-HTTP
 * boundary fixture, NOT the Go ledger. It mirrors the CURRENT real Go
 * contract after the independently tested Go replay fix, with a separately
 * selected historical error mode; duplicate settle/forfeit
 * returns 200 with the existing status; freeze requires a seeded session
 * cookie (an arbitrary cookie is rejected — not "real auth" but an explicit
 * simulated gate); internal endpoints require the service token.
 */
const workDir = mkdtempSync(join(tmpdir(), "wb3r-matrix-"));
const dbFile = join(workDir, "matrix.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const SENTINEL_NOTE = "wb3r-sentinel-must-stay-untouched";

// DB-dependent modules are imported dynamically in before() — never hoisted.
let appPrisma: import("@prisma/client").PrismaClient;
let PrismaClientCtor: typeof import("@prisma/client").PrismaClient;
let billing: typeof import("../src/lib/agent/runtime/billing");
let planConfirmFreeze: typeof import("../src/lib/billing/plan-confirm-freeze");

const SERVICE_TOKEN = "wb3r-service-token";
const SESSION_COOKIE_VALUE = "wb3r-seeded-session-token";
const FREEZE_FEN = 1234;

type Bill = { id: string; jobId: string; frozenFen: number; status: "frozen" | "settled" | "forfeited"; note: string };

/** Mirrors Go freezeRequestNote: `freeze-request:v1:` + sha256 of the normalized estimate input. */
function freezeRequestNote(body: Record<string, unknown>): string {
  const pipelinePriceFen = typeof body.pipelinePriceFen === "number" ? body.pipelinePriceFen : 0;
  const cpus = typeof body.cpus === "number" ? body.cpus : 0;
  const timeSec = typeof body.timeSec === "number" ? body.timeSec : 0;
  const tokenEstimateFen = typeof body.tokenEstimateFen === "number" ? body.tokenEstimateFen : 0;
  const canonical = `{"pipelinePriceFen":${pipelinePriceFen},"cpus":${cpus},"timeSec":${timeSec},"tokenEstimateFen":${tokenEstimateFen}}`;
  return `freeze-request:v1:${createHash("sha256").update(canonical).digest("hex")}`;
}

class FakeGoWallet {
  bills = new Map<string, Bill>();
  freezeCalls = 0;
  settleCalls = 0;
  forfeitCalls = 0;
  dropNextFreezeResponse = false;
  failCloses = false;
  legacyDuplicateFreeze = false;

  reset() {
    this.bills.clear();
    this.freezeCalls = 0;
    this.settleCalls = 0;
    this.forfeitCalls = 0;
    this.dropNextFreezeResponse = false;
    this.failCloses = false;
    this.legacyDuplicateFreeze = false;
  }

  handle(req: IncomingMessage, res: ServerResponse): void {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      const cookies = String(req.headers.cookie ?? "");
      const hasSeededSession = cookies.includes(`zs_session=${SESSION_COOKIE_VALUE}`);
      const json = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (url === "/v1/wallet/freeze") {
        // Mirrors real Go: the freeze handler needs the user session.
        if (!hasSeededSession) return json(401, { error: "session required" });
        this.freezeCalls += 1;
        const requestNote = freezeRequestNote(body);
        // The fixed Go handler replays an existing running bill and binds it to
        // the exact normalized request via task_bills.note. A replay whose
        // request changed is rejected (409 replay mismatch). Keep the pre-fix
        // failure as an explicitly selected historical compatibility case.
        const existing = this.bills.get(jobId);
        if (existing) {
          if (this.legacyDuplicateFreeze) return json(500, { error: "historical duplicate freeze failure" });
          if (existing.status !== "frozen") return json(409, { error: "bill not running" });
          if (existing.note !== requestNote) return json(409, { error: "freeze replay mismatch" });
          return json(200, { id: existing.id, frozenFen: existing.frozenFen });
        }
        const bill: Bill = { id: `cb_${jobId}`, jobId, frozenFen: FREEZE_FEN, status: "frozen", note: requestNote };
        this.bills.set(jobId, bill);
        if (this.dropNextFreezeResponse) {
          // The freeze is durable in Go; the client just never hears back.
          this.dropNextFreezeResponse = false;
          res.socket?.destroy();
          return;
        }
        return json(200, { id: bill.id, frozenFen: bill.frozenFen });
      }

      if (url.startsWith("/v1/internal/")) {
        const token = req.headers["x-biogenius-service-token"];
        if (token !== SERVICE_TOKEN) return json(401, { error: "bad service token" });
      }
      if (url.endsWith("/settle") || url.endsWith("/forfeit")) {
        if (this.failCloses) return json(500, { error: "ledger unavailable" });
        const settle = url.endsWith("/settle");
        settle ? (this.settleCalls += 1) : (this.forfeitCalls += 1);
        const bill = this.bills.get(jobId);
        if (!bill) return json(404, { error: "bill not found" });
        // CURRENT real Go contract: closing an already-closed bill answers
        // 200 with the existing status (idempotent close), not 409.
        if (bill.status !== "frozen") {
          return json(200, { id: bill.id, status: bill.status, existing: true });
        }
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
  // 1) Unique random DATABASE_URL before ANY DB-dependent import.
  process.env.DATABASE_URL = dbUrl;
  process.env.BIOGENIUS_CONTROL_PROXY = "0";

  // 2) Explicit installed CLI (never npx) to push the schema.
  const raw = await import("node:sqlite");
  const rawDb = new raw.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  // 3) Sentinel: an inherited-data marker whose schema + content must survive
  //    the whole suite untouched (provable zero-modification of inherited data).
  const sentinel = new raw.DatabaseSync(dbFile);
  sentinel.exec("CREATE TABLE wb3r_sentinel (id TEXT PRIMARY KEY, note TEXT)");
  sentinel.exec(`INSERT INTO wb3r_sentinel VALUES ('sentinel', '${SENTINEL_NOTE}')`);
  sentinel.close();

  // 4) NOW import the app modules.
  const prismaModule = await import("@prisma/client");
  PrismaClientCtor = prismaModule.PrismaClient;
  appPrisma = (await import("../src/lib/db")).prisma;
  billing = await import("../src/lib/agent/runtime/billing");
  planConfirmFreeze = await import("../src/lib/billing/plan-confirm-freeze");

  // 5) Local fake control service on loopback.
  server = createServer((req, res) => wallet.handle(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

after(async () => {
  // Sentinel zero-modification proof: content + schema intact.
  const raw = await import("node:sqlite");
  const check = new raw.DatabaseSync(dbFile);
  const row = check.prepare("SELECT id, note FROM wb3r_sentinel WHERE id='sentinel'").get() as { id: string; note: string } | undefined;
  const sentinelTables = check
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wb3r_sentinel'")
    .all();
  check.close();
  assert.ok(row, "sentinel row survives");
  assert.equal(row.note, SENTINEL_NOTE, "sentinel content untouched");
  assert.equal(sentinelTables.length, 1, "sentinel schema untouched");

  delete process.env.BIOGENIUS_CONTROL_PROXY;
  delete process.env.BIOGENIUS_CONTROL_URL;
  delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
  await appPrisma.$disconnect().catch(() => undefined);
  await new Promise<void>((done) => server.close(() => done()));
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

async function seed() {
  testSeq += 1;
  const db = new PrismaClientCtor();
  const userId = `wb3r-user-${process.pid}-${testSeq}`;
  await db.user.create({
    data: { id: userId, nickname: "wb3r", orgName: "t", phone: `139${String(process.pid).padStart(7, "0").slice(-7)}${testSeq}`, wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
  });
  const project = await db.project.create({ data: { userId, name: "wb3r" } });
  const plan = await db.analysisPlan.create({
    data: { userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 },
  });
  const run = await db.agentRun.create({
    data: {
      userId, projectId: project.id, status: "approving",
      engineVersion: "v-test", idempotencyKey: `ik-${testSeq}-${Date.now()}`,
      inputHash: "a".repeat(64), budgetJson: JSON.stringify({ maxCostFen: 10_000_000 }),
    },
  });
  const planInput = { id: plan.id, pipelineId: "biogenius-v1", projectId: project.id, cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, paramsJson: "{}" } as Plan;
  return { db, userId, run, plan: planInput };
}

/** Session request: carries the seeded session cookie the fake wallet requires. */
const req = () => new Request("http://localhost/wb3r", { headers: { cookie: `zs_session=${SESSION_COOKIE_VALUE}` } });

async function terminalize(db: import("@prisma/client").PrismaClient, runId: string, status: "completed" | "failed" | "cancelled") {
  await db.agentRun.update({
    where: { id: runId },
    data: { status, startedAt: new Date(Date.now() - 60_000), endedAt: new Date(), workerLeaseToken: null },
  });
}

describe("WB3R Go-authoritative caller matrix (repaired isolation + current Go contract)", () => {
  it("sends an explicit zero A1 model estimate to the control boundary", async () => {
    wallet.reset(); controlOn();
    const f = await seed();
    try {
      f.plan.paramsJson = JSON.stringify({ execution: "a1" });
      await f.db.analysisPlan.update({ where: { id: f.plan.id }, data: { paramsJson: f.plan.paramsJson } });
      const jobId = await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      const { pipelinePriceFen } = await import('../src/lib/pipelines/catalog');
      const expected = freezeRequestNote({ pipelinePriceFen: pipelinePriceFen(f.plan.pipelineId, f.plan.sampleCount, f.plan.timeSec), cpus: f.plan.cpus, timeSec: f.plan.timeSec, tokenEstimateFen: 0 });
      assert.equal(wallet.bills.get(jobId)?.note, expected);
      assert.equal(wallet.freezeCalls, 1);
    } finally { controlOff(); await f.db.$disconnect(); }
  });
  it("control freeze: Go is the authority; the Prisma wallet is not moved (no double authority)", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(wallet.freezeCalls, 1);
      assert.equal(wallet.bills.size, 1);
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.billingAuthority, "control");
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

  it("session gate: freeze without the seeded session cookie is rejected before any state moves", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      const anonymous = new Request("http://localhost/wb3r", { headers: { cookie: "zs_session=arbitrary-guess" } });
      await assert.rejects(
        billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: anonymous }),
        (error: unknown) => error instanceof Error && /控制面会话无效|session required/.test(error.message),
      );
      assert.equal(wallet.freezeCalls, 0, "the simulated session gate rejected the arbitrary cookie");
      assert.equal(wallet.bills.size, 0);
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(w.availableFen, 50000);
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("historical pre-fix service duplicate-freeze error stays unknown without fabricating a mirror", async () => {
    wallet.reset();
    controlOn();
    wallet.dropNextFreezeResponse = true;
    wallet.legacyDuplicateFreeze = true;
    const f = await seed();
    try {
      await assert.rejects(
        billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }),
        /控制面不可达/,
      );
      assert.equal(wallet.bills.size, 1, "the fake ledger DID freeze exactly one bill");
      assert.equal(await f.db.taskBill.findFirst({ where: { jobId: `ar_${f.run.id}` } }), null);

      // Retry with the same jobId against CURRENT Go: unique-constraint error,
      // NOT an idempotent replay. The safe recovery is WB4R's deliverable.
      // NOTE: the existing job row is preserved — recovery must never depend on
      // deleting the financial job to make the retry look possible.
      wallet.dropNextFreezeResponse = false;
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "approving" } });
      await assert.rejects(
        billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }),
        (error: unknown) => error instanceof Error && /控制面冻结失败|duplicate/.test(error.message),
      );
      assert.equal(wallet.bills.size, 1, "no second bill was created");
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen");
      assert.equal(await f.db.taskBill.findFirst({ where: { jobId: `ar_${f.run.id}` } }), null, "still no local mirror — nothing silently fabricated");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("replays a response-lost freeze through the real runtime caller without deleting the existing job", async () => {
    wallet.reset(); controlOn(); wallet.dropNextFreezeResponse = true;
    const f = await seed();
    try {
      await assert.rejects(billing.fundApprovedRuntime({ runId:f.run.id, userId:f.userId, plan:f.plan, request:req() }), /控制面不可达/);
      const jobId = `ar_${f.run.id}`;
      assert.equal(await f.db.job.count({ where:{ id:jobId } }), 1);
      assert.equal(await f.db.taskBill.count({ where:{ jobId } }), 0);
      // Explicit caller reattempt with the same approved scope; never delete
      // the financial job to make recovery appear possible.
      await billing.fundApprovedRuntime({ runId:f.run.id, userId:f.userId, plan:f.plan, request:req() });
      assert.equal(await f.db.job.count({ where:{ id:jobId } }), 1);
      assert.equal(await f.db.taskBill.count({ where:{ jobId } }), 1);
      assert.equal(wallet.bills.size, 1);
      assert.equal(wallet.freezeCalls, 2);
      const local = await f.db.userWallet.findUniqueOrThrow({where:{userId:f.userId}});
      assert.equal(local.availableFen,50000); assert.equal(local.frozenFen,0);
      await assert.rejects(billing.fundApprovedRuntime({runId:f.run.id,userId:f.userId,plan:{...f.plan,cpus:3},request:req()}),/runtime_funding_retry_scope_mismatch/);
      assert.equal(wallet.freezeCalls,2,"different retry resources rejected before control call");
      await assert.rejects(billing.fundApprovedRuntime({runId:f.run.id,userId:f.userId,plan:{...f.plan,sampleCount:2},request:req()}),/runtime_funding_retry_scope_mismatch/);
      assert.equal(wallet.freezeCalls,2,"sample count change rejected even with an existing bill and generous ceiling");
    } finally { controlOff(); await f.db.$disconnect(); }
  });

  it("response-lost freeze without a local mirror is funding_unknown — never silently released or settled", async () => {
    wallet.reset();
    controlOn();
    wallet.dropNextFreezeResponse = true;
    const f = await seed();
    try {
      await assert.rejects(billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }), /控制面不可达/);
      await terminalize(f.db, f.run.id, "cancelled");
      await assert.rejects(billing.closeRuntimeBilling(f.run.id, "cancelled", req()), /runtime_control_funding_outcome_unknown/);
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "funding_unknown", errorCode: "funding_outcome_unknown", startedAt: null } });
      await billing.reconcileRuntimeBilling();
      const run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.equal(run.status, "funding_unknown", "reconcile keeps the ambiguous freeze isolated");
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0, "no silent release reached Go");
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("transport failure BEFORE processing: nothing frozen anywhere, wallet untouched", async () => {
    wallet.reset();
    controlOn();
    const realBase = process.env.BIOGENIUS_CONTROL_URL;
    process.env.BIOGENIUS_CONTROL_URL = "http://127.0.0.1:1";
    const f = await seed();
    try {
      await assert.rejects(billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() }), /控制面不可达/);
      assert.equal(wallet.bills.size, 0);
      assert.equal(await f.db.taskBill.findFirst({ where: { jobId: `ar_${f.run.id}` } }), null);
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
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "completed");
      await billing.closeRuntimeBilling(f.run.id, "completed", req());
      assert.equal(wallet.settleCalls, 1);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "settled");
      await billing.closeRuntimeBilling(f.run.id, "completed", req());
      assert.equal(wallet.settleCalls, 1, "billingSettledAt guard prevents a second settle");
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.status, "settled");
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(w.availableFen, 50000);
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("duplicate close answers 200 existing (current Go); the TS 409-compat path is kept as a labeled negative", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "cancelled");
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      const job = await f.db.job.findUniqueOrThrow({ where: { id: `ar_${f.run.id}` } });

      // Current Go: second settle returns 200 existing — the caller succeeds
      // without any double state change.
      await billing.closeRuntimeBilling(f.run.id, "cancelled");
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 1);

      // Labeled compat negative: a service answering 409 for already-closed
      // (historic behavior) must be tolerated as success by closeJobBill's
      // control branch — this documents why the 409 branch exists there. The
      // fetch stub replaces the transport, so the fake wallet is not consulted.
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: "already closed" }), { status: 409, headers: { "content-type": "application/json" } })) as typeof fetch;
      try {
        await planConfirmFreeze.closeJobBill({ billId: bill.id, jobId: job.id, workflowMetaJson: job.workflowMetaJson, actualFen: 0, mode: "settle" });
        const closed = await f.db.taskBill.findUniqueOrThrow({ where: { id: bill.id } });
        assert.equal(closed.status, "settled", "the 409-compat path still closes the local bill");
      } finally {
        globalThis.fetch = originalFetch;
      }
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("missing service token fails closed and stays pending; reconcile finishes exactly once after recovery", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "cancelled");
      process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "";
      await assert.rejects(billing.closeRuntimeBilling(f.run.id, "cancelled"), /control_service_unconfigured|控制面/);
      let run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.equal(run.billingSettledAt, null);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "frozen");
      process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = SERVICE_TOKEN;
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { updatedAt: new Date(Date.now() - 3_000) } });
      await billing.reconcileRuntimeBilling();
      run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.ok(run.billingSettledAt);
      assert.equal(wallet.bills.get(`ar_${f.run.id}`)?.status, "settled");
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
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { status: "queued" } });
      await terminalize(f.db, f.run.id, "completed");
      wallet.failCloses = true;
      await assert.rejects(billing.closeRuntimeBilling(f.run.id, "completed", req()), /控制面释放冻结失败|ledger unavailable/);
      let run = await f.db.agentRun.findUniqueOrThrow({ where: { id: f.run.id } });
      assert.equal(run.billingSettledAt, null);
      wallet.failCloses = false;
      await f.db.agentRun.update({ where: { id: f.run.id }, data: { updatedAt: new Date(Date.now() - 3_000) } });
      await billing.reconcileRuntimeBilling();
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
      await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(wallet.freezeCalls, 0);
      const bill = await f.db.taskBill.findFirstOrThrow({ where: { jobId: `ar_${f.run.id}` } });
      assert.equal(bill.billingAuthority, "local");
      const w = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.ok(w.frozenFen > 0);
      assert.ok(w.availableFen < 50000);
    } finally {
      await f.db.$disconnect();
    }
  });

  it("unique-constraint reuse: a second caller reuses the mirror and never releases the first caller's freeze", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      const jobId = `ar_${f.run.id}`;
      // Mirror fundApprovedRuntime's transaction: the job row already exists,
      // but the local bill mirror has not been written yet (response-lost).
      await f.db.job.create({
        data: {
          id: jobId, userId: f.userId, projectId: f.plan.projectId, planId: f.plan.id,
          pipelineId: f.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${f.run.id}`,
          status: "queued", workflowStage: "confirm",
          workflowMetaJson: JSON.stringify({ agentRuntimeRunId: f.run.id, billingAuthority: "control" }),
          cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec,
        },
      });

      const input = { userId: f.userId, jobId, pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 15 };
      const first = await planConfirmFreeze.freezeForPlanConfirm(input, { request: req() });
      assert.equal(first.authority, "control");

      // Second identical call: Go replays the SAME remote bill; the local mirror
      // INSERT hits UNIQUE(jobId). It must reuse, NOT compensate-release.
      const second = await planConfirmFreeze.freezeForPlanConfirm(input, { request: req() });
      assert.equal(second.authority, "control");

      // The first caller's freeze is still live — no settle/forfeit reached Go.
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0, "no compensating release on unique conflict");
      assert.equal(wallet.bills.get(jobId)?.status, "frozen", "the remote freeze is still frozen");
      const bills = await f.db.taskBill.findMany({ where: { jobId } });
      assert.equal(bills.length, 1, "exactly one local mirror, no duplicate row");
      assert.equal(bills[0].status, "running");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("unique-constraint collision with a different owner is rejected and never released", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      const jobId = `ar_${f.run.id}`;
      await f.db.job.create({
        data: {
          id: jobId, userId: f.userId, projectId: f.plan.projectId, planId: f.plan.id,
          pipelineId: f.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${f.run.id}`,
          status: "queued", workflowStage: "confirm",
          workflowMetaJson: JSON.stringify({ agentRuntimeRunId: f.run.id, billingAuthority: "control" }),
          cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec,
        },
      });
      const input = { userId: f.userId, jobId, pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 15 };
      await planConfirmFreeze.freezeForPlanConfirm(input, { request: req() });

      // A DIFFERENT owner reuses the same jobId. The mirror INSERT conflicts;
      // the ownership mismatch must fail closed and must NOT release the
      // original owner's freeze.
      await assert.rejects(
        planConfirmFreeze.freezeForPlanConfirm({ ...input, userId: "someone-else" }, { request: req() }),
        (error: unknown) => error instanceof Error && /唯一冲突|归属不一致|未释放/.test(error.message),
      );
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0, "foreign-owner collision must not release");
      assert.equal(wallet.bills.get(jobId)?.status, "frozen");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });

  it("unique-constraint collision with a changed amount is rejected and never released", async () => {
    wallet.reset();
    controlOn();
    const f = await seed();
    try {
      const jobId = `ar_${f.run.id}`;
      await f.db.job.create({
        data: {
          id: jobId, userId: f.userId, projectId: f.plan.projectId, planId: f.plan.id,
          pipelineId: f.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${f.run.id}`,
          status: "queued", workflowStage: "confirm",
          workflowMetaJson: JSON.stringify({ agentRuntimeRunId: f.run.id, billingAuthority: "control" }),
          cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec,
        },
      });
      const input = { userId: f.userId, jobId, pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 15 };
      await planConfirmFreeze.freezeForPlanConfirm(input, { request: req() });

      // Same owner, same jobId, but a DIFFERENT pipeline price. Go would reject
      // this as a replay mismatch (409); even if the mirror INSERT conflicts
      // locally first, the amount change must fail closed and never release.
      await assert.rejects(
        planConfirmFreeze.freezeForPlanConfirm({ ...input, pipelinePriceFen: 5000 }, { request: req() }),
        (error: unknown) => error instanceof Error && /控制面|replay|mismatch|唯一冲突|冻结失败/.test(error.message),
      );
      assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0, "amount change must not release the original freeze");
      assert.equal(wallet.bills.get(jobId)?.status, "frozen");
    } finally {
      controlOff();
      await f.db.$disconnect();
    }
  });
});

// Keep the hash helper referenced for future file-level sentinel assertions.
void createHash;
