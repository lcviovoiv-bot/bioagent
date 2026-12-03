import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * The wallet's freeze must always equal the sum of the open bills that own it.
 *
 * This is the accounting invariant the deleted plan/confirm suites used to guard
 * as a side effect of their flows. It does not need a submission path: a bill
 * and a wallet are the whole state, so it is asserted directly here.
 */
const dir = mkdtempSync(join(tmpdir(), "freeze-invariant-"));
const dbUrl = `file:${join(dir, "freeze.db").replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

let prisma: typeof import("../src/lib/db").prisma;
let drifts: typeof import("../src/lib/billing/freeze-invariant").walletFreezeDrifts;
let releaseOrphans: typeof import("../src/lib/billing/freeze-invariant").releaseOrphanFreezes;

before(async () => {
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ walletFreezeDrifts: drifts, releaseOrphanFreezes: releaseOrphans } = await import("../src/lib/billing/freeze-invariant"));
});

after(async () => {
  await prisma?.$disconnect();
  await rm(dir, { recursive: true, force: true });
});

async function seedUser(tag: string, availableFen: number, frozenFen: number) {
  const id = `u-${tag}`;
  await prisma.user.create({
    data: { id, nickname: id, orgName: "x", phone: `1390000${tag}`, wallet: { create: { availableFen, frozenFen } } },
  });
  const project = await prisma.project.create({ data: { userId: id, name: "p" } });
  return { id, projectId: project.id };
}

async function seedBill(input: {
  userId: string;
  projectId: string;
  frozenFen: number;
  status?: string;
  billingAuthority?: string;
}) {
  const job = await prisma.job.create({
    data: {
      userId: input.userId,
      projectId: input.projectId,
      pipelineId: "plot-agent-v1",
      adapter: "mock",
      cpus: 1,
      memMb: 1024,
      timeSec: 60,
    },
  });
  return prisma.taskBill.create({
    data: {
      userId: input.userId,
      jobId: job.id,
      estimateFen: input.frozenFen,
      frozenFen: input.frozenFen,
      status: input.status ?? "running",
      billingAuthority: input.billingAuthority ?? "local",
    },
  });
}

describe("wallet freeze invariant", () => {
  it("holds when the wallet freeze equals the open local bills", async () => {
    const u = await seedUser("hold01", 9000, 1000);
    await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 1000 });
    assert.deepEqual((await drifts()).filter((row) => row.userId === u.id), []);
  });

  it("does not count control-plane bills, whose freeze lives in Go", async () => {
    const u = await seedUser("ctrl01", 9000, 1000);
    await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 1000 });
    await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 400, billingAuthority: "control" });
    assert.deepEqual((await drifts()).filter((row) => row.userId === u.id), [], "a Go mirror must not look like an open local freeze");
  });

  it("reports an orphan when frozen balance has no open bill behind it", async () => {
    const u = await seedUser("orph01", 8000, 2000);
    const bill = await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 2000 });
    // Closed without releasing the freeze: exactly the drift this must catch.
    await prisma.taskBill.update({ where: { id: bill.id }, data: { status: "settled" } });
    const [drift] = (await drifts()).filter((row) => row.userId === u.id);
    assert.equal(drift.orphanFen, 2000);
    assert.equal(drift.shortfallFen, 0);
  });

  it("reports a shortfall when an open bill exceeds the frozen balance", async () => {
    const u = await seedUser("shrt01", 8000, 500);
    await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 1200 });
    const [drift] = (await drifts()).filter((row) => row.userId === u.id);
    assert.equal(drift.shortfallFen, 700);
    assert.equal(drift.orphanFen, 0);
  });

  it("releases only the orphan part, credits the wallet, and leaves the ledger entry", async () => {
    const u = await seedUser("rel01", 7000, 2500);
    await seedBill({ userId: u.id, projectId: u.projectId, frozenFen: 1000 });
    const { released } = await releaseOrphans();
    assert.ok(released.some((row) => row.userId === u.id && row.releasedFen === 1500));
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: u.id } });
    assert.equal(wallet.frozenFen, 1000, "the open bill keeps its freeze");
    assert.equal(wallet.availableFen, 8500);
    const ledger = await prisma.walletLedger.findFirstOrThrow({ where: { userId: u.id, kind: "release" } });
    assert.equal(ledger.amountFen, 1500);
    assert.deepEqual((await drifts()).filter((row) => row.userId === u.id), []);
  });
});
