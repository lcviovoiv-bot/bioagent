import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(join(tmpdir(), "atlas-access-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "";
process.env.AUTH_SECRET = "";
process.env.VERCEL = "0";
process.env.VERCEL_ENV = "";
let db: typeof import("../src/lib/db").prisma;
let get: typeof import("../src/app/api/atlas/[appId]/route").GET;
let token: string;

before(async () => {
  const raw = new DatabaseSync(join(root, "test.db"));
  raw.exec('CREATE TABLE "Session" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "tokenHash" TEXT NOT NULL UNIQUE, "expiresAt" DATETIME NOT NULL, "revokedAt" DATETIME)');
  token = "atlas-test-token";
  raw.prepare('INSERT INTO "Session" VALUES (?, ?, ?, ?, NULL)').run("session", "atlas-user", createHash("sha256").update(token).digest("hex"), Date.now() + 86_400_000);
  raw.close();
  db = (await import("../src/lib/db")).prisma;
  get = (await import("../src/app/api/atlas/[appId]/route")).GET;
});
after(async () => { await db?.$disconnect(); rmSync(root, { recursive: true, force: true }); });

async function request(id: string, authenticated = true) {
  return get(new Request("http://localhost/api/atlas/" + id, { headers: authenticated ? { authorization: `Bearer ${token}` } : {} }), { params: Promise.resolve({ appId: id }) });
}
test("authentication precedes app lookup and responses are private", async () => {
  for (const id of ["mjff", "unknown"]) {
    const response = await request(id, false);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  const response = await request("unknown");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
test("both applications disclose unavailable data without invented rankings", async () => {
  for (const id of ["mjff", "target-atlas"]) {
    const response = await request(id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await response.json();
    assert.equal(body.appId, id);
    assert.equal(body.status, "unavailable");
    assert.deepEqual(body.datasets, []);
    assert.equal("rankings" in body, false);
  }
});
test("authentication storage failure stays unavailable and private", async () => {
  await db.$executeRawUnsafe('DROP TABLE "Session"');
  const response = await request("mjff");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
});
