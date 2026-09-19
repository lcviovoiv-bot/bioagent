import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { createAdminSession, hashPassword, OPS_COOKIE } from "../src/lib/auth";
import { GET as getOps } from "../src/app/api/ops/route";
import { GET as listInvoices } from "../src/app/api/ops/invoices/route";
import { GET as listLedgers } from "../src/app/api/ops/ledgers/route";
import { GET as listJobs } from "../src/app/api/ops/jobs/route";

const dbUrl = "file:./ops-overview.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/ops-overview.db", { force: true }).catch(() => undefined);
  await rm("prisma/ops-overview.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/ops-overview.db").catch(() => undefined);
});

describe("ops overview counts + list APIs", () => {
  it("GET /api/ops returns counts only (no dense lists)", async () => {
    const prisma = new PrismaClient();
    const admin = await prisma.adminUser.create({
      data: {
        username: `ops-ov-${Date.now()}`,
        passwordHash: hashPassword("admin123"),
        role: "super",
      },
    });
    const token = await createAdminSession(admin.id);
    const headers = { cookie: `${OPS_COOKIE}=${token}` };

    const user = await prisma.user.create({
      data: {
        id: `ov-${Date.now()}`,
        nickname: "ov",
        orgName: "lab",
        phone: "13900008801",
        wallet: { create: { availableFen: 10000, frozenFen: 0 } },
      },
    });
    await prisma.walletLedger.create({
      data: {
        userId: user.id,
        kind: "recharge",
        amountFen: 10000,
        availableAfterFen: 10000,
        frozenAfterFen: 0,
        note: "seed",
      },
    });
    await prisma.invoiceRequest.create({
      data: {
        userId: user.id,
        amountFen: 1000,
        status: "pending",
        invoiceType: "vat_normal",
        titleSnapshot: "测试单位",
        taxIdSnapshot: "91110000MA01TEST01",
        emailSnapshot: "a@b.c",
      },
    });

    const res = await getOps(new Request("http://localhost/api/ops", { headers }));
    assert.equal(res.status, 200);
    const json = (await res.json()) as Record<string, unknown>;
    assert.ok(json.counts && typeof json.counts === "object");
    const counts = json.counts as Record<string, number>;
    assert.ok(counts.customers >= 1);
    assert.ok(counts.invoiceRequests >= 1);
    assert.ok(counts.invoicePending >= 1);
    assert.ok(counts.ledgers >= 1);
    assert.equal(json.invoiceRequests, undefined);
    assert.equal(json.ledgers, undefined);
    assert.equal(json.jobs, undefined);
    assert.equal(json.pipelines, undefined);

    const inv = await listInvoices(
      new Request("http://localhost/api/ops/invoices?status=pending", { headers }),
    );
    assert.equal(inv.status, 200);
    const invJson = await inv.json();
    assert.ok(invJson.total >= 1);
    assert.ok(Array.isArray(invJson.requests));

    const led = await listLedgers(
      new Request("http://localhost/api/ops/ledgers?kind=recharge", { headers }),
    );
    assert.equal(led.status, 200);
    const ledJson = await led.json();
    assert.ok(ledJson.total >= 1);

    const jobs = await listJobs(new Request("http://localhost/api/ops/jobs", { headers }));
    assert.equal(jobs.status, 200);

    await prisma.$disconnect();
  });
});
