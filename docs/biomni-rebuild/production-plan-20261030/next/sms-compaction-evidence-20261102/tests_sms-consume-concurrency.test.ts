import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";

const root = mkdtempSync(join(tmpdir(), "sms-consume-race-"));
const dbFile = join(root, "challenge.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
let prisma: PrismaClient;
let consume: typeof import("../src/lib/sms").consumeSmsCode;
let hash: typeof import("../src/lib/sms").hashSmsCode;
let SmsError: typeof import("../src/lib/sms").SmsError;
let barrier: { remaining: number; wait: Promise<void>; release: () => void } | undefined;
let afterRead: (() => Promise<void>) | undefined;
let afterUpdate: ((result: unknown) => Promise<void>) | undefined;
let hits = 0;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  const { PrismaClient } = await import("@prisma/client");
  prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  prisma.$use(async (params, next) => {
    const result = await next(params);
    // Both contenders have completed the real SQLite SELECT before either
    // continues to the real database update. No result is mocked.
    const active = barrier;
    if (active && params.model === "SmsChallenge" && params.action === "findFirst") {
      hits++;
      active.remaining--;
      if (active.remaining === 0) { barrier = undefined; active.release(); }
      await active.wait;
    }
    if (afterRead && params.model === "SmsChallenge" && params.action === "findFirst") {
      const hook = afterRead;
      afterRead = undefined;
      await hook();
    }
    if (afterUpdate && params.model === "SmsChallenge" && params.action === "updateMany") {
      const hook = afterUpdate;
      afterUpdate = undefined;
      await hook(result);
    }
    return result;
  });
  (globalThis as typeof globalThis & { prisma?: PrismaClient }).prisma = prisma;
  ({ consumeSmsCode: consume, hashSmsCode: hash, SmsError } = await import("../src/lib/sms"));
  const locations = await prisma.$queryRawUnsafe<Array<{ file: string }>>("PRAGMA database_list");
  assert.equal(resolve(locations[0].file), resolve(dbFile));
});

after(async () => { await prisma?.$disconnect(); });

function gateReads() {
  let release!: () => void;
  const wait = new Promise<void>((done) => { release = done; });
  barrier = { remaining: 2, wait, release };
  hits = 0;
}

async function seed(phone: string, overrides: { id?: string; code?: string; createdAt?: Date; expiresAt?: Date; consumedAt?: Date; attempts?: number } = {}) {
  return prisma.smsChallenge.create({ data: {
    phone, purpose: "login", codeHash: hash(phone, "login", overrides.code ?? "123456"),
    ...(overrides.id ? { id: overrides.id } : {}),
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60_000),
    ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    ...(overrides.consumedAt ? { consumedAt: overrides.consumedAt } : {}),
    attempts: overrides.attempts ?? 0,
  } });
}

test("two simultaneous consumers that read the same challenge cannot both succeed", { timeout: 20000 }, async () => {
  const phone = "13900008301";
  const row = await seed(phone);
  gateReads();
  const results = await Promise.allSettled([
    consume({ phone, purpose: "login", code: "123456" }),
    consume({ phone, purpose: "login", code: "123456" }),
  ]);
  assert.equal(hits, 2, "both real reads must occur before either update");
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const result of results) if (result.status === "rejected") assert.ok(result.reason instanceof SmsError, "a database error is not a safe conflict response");
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
  assert.ok(stored.consumedAt);
  assert.equal(stored.attempts, 1);
});

test("a consumed newer code never revives the older challenge", async () => {
  const phone = "13900008302";
  const old = await seed(phone, { code: "111111", createdAt: new Date(Date.now() - 3000) });
  await seed(phone, { code: "222222", createdAt: new Date(Date.now() - 1000), consumedAt: new Date() });
  await assert.rejects(consume({ phone, purpose: "login", code: "111111" }));
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: old.id } });
  assert.equal(stored.consumedAt, null);
  assert.equal(stored.attempts, 0);
});

test("equal creation timestamps use a stable id tie-breaker", async () => {
  const phone = "13900008309";
  const createdAt = new Date(Date.now() - 1000);
  await seed(phone, { id: "challenge-tie-a", code: "111111", createdAt });
  await seed(phone, { id: "challenge-tie-b", code: "222222", createdAt });
  await assert.rejects(consume({ phone, purpose: "login", code: "111111" }));
  await consume({ phone, purpose: "login", code: "222222" });
  await assert.rejects(consume({ phone, purpose: "login", code: "111111" }));
});

test("expired, consumed and attempt-exhausted challenges cannot be consumed", async () => {
  const fixtures = [
    { phone: "13900008303", overrides: { expiresAt: new Date(0) } },
    { phone: "13900008304", overrides: { consumedAt: new Date() } },
    { phone: "13900008305", overrides: { attempts: 5 } },
  ];
  for (const { phone, overrides } of fixtures) {
    const row = await seed(phone, overrides);
    await assert.rejects(consume({ phone, purpose: "login", code: "123456" }));
    const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(stored.attempts, overrides.attempts ?? 0);
  }
});

test("a challenge superseded between the read and write cannot be consumed", async () => {
  const phone = "13900008307";
  const old = await seed(phone, { code: "111111", createdAt: new Date(Date.now() - 3000) });
  afterRead = async () => { await seed(phone, { code: "222222", createdAt: new Date(Date.now() - 1000) }); };
  await assert.rejects(consume({ phone, purpose: "login", code: "111111" }));
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: old.id } });
  assert.equal(stored.consumedAt, null);
  assert.equal(stored.attempts, 0, "superseded mutation is rolled back");
  await consume({ phone, purpose: "login", code: "222222" });
  await assert.rejects(consume({ phone, purpose: "login", code: "111111" }));
});

test("a challenge expired after the read cannot be consumed", async () => {
  const phone = "13900008308";
  const row = await seed(phone);
  afterRead = async () => { await prisma.smsChallenge.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } }); };
  await assert.rejects(consume({ phone, purpose: "login", code: "123456" }));
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(stored.consumedAt, null);
  assert.equal(stored.attempts, 0);
});

test("expiry while the write lock is held rolls back the attempt", { timeout: 20000 }, async () => {
  const phone = "13900008311";
  const expiresAt = new Date(Date.now() + 3000);
  const row = await seed(phone, { expiresAt });
  let updated = false;
  afterUpdate = async (result) => {
    updated = (result as { count: number }).count === 1;
    await new Promise((done) => setTimeout(done, Math.max(0, expiresAt.getTime() - Date.now() + 50)));
  };
  await assert.rejects(consume({ phone, purpose: "login", code: "123456" }), SmsError);
  assert.equal(updated, true, "the guarded update must happen before expiry");
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(stored.consumedAt, null);
  assert.equal(stored.attempts, 0);
});

test("simultaneous incorrect attempts cannot exceed the limit", { timeout: 20000 }, async () => {
  const phone = "13900008306";
  const row = await seed(phone, { attempts: 4 });
  gateReads();
  const results = await Promise.allSettled([
    consume({ phone, purpose: "login", code: "000000" }),
    consume({ phone, purpose: "login", code: "000000" }),
  ]);
  assert.equal(hits, 2);
  assert.ok(results.every((r) => r.status === "rejected"));
  for (const result of results) if (result.status === "rejected") assert.ok(result.reason instanceof SmsError);
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(stored.attempts, 5);
  assert.equal(stored.consumedAt, null);
  await assert.rejects(consume({ phone, purpose: "login", code: "123456" }));
});

test("the last available attempt is shared by a wrong and a correct code", { timeout: 20000 }, async () => {
  const phone = "13900008310";
  const row = await seed(phone, { attempts: 4 });
  gateReads();
  const results = await Promise.allSettled([
    consume({ phone, purpose: "login", code: "000000" }),
    consume({ phone, purpose: "login", code: "123456" }),
  ]);
  assert.equal(hits, 2);
  const stored = await prisma.smsChallenge.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(stored.attempts, 5);
  const successes = results.filter((r) => r.status === "fulfilled").length;
  assert.ok(successes <= 1);
  for (const result of results) if (result.status === "rejected") assert.ok(result.reason instanceof SmsError);
  assert.equal(Boolean(stored.consumedAt), successes === 1);
});
