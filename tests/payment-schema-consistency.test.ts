import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

/**
 * The payment readiness gate compares the live SQLite schema byte-for-byte
 * against `src/lib/payments/migration-ddl.json`. The migration script carries
 * its own copy of the same DDL. If the two drift, every environment that runs
 * the migration fails the gate and *all* payment orders answer 503.
 *
 * This test applies the real migration and then runs the real readiness gate,
 * so a drift fails here instead of in production.
 */
const dir = mkdtempSync(join(tmpdir(), "biogenius-payment-schema-"));
const file = join(dir, "schema.db");

before(() => {
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  const sqlite = new DatabaseSync(file);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "ignore" },
  );
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("payment schema contract", () => {
  it("accepts the schema produced by the reviewed payment migration", async () => {
    const { migratePaymentOrders } = await import("../scripts/payment-migration.mjs");
    const db = new DatabaseSync(file);
    try {
      migratePaymentOrders(db);
    } finally {
      db.close();
    }
    const prisma = new PrismaClient();
    try {
      const { assertPaymentSchemaReady } = await import("../src/lib/payments/payment-readiness");
      await assertPaymentSchemaReady(prisma);
    } finally {
      await prisma.$disconnect();
    }
  });
});

describe("control order schema contract", () => {
  it("accepts the schema produced by the reviewed control-order migration", async () => {
    const { migrateControlOrders } = await import("../scripts/control-order-migration.mjs");
    const db = new DatabaseSync(file);
    try {
      migrateControlOrders(db);
    } finally {
      db.close();
    }
    const prisma = new PrismaClient();
    try {
      const { assertControlOrderReady } = await import("../src/lib/payments/control-order-readiness");
      await assertControlOrderReady(prisma);
    } finally {
      await prisma.$disconnect();
    }
  });
});
