import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

// The only substitution is a deterministic delay around real file-handle I/O.
// The handler, identity resolution, filesystem operations, SQLite and audit are real.
const dir = mkdtempSync(join(tmpdir(), "atlas-io-window-"));
const dbFile = join(dir, "db.sqlite");
const dataFile = join(dir, "atlas-evidence.json");
const originalOpen = fs.open;
const digest = (body: string) => createHash("sha256").update(body).digest("hex");
const body = JSON.stringify({ dataset: { sourceId: "fixture", version: "v1", digest: "a".repeat(64), rightsHolder: "fixture", use: "fixture", scope: "fixture", licenseRef: "fixture" }, citations: [{ id: "c", sourceId: "fixture", version: "v1", locator: "fixture" }], evidence: [{ id: "e", assertion: "fixture", citationIds: ["c"], gaps: [] }], method: { kind: "project_defined", name: "fixture", version: "v1", definitionRef: "fixture", inputDigest: "b".repeat(64), denominator: "fixture", missingPolicy: "fixture", dimensions: [{ id: "d", weight: 1, evidenceIds: ["e"] }] } });
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOMNI_ATLAS_DATA_ROOT = dir;
process.env.BIOMNI_ATLAS_DATA_SHA256 = digest(body);
let db: typeof import("../src/lib/db").prisma;
let get: typeof import("../src/app/api/ops/atlas/route").GET;

before(async () => {
  const raw = new DatabaseSync(dbFile);
  raw.exec(`CREATE TABLE AdminUser(id TEXT PRIMARY KEY,username TEXT,passwordHash TEXT,role TEXT,active BOOLEAN,createdAt DATETIME);
    CREATE TABLE AdminSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME);
    CREATE TABLE OpsSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME,label TEXT);
    CREATE TABLE OpsAudit(id TEXT PRIMARY KEY,adminUserId TEXT,action TEXT,targetJobId TEXT DEFAULT '',targetUserId TEXT DEFAULT '',note TEXT DEFAULT '',createdAt DATETIME);`);
  raw.prepare("INSERT INTO AdminUser VALUES(?,?,?,?,?,?)").run("super", "super", "", "super", 1, Date.now());
  raw.prepare("INSERT INTO AdminSession VALUES(?,?,?,?,?,NULL)").run("session", "super", digest("secret-test-token"), Date.now() + 86400000, Date.now());
  raw.prepare("INSERT INTO OpsSession VALUES(?,?,?,?,?,NULL,?)").run("cli", "super", digest("cli-test-token"), Date.now() + 86400000, Date.now(), "fixture");
  raw.close();
  writeFileSync(dataFile, body);
  db = (await import("../src/lib/db")).prisma;
  ({ GET: get } = await import("../src/app/api/ops/atlas/route"));
});
after(async () => { mock.restoreAll(); await db?.$disconnect(); rmSync(dir, { recursive: true, force: true }); });
const request = () => get(new Request("http://localhost/api/ops/atlas", { headers: { cookie: "zs_ops=secret-test-token" } }));

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
async function withWindow(stage: "before-open" | "after-open" | "after-read", change: () => Promise<void>, req = request) {
  const entered = deferred(), proceed = deferred();
  const patched = mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    if (stage === "before-open") { entered.release(); await proceed.promise; }
    const handle = await originalOpen(...args);
    if (stage === "after-open") { entered.release(); await proceed.promise; }
    if (stage !== "after-read") return handle;
    let paused = false;
    return new Proxy(handle, { get(target, key) {
      if (key === "read") return async (buffer: Buffer, offset: number, length: number, position: number | null) => {
        const result = await handle.read(buffer, offset, length, position);
        if (!paused) { paused = true; entered.release(); await proceed.promise; }
        return result;
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  });
  try {
    const pending = req();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([entered.promise, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("I/O barrier was not reached")), 5000); })]);
      await change();
    } catch (error) {
      proceed.release();
      await pending.catch(() => undefined);
      throw error;
    } finally { if (timeout) clearTimeout(timeout); proceed.release(); }
    return await pending;
  } finally { patched.mock.restore(); proceed.release(); }
}

test("real GET rechecks the selected session and role after local file I/O", async () => {
  for (const mutation of [
    async () => { await db.adminSession.update({ where: { id: "session" }, data: { revokedAt: new Date() } }); },
    async () => { await db.adminUser.update({ where: { id: "super" }, data: { role: "admin" } }); },
    async () => { await db.adminSession.update({ where: { id: "session" }, data: { expiresAt: new Date(0) } }); },
    async () => { await db.adminUser.update({ where: { id: "super" }, data: { active: false } }); },
  ]) {
    const beforeCount = await db.opsAudit.count();
    const response = await withWindow("after-open", mutation);
    assert.equal(response.status, 403); assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { error: "forbidden" });
    assert.equal(await db.opsAudit.count(), beforeCount);
    await db.adminSession.update({ where: { id: "session" }, data: { revokedAt: null, expiresAt: new Date(Date.now() + 86400000) } });
    await db.adminUser.update({ where: { id: "super" }, data: { role: "super", active: true } });
  }
});
test("revoked selected CLI does not fall back to an otherwise valid browser cookie", async () => {
  const req = () => get(new Request("http://localhost/api/ops/atlas", { headers: { cookie: "zs_ops=secret-test-token", "x-ops-cli-token": "cli-test-token" } }));
  const response = await withWindow("after-open", async () => { await db.opsSession.update({ where: { id: "cli" }, data: { revokedAt: new Date() } }); }, req);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "forbidden" });
});
test("path replacement between lstat and open is rejected", async () => {
  const response = await withWindow("before-open", async () => {
    await fs.rename(dataFile, join(dir, "original.json"));
    await fs.writeFile(dataFile, body.replace('"v1"', '"v2"'));
  });
  assert.deepEqual(await response.json(), { status: "invalid", authorization: "unverified", availability: "unavailable" });
  await fs.rm(dataFile); await fs.rename(join(dir, "original.json"), dataFile);
});
test("in-place truncation after reading from the real handle is rejected", async () => {
  const response = await withWindow("after-read", async () => { await fs.truncate(dataFile, 0); });
  assert.deepEqual(await response.json(), { status: "invalid", authorization: "unverified", availability: "unavailable" });
  await fs.writeFile(dataFile, body);
});
test("same-size data replacement after opening is rejected", async () => {
  const response = await withWindow("after-open", async () => { await fs.writeFile(dataFile, body.replace('"v1"', '"v2"')); });
  assert.deepEqual(await response.json(), { status: "invalid", authorization: "unverified", availability: "unavailable" });
  await fs.writeFile(dataFile, body);
});
test("an incorrect independent digest rejects an otherwise unchanged file", async () => {
  process.env.BIOMNI_ATLAS_DATA_SHA256 = "0".repeat(64);
  try { assert.equal((await (await request()).json()).status, "invalid"); }
  finally { process.env.BIOMNI_ATLAS_DATA_SHA256 = digest(body); }
});
test("audit storage failure during I/O withholds verified metadata", async () => {
  const response = await withWindow("after-open", async () => { await db.$executeRawUnsafe('DROP TABLE "OpsAudit"'); });
  assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { error: "atlas_inventory_unavailable" });
});
