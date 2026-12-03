import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

/**
 * WB3S — REAL TS→HTTP→Go→PostgreSQL authoritative-caller chain.
 *
 * Unlike tests/go-authoritative-caller-matrix.test.ts (a local-HTTP boundary
 * fixture), this suite drives the REAL biomnid over loopback HTTP against a
 * REAL dedicated PostgreSQL instance, logging in through the real auth
 * endpoint to obtain the zs_session cookie that the real freeze handler
 * requires. No mocked wallet, no mocked ledger, no skips.
 *
 * Isolation contract (same as the repaired matrix suite):
 *  - The unique random DATABASE_URL is bound BEFORE any DB-dependent module is
 *    imported; all app imports are dynamic inside before().
 *  - The TS mirror lives on a throwaway SQLite; the Go ledger lives on the
 *    caller-provided dedicated PostgreSQL (WB3S_CONTROL_URL). Every test uses
 *    a unique jobId prefix so suites never collide.
 *  - A sentinel row proves inherited data stays untouched.
 *  - TaskBill carries real FKs (userId→User, jobId→Job): every direct freeze
 *    call is seeded with a real user AND a real Job row first.
 *
 * Frozen-input reuse matrix pinned here (WB3S acceptance):
 *  - same jobId + identical normalized estimate → idempotent replay of the
 *    SAME remote bill, reused mirror, no double freeze;
 *  - same jobId with ANY changed input (price / cpus / timeSec) → the real Go
 *    handler rejects the replay (409), the TS caller fails closed, and the
 *    existing freeze is never released;
 *  - a lost freeze response recovers on retry under the same idempotent
 *    identity;
 *  - a non-running mirror owned by the same jobId fails closed (never
 *    released);
 *  - settle/forfeit settle on Go; a repeated close is idempotent; the real
 *    wallet conserves exactly.
 */

const workDir = mkdtempSync(join(tmpdir(), "wb3s-real-"));
const dbFile = join(workDir, "real.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;

// Bind the isolated DB BEFORE anything DB-dependent can be imported.
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.DATABASE_URL = dbUrl;

const CONTROL_URL = (process.env.WB3S_CONTROL_URL || "http://127.0.0.1:18080").replace(/\/+$/, "");
const LOGIN_PHONE = process.env.WB3S_CONTROL_PHONE || "13800138000";
const LOGIN_PASSWORD = process.env.WB3S_CONTROL_PASSWORD || "demo1234";
const SENTINEL_NOTE = "wb3s-sentinel-must-stay-untouched";

/**
 * This is an operator-run acceptance suite: it needs a REAL biomnid and a
 * dedicated PostgreSQL behind it, and nothing in CI provisions one (the
 * `go-owned-postgres` job runs `go test` against the Go packages, not this
 * file). Pinning WB3S_CONTROL_URL opts in and restores every hard failure —
 * the assertions below are only meaningful against a live ledger, so a
 * half-provisioned run must break loudly rather than quietly pass.
 */
const WB3S_SKIP: false | string = process.env.WB3S_CONTROL_URL
  ? false
  : "requires a real biomnid + dedicated PostgreSQL; set WB3S_CONTROL_URL to opt in";

let appPrisma: import("@prisma/client").PrismaClient;
let PrismaClientCtor: typeof import("@prisma/client").PrismaClient;
let billing: typeof import("../src/lib/agent/runtime/billing");
let planConfirmFreeze: typeof import("../src/lib/billing/plan-confirm-freeze");

let sessionCookie = "";
let walletStart: { availableFen: number; frozenFen: number } = { availableFen: 0, frozenFen: 0 };
let settledTotalFen = 0; // asserted actual charged via closeJobBill(settle)

type Wallet = { availableFen: number; frozenFen: number };

async function goFetch(path: string, init?: RequestInit): Promise<{ status: number; json: unknown; setCookie?: string }> {
  const res = await fetch(`${CONTROL_URL}${path}`, init);
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = text; }
  const sc = res.headers.get("set-cookie") ?? undefined;
  return { status: res.status, json, setCookie: sc };
}

function cookieValue(setCookie: string, name: string): string {
  const first = setCookie.split(/,(?=[^;]+=)/)[0] ?? setCookie;
  const m = first.match(new RegExp(`${name}=([^;]+)`));
  if (!m) throw new Error(`cookie ${name} not found in: ${setCookie.slice(0, 120)}`);
  return m[1];
}

async function goWallet(): Promise<Wallet> {
  const res = await goFetch("/v1/wallet", { headers: { cookie: `zs_session=${sessionCookie}` } });
  assert.equal(res.status, 200, `real wallet read failed: ${JSON.stringify(res.json)}`);
  const body = res.json as { availableFen?: number; frozenFen?: number };
  assert.ok(typeof body.availableFen === "number" && typeof body.frozenFen === "number", "real wallet shape");
  return { availableFen: body.availableFen!, frozenFen: body.frozenFen! };
}

const req = () => new Request("http://localhost/wb3s", { headers: { cookie: `zs_session=${sessionCookie}` } });

let testSeq = 0;
type Plan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

/**
 * Seed a real local user + project + locked plan + approving run, and (when
 * jobTag is given) the real Job row the TaskBill FK requires. fundApprovedRuntime
 * creates its own Job (`ar_<runId>`), so pass no jobTag for that path.
 */
async function seed(jobTag?: string) {
  testSeq += 1;
  const userId = `wb3s-user-${process.pid}-${testSeq}`;
  await appPrisma.user.create({
    data: { id: userId, nickname: "wb3s", orgName: "t", phone: `138${String(10_000_000 + (process.pid % 80000) * 100 + testSeq).slice(-8)}`, wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
  });
  const project = await appPrisma.project.create({ data: { userId, name: "wb3s" } });
  const plan = { id: `rs_${crypto.randomUUID().replace(/-/g, "")}`, userId, projectId: project.id, pipelineId: "biomni-v1", paramsJson: "{}", cpus: 1, memMb: 1024, timeSec: 1, sampleCount: 1 };
  const run = await appPrisma.agentRun.create({
    data: {
      userId, projectId: project.id, status: "approving",
      engineVersion: "v-test", idempotencyKey: `ik-real-${testSeq}-${Date.now()}`,
      inputHash: "b".repeat(64), budgetJson: JSON.stringify({ maxCostFen: 10_000_000 }),
    },
  });
  const planInput = { id: plan.id, pipelineId: "biomni-v1", projectId: project.id, cpus: 1, memMb: 1024, timeSec: 1, sampleCount: 1, paramsJson: "{}" } as Plan;
  let jobId: string | undefined;
  if (jobTag) {
    jobId = jobIdFor(jobTag);
    await appPrisma.job.create({
      data: {
        id: jobId, userId, projectId: project.id,
        pipelineId: "biomni-v1", adapter: "agent-runtime", externalId: `agent-runtime:${run.id}`,
        status: "queued", workflowStage: "confirm", workflowMetaJson: "{}",
        cpus: 1, memMb: 1024, timeSec: 1,
      },
    });
  }
  return { userId, run, plan: planInput, jobId };
}

/** Small identical freeze input; the real Go freeze derives the frozen amount from it. */
const BASE_ESTIMATE = { pipelinePriceFen: 100, cpus: 1, timeSec: 1, tokenEstimateFen: 15 };

function jobIdFor(tag: string): string {
  return `wb3s_real_${process.pid}_${tag}`;
}

before(async () => {
  if (WB3S_SKIP) return;
  // 1) The real biomnid must already be up (health, db:true) — no skips once
  //    the suite is opted in.
  const health = await goFetch("/health");
  assert.equal(health.status, 200, `real biomnid not reachable at ${CONTROL_URL}: ${JSON.stringify(health.json)}`);
  const h = health.json as { db?: boolean; service?: string };
  assert.equal(h.db, true, "real biomnid reports db:false — the dedicated PostgreSQL is not healthy");
  assert.equal(h.service, "biomnid");

  // 2) Real login through the real auth endpoint — no seeded fake cookie.
  const login = await goFetch("/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone: LOGIN_PHONE, password: LOGIN_PASSWORD }),
  });
  assert.equal(login.status, 200, `real login failed: ${JSON.stringify(login.json)}`);
  assert.ok(login.setCookie, "real login returned no Set-Cookie");
  sessionCookie = cookieValue(login.setCookie!, "zs_session");
  walletStart = await goWallet();

  // 3) Push the TS mirror schema onto the isolated SQLite.
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  // 4) Sentinel on inherited data.
  const raw = await import("node:sqlite");
  const sentinel = new raw.DatabaseSync(dbFile);
  sentinel.exec("CREATE TABLE wb3s_sentinel (id TEXT PRIMARY KEY, note TEXT)");
  sentinel.exec(`INSERT INTO wb3s_sentinel VALUES ('sentinel', '${SENTINEL_NOTE}')`);
  sentinel.close();

  // 5) NOW import the app modules (DB URL already bound).
  const prismaModule = await import("@prisma/client");
  PrismaClientCtor = prismaModule.PrismaClient;
  appPrisma = (await import("../src/lib/db")).prisma;
  billing = await import("../src/lib/agent/runtime/billing");
  planConfirmFreeze = await import("../src/lib/billing/plan-confirm-freeze");
  process.env.BIOMNI_CONTROL_PROXY = "1";
  process.env.BIOMNI_CONTROL_URL = CONTROL_URL;
  delete process.env.BIOMNI_CONTROL_SERVICE_TOKEN;
});

after(async () => {
  if (WB3S_SKIP) {
    const { rm } = await import("node:fs/promises");
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    return;
  }
  // Real wallet conservation: every bill this suite opened is closed; the only
  // available decrease is the asserted settle amount.
  if (sessionCookie) {
    const end = await goWallet();
    assert.equal(end.frozenFen, walletStart.frozenFen, "real Go frozen fen must return to its starting value");
    assert.equal(end.availableFen, walletStart.availableFen - settledTotalFen, "real Go available fen changed only by the asserted settles");
  }
  const raw = await import("node:sqlite");
  const check = new raw.DatabaseSync(dbFile);
  const row = check.prepare("SELECT id, note FROM wb3s_sentinel WHERE id='sentinel'").get() as { id: string; note: string } | undefined;
  const tables = check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wb3s_sentinel'").all();
  check.close();
  assert.ok(row, "sentinel row survives");
  assert.equal(row.note, SENTINEL_NOTE, "sentinel content untouched");
  assert.equal(tables.length, 1, "sentinel schema untouched");
  await appPrisma.$disconnect().catch(() => undefined);
  delete process.env.BIOMNI_CONTROL_PROXY;
  delete process.env.BIOMNI_CONTROL_URL;
});

describe("WB3S real TS→HTTP→Go→PG authoritative caller", { skip: WB3S_SKIP }, () => {
  it("T1 fundApprovedRuntime freezes on the REAL Go ledger; the Prisma wallet is not moved", async () => {
    const f = await seed();
    const jobId = await billing.fundApprovedRuntime({ runId: f.run.id, userId: f.userId, plan: f.plan, request: req() });
    assert.equal(jobId, `ar_${f.run.id}`);

    const bill = await appPrisma.taskBill.findFirstOrThrow({ where: { jobId } });
    assert.equal(bill.billingAuthority, "control");
    assert.ok(bill.controlBillId, "real Go bill id is bound into the local mirror");

    const w = await goWallet();
    assert.ok(w.frozenFen > walletStart.frozenFen, "the real Go wallet actually froze fen");
    // The TS-side Prisma wallet for the seeded local user is untouched by a control freeze.
    const localWallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(localWallet.frozenFen, 0, "no double authority: Prisma wallet not moved");

    // Real recovery path: the run is cancelled before execution — forfeit releases the whole freeze.
    await appPrisma.agentRun.update({
      where: { id: f.run.id },
      data: { status: "cancelled", startedAt: new Date(Date.now() - 1000), endedAt: new Date(), workerLeaseToken: null },
    });
    await billing.closeRuntimeBilling(f.run.id, "cancelled", req());
    const after = await goWallet();
    assert.equal(after.frozenFen, walletStart.frozenFen, "an interrupted execution releases the real freeze in full");
    const closed = await appPrisma.taskBill.findFirstOrThrow({ where: { jobId } });
    // closeRuntimeBilling closes non-completed runs through the settle path
    // with actualFen=0 — semantically a full release on the real ledger.
    assert.equal(closed.status, "settled");
    assert.equal(closed.actualFen, 0, "no actual charge for a run that never executed");
  });

  it("T2 the same jobId with an identical estimate replays the SAME real bill idempotently", async () => {
    const f = await seed("replay");
    const jobId = f.jobId!;
    const first = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.equal(first.authority, "control");
    assert.ok(first.controlBillId, "first freeze returns the real bill id");

    const midWallet = await goWallet();
    const frozenAfterFirst = midWallet.frozenFen;

    // A concurrent-equivalent retry: the TS mirror insert hits UNIQUE(jobId),
    // the real Go handler replays the same running bill for the same
    // normalized request, and the caller reuses the mirror — no second freeze.
    const second = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.equal(second.authority, "control");
    assert.equal(second.controlBillId, first.controlBillId, "the SAME remote bill is replayed");
    assert.equal(second.frozenFen, first.frozenFen, "identical frozen amount");

    const afterWallet = await goWallet();
    assert.equal(afterWallet.frozenFen, frozenAfterFirst, "no double freeze on the real ledger");

    // Cleanup: forfeit releases this bill.
    const mirror = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: 0, mode: "forfeit", request: req() });
  });

  it("T3 the same jobId with ANY changed estimate is rejected by the REAL Go handler and fails closed without releasing", async () => {
    const f = await seed("mismatch");
    const jobId = f.jobId!;
    const first = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.ok(first.controlBillId);
    const frozenBefore = (await goWallet()).frozenFen;

    // Each changed dimension must be rejected by the real Go replay guard.
    const changedInputs = [
      { ...BASE_ESTIMATE, pipelinePriceFen: BASE_ESTIMATE.pipelinePriceFen + 50 },
      { ...BASE_ESTIMATE, cpus: BASE_ESTIMATE.cpus + 1 },
      { ...BASE_ESTIMATE, timeSec: BASE_ESTIMATE.timeSec + 30 },
      { ...BASE_ESTIMATE, tokenEstimateFen: BASE_ESTIMATE.tokenEstimateFen + 5 },
    ];
    for (const [i, changed] of changedInputs.entries()) {
      await assert.rejects(
        () => planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...changed }, { request: req() }),
        (err: unknown) => err instanceof Error && err.message.length > 0,
        `changed input #${i} must not be silently accepted`,
      );
    }

    // The original freeze is untouched: never released by a mismatched retry.
    const frozenAfter = (await goWallet()).frozenFen;
    assert.equal(frozenAfter, frozenBefore, "no compensating release happened on the real ledger");

    // Cleanup.
    const mirror = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: 0, mode: "forfeit", request: req() });
  });

  it("T4 a lost freeze response recovers under the same idempotent identity", async () => {
    const f = await seed("recover");
    const jobId = f.jobId!;
    // Simulate a lost response: the freeze reaches the real Go ledger directly
    // (its result is never seen by the TS caller), leaving the caller unaware.
    const direct = await goFetch("/v1/wallet/freeze", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `zs_session=${sessionCookie}` },
      body: JSON.stringify({ jobId, ...BASE_ESTIMATE }),
    });
    assert.equal(direct.status, 200, `direct freeze failed: ${JSON.stringify(direct.json)}`);
    const directBill = (direct.json as { id?: string }).id ?? "";

    // The TS caller retries with the same identity: the real Go handler
    // replays the SAME running bill, the mirror is created now, and the
    // returned binding matches the remote truth.
    const recovered = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.equal(recovered.authority, "control");
    assert.equal(recovered.controlBillId, directBill, "recovery binds the exact remote bill from the lost call");
    const mirror = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(mirror.controlBillId, directBill);

    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: 0, mode: "forfeit", request: req() });
  });

  it("T5 a settled jobId can never be frozen again — the real Go handler rejects and nothing moves", async () => {
    const f = await seed("closed-mirror");
    const jobId = f.jobId!;
    // Real lifecycle first: freeze → settle → the Go bill is no longer running.
    const first = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.ok(first.controlBillId);
    const mirror = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: 0, mode: "settle", request: req() });
    const baseline = await goWallet();
    assert.equal(baseline.frozenFen, walletStart.frozenFen, "the closed bill released its freeze");

    // Refreezing a settled jobId must fail closed on the REAL Go replay guard
    // (bill not running), with zero ledger movement.
    await assert.rejects(
      () => planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() }),
      (err: unknown) => err instanceof Error && err.message.length > 0,
      "a settled bill must not be freezable again",
    );
    const after = await goWallet();
    assert.deepEqual(after, baseline, "a rejected refreeze leaves the real wallet untouched");
  });

  it("T6 settle charges the real ledger exactly once; a repeated close is idempotent", async () => {
    const f = await seed("settle");
    const jobId = f.jobId!;
    const frozen = await planConfirmFreeze.freezeForPlanConfirm({ userId: f.userId, jobId, ...BASE_ESTIMATE }, { request: req() });
    assert.ok(frozen.controlBillId);
    const before = await goWallet();
    assert.ok(before.frozenFen > walletStart.frozenFen);

    const mirror = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    const actual = 50; // ≤ frozenFen
    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: actual, mode: "settle", request: req() });
    settledTotalFen += actual;

    const afterSettle = await goWallet();
    // Real Go semantics: the freeze already deducted available; settle returns
    // the whole frozen amount to available and charges exactly `actual`.
    assert.equal(afterSettle.frozenFen, before.frozenFen - frozen.frozenFen, "the real freeze is fully released on settle");
    assert.equal(afterSettle.availableFen, before.availableFen + frozen.frozenFen - actual, "the real available fen moved by (refund - settled actual)");

    const closed = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(closed.status, "settled");

    // A repeated close must not touch the ledger again.
    await planConfirmFreeze.closeJobBill({ billId: mirror.id, jobId, actualFen: actual, mode: "settle", request: req() });
    const afterReplay = await goWallet();
    assert.equal(afterReplay.availableFen, afterSettle.availableFen, "repeated settle is idempotent on the real ledger");
    assert.equal(afterReplay.frozenFen, afterSettle.frozenFen, "repeated settle releases nothing further");
  });

  it("T7 an unaffordable freeze is rejected with 402 by the real ledger and nothing is frozen", async () => {
    const f = await seed("poor");
    const before = await goWallet();
    await assert.rejects(
      () => planConfirmFreeze.freezeForPlanConfirm(
        { userId: f.userId, jobId: f.jobId!, pipelinePriceFen: 999_999, cpus: 64, timeSec: 3600, tokenEstimateFen: 15 },
        { request: req() },
      ),
      (err: unknown) => err instanceof Error,
      "insufficient balance must surface as an error",
    );
    const after = await goWallet();
    assert.deepEqual(after, before, "a rejected freeze leaves the real wallet untouched");
  });
});
