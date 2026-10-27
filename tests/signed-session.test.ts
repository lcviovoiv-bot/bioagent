import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
const root = mkdtempSync(join(tmpdir(), "biogenius-signed-session-"));
const dbFile = join(root, "sessions.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "unit-test-session-secret";
process.env.AUTH_SECRET = "";
process.env.VERCEL = "0";
process.env.VERCEL_ENV = "";
let db: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(dbFile);
  raw.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe", timeout: 60_000 });
  db = (await import("../src/lib/db")).prisma;
  auth = await import("../src/lib/auth");
  for (const id of ["signed-user", "other-user"]) await db.user.create({ data: { id, phone: id, nickname: id, orgName: "test" } });
});
after(async () => { await db?.$disconnect(); await rm(dbFile, { force: true }); await rm(`${dbFile}-journal`, { force: true }); });
async function fixture() {
  await db.session.deleteMany({});
  const token = await auth.createUserSession("signed-user");
  assert.match(token, /^zs1\./);
  return new Request("http://localhost/api/chat", { headers: { authorization: `Bearer ${token}` } });
}
test("signed token requires its valid durable row", async () => {
  const req = await fixture();
  assert.equal(await auth.resolveUserId(req), "signed-user");
  const mismatch = new Request(req, { headers: { authorization: req.headers.get("authorization")!, "x-user-id": "other-user" } });
  assert.equal(await auth.resolveUserId(mismatch), null);
});
test("a missing row cannot authenticate, including on a second instance", async () => {
  const req = await fixture(); await db.session.deleteMany({});
  assert.equal(await auth.resolveUserId(req), null);
  assert.equal(await auth.resolveUserId(req, { fallbackDemo: true }), null);
});
for (const state of ["revoked", "expired", "wrong-user"] as const) {
  test(`signed token rejects a ${state} durable row`, async () => {
    const req = await fixture();
    await db.session.updateMany({ data: state === "revoked" ? { revokedAt: new Date() } : state === "expired" ? { expiresAt: new Date(0) } : { userId: "other-user" } });
    assert.equal(await auth.resolveUserId(req), null);
  });
}
test("database lookup failure denies a signed token", async () => {
  const req = await fixture(); const original = db.session.findUnique;
  db.session.findUnique = (async () => { throw new Error("fixture database unavailable"); }) as typeof original;
  try { assert.equal(await auth.resolveUserId(req), null); } finally { db.session.findUnique = original; }
});
test("issuance fails when the durable session cannot be persisted", async () => {
  const original = db.session.create;
  db.session.create = (async () => { throw new Error("fixture insert failure"); }) as typeof original;
  try { await assert.rejects(auth.createUserSession("signed-user"), /session_create_failed/); } finally { db.session.create = original; }
});

test("same-millisecond logins create independently revocable sessions", async () => {
  await db.session.deleteMany({});
  const originalNow = Date.now;
  const fixedNow = originalNow();
  Date.now = () => fixedNow;
  try {
    const first = await auth.createUserSession("signed-user");
    const second = await auth.createUserSession("signed-user");
    assert.notEqual(first, second);
    await auth.revokeUserSessionToken(first);
    const request = (token: string) => new Request("http://localhost", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(await auth.resolveUserId(request(first)), null);
    assert.equal(await auth.resolveUserId(request(second)), "signed-user");
  } finally {
    Date.now = originalNow;
  }
});
