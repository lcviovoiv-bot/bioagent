import { after, before, beforeEach, describe, it } from "node:test";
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
 * Only ordinary jobs may call that legacy Go transport. Runtime fixtures
 * install the canonical close schema and exercise the separate funding fence.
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
let runtimeFixture: typeof import("./fixtures/runtime-schema-setup");
let resetFundingFixture: (() => void) | undefined;
const previousGate = process.env.BIOGENIUS_A1_GATE;
const previousFundingFixture = process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;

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
  dropFreezeBeforeProcessing = false;
  failCloses = false;
  legacyDuplicateFreeze = false;
  legacyDuplicateClose = false;

  reset() {
    this.bills.clear();
    this.freezeCalls = 0;
    this.settleCalls = 0;
    this.forfeitCalls = 0;
    this.dropNextFreezeResponse = false;
    this.dropFreezeBeforeProcessing = false;
    this.failCloses = false;
    this.legacyDuplicateFreeze = false;
    this.legacyDuplicateClose = false;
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
        if (this.dropFreezeBeforeProcessing) {
          res.socket?.destroy();
          return;
        }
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
          if (this.legacyDuplicateClose) return json(409, { error: "already closed" });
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
  process.env.BIOGENIUS_A1_GATE = "frozen";
  process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";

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
  runtimeFixture = await import("./fixtures/runtime-schema-setup");
  const sentinel = new raw.DatabaseSync(dbFile);
  try {
    sentinel.exec("CREATE TABLE wb3r_sentinel (id TEXT PRIMARY KEY, note TEXT)");
    sentinel.exec(`INSERT INTO wb3r_sentinel VALUES ('sentinel', '${SENTINEL_NOTE}')`);
    runtimeFixture.installCanonicalRuntimeSchema(sentinel);
  } finally {
    sentinel.close();
  }

  // 4) NOW import the app modules.
  const prismaModule = await import("@prisma/client");
  PrismaClientCtor = prismaModule.PrismaClient;
  appPrisma = (await import("../src/lib/db")).prisma;
  billing = await import("../src/lib/agent/runtime/billing");
  planConfirmFreeze = await import("../src/lib/billing/plan-confirm-freeze");
  const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
  setFundingFixtureResolverForTests(async ({ userId }) => ({
    epochId: `fixture-${userId}`, options: { testOnlyVerifier: runtimeFixture.runtimeFixtureVerifier },
  }));
  resetFundingFixture = () => setFundingFixtureResolverForTests(undefined);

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
  resetFundingFixture?.();
  if (previousGate === undefined) delete process.env.BIOGENIUS_A1_GATE;
  else process.env.BIOGENIUS_A1_GATE = previousGate;
  if (previousFundingFixture === undefined) delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
  else process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = previousFundingFixture;
  await appPrisma.$disconnect().catch(() => undefined);
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
  const { rm } = await import("node:fs/promises");
  await rm(workDir, { recursive: true, force: true });
});

function controlOn() {
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.BIOGENIUS_CONTROL_URL = baseUrl;
  process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = SERVICE_TOKEN;
}

beforeEach(() => {
  wallet.reset();
  controlOn();
});

let testSeq = 0;

async function seedAccount() {
  const userId = `wb3r-user-${process.pid}-${++testSeq}`;
  await appPrisma.user.create({
    data: {
      id: userId, nickname: "wb3r", orgName: "t", phone: userId,
      wallet: { create: { availableFen: 50_000, frozenFen: 0 } },
    },
  });
  const project = await appPrisma.project.create({ data: { userId, name: "wb3r" } });
  return { userId, projectId: project.id };
}

async function seedOrdinaryJob() {
  const account = await seedAccount();
  const job = await appPrisma.job.create({ data: {
    ...account, pipelineId: "plot-agent-v1", adapter: "mock",
    status: "queued", cpus: 2, memMb: 1024, timeSec: 30,
  } });
  return { ...account, jobId: job.id };
}

async function seedRuntime() {
  const account = await seedAccount();
  const plan = await appPrisma.analysisPlan.create({ data: {
    ...account, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}",
    cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0,
  } });
  const run = await appPrisma.agentRun.create({ data: {
    ...account, planId: plan.id, status: "waiting_for_approval",
    engineVersion: "v-test", idempotencyKey: `ik-${testSeq}`, inputHash: "a".repeat(64),
    budgetJson: JSON.stringify({ maxCostFen: 10_000_000 }),
  } });
  const epochId = await runtimeFixture.insertRuntimeFundingEpoch(appPrisma, account);
  await runtimeFixture.insertRuntimeFundingOrigin(appPrisma, { ...account, runId: run.id, epochId });
  await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "approving" } });
  return { ...account, plan, runId: run.id, jobId: `ar_${run.id}` };
}

type JobFixture = { userId: string; jobId: string };
type FreezeInput = Parameters<typeof planConfirmFreeze.freezeForPlanConfirm>[0];

const req = () => new Request("http://localhost/wb3r", { headers: { cookie: `zs_session=${SESSION_COOKIE_VALUE}` } });
const billOf = ({ jobId }: JobFixture) => appPrisma.taskBill.findUnique({ where: { jobId } });
const walletOf = ({ userId }: JobFixture) => appPrisma.userWallet.findUniqueOrThrow({ where: { userId } });

function freeze(fixture: JobFixture, overrides: Partial<FreezeInput> = {}, request = req()) {
  return planConfirmFreeze.freezeForPlanConfirm({
    userId: fixture.userId, jobId: fixture.jobId,
    pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 15, ...overrides,
  }, { request });
}

async function close(fixture: JobFixture, request?: Request) {
  const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
  return planConfirmFreeze.closeJobBill({ billId: bill.id, jobId: fixture.jobId, actualFen: 40, request });
}

describe("WB3R ordinary jobs use the Go wallet transport and preserve mirror authority", () => {
  it("forwards an explicit zero token estimate to the control boundary", async () => {
    const f = await seedOrdinaryJob();
    await freeze(f, { tokenEstimateFen: 0 });
    const expected = freezeRequestNote({ pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 0 });
    assert.equal(wallet.bills.get(f.jobId)?.note, expected);
    assert.equal(wallet.freezeCalls, 1);
  });

  it("freezes on Go and leaves the Prisma wallet untouched", async () => {
    const f = await seedOrdinaryJob();
    assert.equal((await freeze(f)).authority, "control");
    assert.equal(wallet.freezeCalls, 1);
    assert.equal(wallet.bills.size, 1);
    assert.equal((await billOf(f))?.billingAuthority, "control");
    const local = await walletOf(f);
    assert.equal(local.availableFen, 50_000);
    assert.equal(local.frozenFen, 0);
  });

  it("rejects an arbitrary session cookie without freezing", async () => {
    const f = await seedOrdinaryJob();
    const anonymous = new Request("http://localhost/wb3r", { headers: { cookie: "zs_session=arbitrary-guess" } });
    await assert.rejects(freeze(f, {}, anonymous), /控制面会话无效/);
    assert.equal(wallet.freezeCalls, 0);
    assert.equal(wallet.bills.size, 0);
    assert.equal(await billOf(f), null);
    assert.equal((await walletOf(f)).availableFen, 50_000);
  });

  it("keeps a historical duplicate-freeze response unknown without fabricating a mirror", async () => {
    const f = await seedOrdinaryJob();
    wallet.dropNextFreezeResponse = true;
    wallet.legacyDuplicateFreeze = true;
    await assert.rejects(freeze(f), /控制面不可达/);
    await assert.rejects(freeze(f), /historical duplicate freeze failure/);
    assert.equal(wallet.bills.size, 1);
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
    assert.equal(await billOf(f), null);
  });

  it("replays a response-lost freeze on the same job and rejects altered estimates", async () => {
    const f = await seedOrdinaryJob();
    wallet.dropNextFreezeResponse = true;
    await assert.rejects(freeze(f), /控制面不可达/);
    assert.equal(await billOf(f), null);
    assert.equal(await appPrisma.job.count({ where: { id: f.jobId } }), 1);
    await freeze(f);
    assert.equal(wallet.freezeCalls, 2);
    assert.equal(wallet.bills.size, 1);
    assert.equal((await billOf(f))?.controlBillId, wallet.bills.get(f.jobId)?.id);
    await assert.rejects(freeze(f, { cpus: 3 }), /freeze replay mismatch/);
    await assert.rejects(freeze(f, { pipelinePriceFen: 2000 }), /freeze replay mismatch/);
    assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0);
    assert.equal((await walletOf(f)).frozenFen, 0);
  });

  it("does not record a freeze when transport fails before processing", async () => {
    const f = await seedOrdinaryJob();
    wallet.dropFreezeBeforeProcessing = true;
    await assert.rejects(freeze(f), /控制面不可达/);
    assert.equal(wallet.freezeCalls, 0);
    assert.equal(wallet.bills.size, 0);
    assert.equal(await billOf(f), null);
    assert.equal((await walletOf(f)).availableFen, 50_000);
  });

  it("settles a job on Go exactly once via the user session", async () => {
    const f = await seedOrdinaryJob();
    await freeze(f);
    await close(f, req());
    await close(f, req());
    assert.equal(wallet.settleCalls, 1);
    assert.equal(wallet.bills.get(f.jobId)?.status, "settled");
    assert.equal((await billOf(f))?.actualFen, 40);
    assert.equal((await billOf(f))?.status, "settled");
    assert.equal((await walletOf(f)).availableFen, 50_000);
  });

  it("mirrors a remotely closed job from both current 200 and historical 409 responses", async () => {
    for (const historical of [false, true]) {
      const f = await seedOrdinaryJob();
      await freeze(f);
      const remote = wallet.bills.get(f.jobId);
      assert.ok(remote);
      remote.status = "settled";
      wallet.legacyDuplicateClose = historical;
      await close(f);
      assert.equal((await billOf(f))?.status, "settled");
    }
    assert.equal(wallet.settleCalls, 2);
  });

  it("leaves a bill open when the service token is missing, then closes it once on retry", async () => {
    const f = await seedOrdinaryJob();
    await freeze(f);
    delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
    await assert.rejects(close(f), /control_service_unconfigured/);
    assert.equal((await billOf(f))?.status, "running");
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
    controlOn();
    await close(f);
    await close(f);
    assert.equal(wallet.settleCalls, 1);
    assert.equal((await billOf(f))?.status, "settled");
  });

  it("leaves a bill open when Go is unavailable, then closes it once on retry", async () => {
    const f = await seedOrdinaryJob();
    await freeze(f);
    wallet.failCloses = true;
    await assert.rejects(close(f, req()), /ledger unavailable/);
    assert.equal((await billOf(f))?.status, "running");
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
    wallet.failCloses = false;
    await close(f, req());
    assert.equal(wallet.settleCalls, 1);
    assert.equal((await billOf(f))?.status, "settled");
  });

  it("reuses an identical unique mirror without compensating away the first freeze", async () => {
    const f = await seedOrdinaryJob();
    const first = await freeze(f);
    assert.deepEqual(await freeze(f), first);
    assert.equal(await appPrisma.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0);
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
  });

  it("refuses a conflicting mirror owner without releasing that owner's freeze", async () => {
    const f = await seedOrdinaryJob();
    const other = await seedAccount();
    await freeze(f);
    await assert.rejects(freeze(f, { userId: other.userId }), /镜像归属不一致/);
    assert.equal((await billOf(f))?.userId, f.userId);
    assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0);
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
  });

  it("refuses a conflicting mirror amount without releasing the original freeze", async () => {
    const f = await seedOrdinaryJob();
    await freeze(f);
    await appPrisma.taskBill.update({ where: { jobId: f.jobId }, data: { frozenFen: FREEZE_FEN - 1 } });
    await assert.rejects(freeze(f), /镜像归属不一致/);
    assert.equal((await billOf(f))?.frozenFen, FREEZE_FEN - 1);
    assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0);
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
    assert.equal(wallet.bills.get(f.jobId)?.frozenFen, FREEZE_FEN);
  });
});

describe("WB3R AgentRun funding and historical control ambiguity fail closed", () => {
  it("refuses a new runtime control freeze before dispatch to the legacy Go endpoint", async () => {
    const f = await seedRuntime();
    await assert.rejects(billing.fundApprovedRuntime({
      runId: f.runId, userId: f.userId, plan: f.plan, request: req(),
    }), /runtime_control_funding_adapter_required/);
    assert.equal(wallet.freezeCalls, 0);
    assert.equal(wallet.bills.size, 0);
    assert.equal(await billOf(f), null);
    assert.equal((await walletOf(f)).frozenFen, 0);
  });

  it("retains an ambiguous historical runtime freeze without creating a mirror or releasing funds", async () => {
    const f = await seedRuntime();
    await appPrisma.job.create({ data: {
      id: f.jobId, userId: f.userId, projectId: f.projectId, planId: f.plan.id,
      pipelineId: f.plan.pipelineId, adapter: "agent-runtime", externalId: `agent-runtime:${f.runId}`,
      status: "queued", workflowMetaJson: JSON.stringify({ agentRuntimeRunId: f.runId, billingAuthority: "control" }),
      cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec,
    } });
    await appPrisma.agentRun.update({ where: { id: f.runId }, data: { billingJobId: f.jobId, status: "cancelled" } });
    wallet.bills.set(f.jobId, { id: `cb_${f.jobId}`, jobId: f.jobId, frozenFen: FREEZE_FEN, status: "frozen", note: "historical" });
    await assert.rejects(billing.closeRuntimeBilling(f.runId, "cancelled", req()), /runtime_control_funding_outcome_unknown/);
    await appPrisma.agentRun.update({ where: { id: f.runId }, data: { status: "funding_unknown", errorCode: "funding_outcome_unknown" } });
    await billing.reconcileRuntimeBilling();
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.equal(run.status, "funding_unknown");
    assert.equal(run.billingSettledAt, null);
    assert.equal(await billOf(f), null);
    assert.equal(wallet.settleCalls + wallet.forfeitCalls, 0);
    assert.equal(wallet.bills.get(f.jobId)?.status, "frozen");
  });

  it("keeps local fixture funding bound to the original run and approval budget", async () => {
    process.env.BIOGENIUS_CONTROL_PROXY = "0";
    const f = await seedRuntime();
    await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan: f.plan });
    assert.equal(wallet.freezeCalls, 0);
    const bill = await billOf(f);
    assert.equal(bill?.billingAuthority, "local");
    assert.ok(bill && bill.frozenFen > 0);
    const local = await walletOf(f);
    assert.equal(local.frozenFen, bill.frozenFen);
    assert.equal(local.availableFen, 50_000 - bill.frozenFen);
    await assert.rejects(billing.fundApprovedRuntime({
      runId: f.runId, userId: f.userId, plan: { ...f.plan, sampleCount: 2 },
    }), /runtime_funding_retry_scope_mismatch/);
    assert.equal((await billOf(f))?.id, bill.id);
  });
});
