import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { estimateFrozenFen, FEN_PER_CORE_HOUR } from "../src/lib/money";
import { accruedFen } from "../src/lib/billing/watchdog";

const dbUrl = "file:./test.db";
process.env.DATABASE_URL = dbUrl;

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

describe("estimateFrozenFen", () => {
  it("uses integer fen and includes pipeline price + buffer", () => {
    const fen = estimateFrozenFen({ pipelinePriceFen: 600, cpus: 16, timeSec: 1800, tokenEstimateFen: 15 });
    assert.ok(Number.isInteger(fen));
    assert.ok(fen > 600);
    const raw = Math.ceil((16 * 1800 * FEN_PER_CORE_HOUR) / 3600);
    assert.ok(fen >= raw + 600 + 15);
  });
});

describe("wallet freeze / forfeit never zeros leftover", () => {
  it("rejects insufficient balance and keeps available", async () => {
    const { freezeForJob, InsufficientBalanceError } = await import("../src/lib/billing/wallet");
    const prisma = new PrismaClient();
    const uid = "u-poor";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "poor",
        orgName: "x",
        phone: "13900000001",
        wallet: { create: { availableFen: 10, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    await prisma.job.create({
      data: {
        id: "job-poor",
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
      },
    });
    await assert.rejects(
      () =>
        freezeForJob({
          userId: uid,
          jobId: "job-poor",
          pipelinePriceFen: 40,
          cpus: 1,
          timeSec: 120,
        }),
      (e: unknown) => e instanceof InsufficientBalanceError,
    );
    const w = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(w.availableFen, 10);
    assert.equal(w.frozenFen, 0);
    await prisma.$disconnect();
  });

  it("forfeit settles accrued and does not set available to 0", async () => {
    const { freezeForJob, forfeitBill } = await import("../src/lib/billing/wallet");
    const prisma = new PrismaClient();
    const uid = "u-rich";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "rich",
        orgName: "x",
        phone: "13900000002",
        wallet: { create: { availableFen: 5000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p2" } });
    await prisma.job.create({
      data: {
        id: "job-rich",
        userId: uid,
        projectId: project.id,
        pipelineId: "bulk-rnaseq-v1",
        cpus: 4,
        memMb: 1024,
        timeSec: 600,
      },
    });
    const { bill, wallet } = await freezeForJob({
      userId: uid,
      jobId: "job-rich",
      pipelinePriceFen: 600,
      cpus: 4,
      timeSec: 600,
    });
    assert.ok(wallet.frozenFen > 0);
    assert.ok(wallet.availableFen < 5000);
    const availableBeforeForfeit = wallet.availableFen;
    const { wallet: after } = await forfeitBill({ billId: bill.id, actualFen: 50 });
    assert.notEqual(after.availableFen, 0);
    assert.ok(after.availableFen >= availableBeforeForfeit);
    assert.equal(after.frozenFen, 0);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid } });
    assert.ok(ledgers.some((l) => l.kind === "freeze"));
    assert.ok(ledgers.some((l) => l.kind === "forfeit"));
    await prisma.$disconnect();
  });
});

describe("watchdog accrued", () => {
  it("uses forceAccruedFen override for tests", () => {
    const n = accruedFen({ cpus: 4, elapsedSec: 10, tokenFen: 2, forceAccruedFen: 9999 });
    assert.equal(n, 10001);
  });
});

describe("confirmAndSubmit is idempotent", () => {
  it("double confirm freezes once and returns the same job", async () => {
    process.env.HPC_ADAPTER = "mock";
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const prisma = new PrismaClient();
    const uid = "u-confirm";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "c",
        orgName: "x",
        phone: "13900000009",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      sampleCount: 1,
    });
    const first = await confirmAndSubmit(plan.id, uid);
    const second = await confirmAndSubmit(plan.id, uid);
    assert.equal(first.id, second.id);
    const bills = await prisma.taskBill.findMany({ where: { userId: uid } });
    assert.equal(bills.length, 1);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "freeze" } });
    assert.equal(ledgers.length, 1);
    const fresh = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(fresh.status, "confirmed");
    await prisma.$disconnect();
  });
});
