import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "atlas-ops-"));
const file = join(dir, "db.sqlite");
process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
delete process.env.BIOMNI_ATLAS_DATA_ROOT;
delete process.env.BIOMNI_ATLAS_DATA_SHA256;
let db: typeof import("../src/lib/db").prisma;
let get: typeof import("../src/app/api/ops/atlas/route").GET;
let audit: typeof import("../src/lib/atlas/ops-access").auditAtlasRead;
before(async () => {
  const raw = new DatabaseSync(file);
  raw.exec(`CREATE TABLE AdminUser(id TEXT PRIMARY KEY,username TEXT,passwordHash TEXT,role TEXT,active BOOLEAN,createdAt DATETIME);
    CREATE TABLE AdminSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME);
    CREATE TABLE OpsSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME,label TEXT);
    CREATE TABLE OpsAudit(id TEXT PRIMARY KEY,adminUserId TEXT,action TEXT,targetJobId TEXT DEFAULT '',targetUserId TEXT DEFAULT '',note TEXT DEFAULT '',createdAt DATETIME);`);
  for (const [id, role] of [["super", "super"], ["staff", "admin"]]) {
    raw.prepare("INSERT INTO AdminUser VALUES(?,?,?,?,?,?)").run(id, id, "", role, 1, Date.now());
    raw.prepare("INSERT INTO AdminSession VALUES(?,?,?,?,?,NULL)").run(id, id, createHash("sha256").update(id + "-token").digest("hex"), Date.now() + 86400000, Date.now());
  }
  raw.prepare("INSERT INTO OpsSession VALUES(?,?,?,?,?,NULL,?)").run("staff-cli", "staff", createHash("sha256").update("staff-cli-token").digest("hex"), Date.now() + 86400000, Date.now(), "fixture");
  raw.prepare("INSERT INTO OpsSession VALUES(?,?,?,?,?,NULL,?)").run("super-cli", "super", createHash("sha256").update("super-cli-token").digest("hex"), Date.now() + 86400000, Date.now(), "fixture");
  raw.close();
  db = (await import("../src/lib/db")).prisma;
  ({ GET: get } = await import("../src/app/api/ops/atlas/route"));
  ({ auditAtlasRead: audit } = await import("../src/lib/atlas/ops-access"));
});
test("credential precedence and revalidation never substitute another session", async () => {
  const headers = { cookie: "zs_ops=super-token", "x-ops-cli-token": "staff-cli-token" };
  assert.equal((await get(new Request("http://localhost/api/ops/atlas", { headers }))).status, 403);
  assert.equal((await get(new Request("http://localhost/api/ops/atlas", { headers: { ...headers, "x-ops-cli-token": "invalid" } }))).status, 200);
  assert.equal((await get(new Request("http://localhost/api/ops/atlas", { headers: { cookie: "zs_ops=staff-token", "x-ops-token": "super-token" } }))).status, 403);
  assert.equal((await get(new Request("http://localhost/api/ops/atlas", { headers: { cookie: "zs_ops=staff-token", "x-ops-cli-token": "super-cli-token" } }))).status, 200);
  const credential = { kind: "browser" as const, adminId: "super", tokenHash: createHash("sha256").update("super-token").digest("hex") };
  await db.adminSession.update({ where: { id: "super" }, data: { revokedAt: new Date() } });
  assert.equal(await audit(credential, "structurally_valid"), false);
  await db.adminSession.update({ where: { id: "super" }, data: { revokedAt: null, expiresAt: new Date(0) } });
  assert.equal(await audit(credential, "structurally_valid"), false);
  await db.adminSession.update({ where: { id: "super" }, data: { expiresAt: new Date(Date.now() + 86400000) } });
  await db.adminUser.update({ where: { id: "super" }, data: { role: "admin" } });
  assert.equal(await audit(credential, "structurally_valid"), false);
  await db.adminUser.update({ where: { id: "super" }, data: { role: "super", active: false } });
  assert.equal(await audit(credential, "structurally_valid"), false);
  await db.adminUser.update({ where: { id: "super" }, data: { active: true } });
});
after(async () => { await db?.$disconnect(); rmSync(dir, { recursive: true, force: true }); });
const request = (token?: string) => get(new Request("http://localhost/api/ops/atlas", { headers: token ? { cookie: `zs_ops=${token}-token` } : {} }));
test("only super can inspect and every response is private", async () => {
  const prior = await db.opsAudit.count({ where: { action: "atlas.inventory.read" } });
  for (const [token, status] of [[undefined, 401], ["staff", 403], ["super", 200]] as const) {
    const response = await request(token); assert.equal(response.status, status); assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(await db.opsAudit.count({ where: { action: "atlas.inventory.read" } }), prior + 1);
});
test("concurrent revocation cannot yield an audited success after its commit", async () => {
  const credential = { kind: "browser" as const, adminId: "super", tokenHash: createHash("sha256").update("super-token").digest("hex") };
  const count = await db.opsAudit.count({ where: { action: "atlas.inventory.read" } });
  const writer = new DatabaseSync(file);
  writer.exec("PRAGMA journal_mode=WAL; BEGIN IMMEDIATE; UPDATE AdminSession SET revokedAt=1 WHERE id='super'");
  try {
    const pending = audit(credential, "structurally_valid").then(value => ({ value }), () => ({ value: false }));
    await new Promise(resolve => setTimeout(resolve, 100));
    writer.exec("COMMIT");
    assert.equal((await pending).value, false);
    assert.equal(await db.opsAudit.count({ where: { action: "atlas.inventory.read" } }), count);
  } finally { writer.close(); }
  await db.adminSession.update({ where: { id: "super" }, data: { revokedAt: null } });
});
test("audit failure returns no inventory", async () => {
  const body = JSON.stringify({ dataset: { sourceId: "fixture", version: "v1", digest: "a".repeat(64), rightsHolder: "fixture", use: "fixture", scope: "fixture", licenseRef: "fixture" }, citations: [{ id: "c", sourceId: "fixture", version: "v1", locator: "fixture" }], evidence: [{ id: "e", assertion: "fixture", citationIds: ["c"], gaps: [] }], method: { kind: "project_defined", name: "fixture", version: "v1", definitionRef: "fixture", inputDigest: "b".repeat(64), denominator: "fixture", missingPolicy: "fixture", dimensions: [{ id: "d", weight: 1, evidenceIds: ["e"] }] } });
  writeFileSync(join(dir, "atlas-evidence.json"), body);
  process.env.BIOMNI_ATLAS_DATA_ROOT = dir;
  process.env.BIOMNI_ATLAS_DATA_SHA256 = createHash("sha256").update(body).digest("hex");
  assert.equal((await (await request("super")).json()).status, "structurally_valid");
  await db.$executeRawUnsafe('DROP TABLE "OpsAudit"');
  const response = await request("super");
  assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { error: "atlas_inventory_unavailable" });
  delete process.env.BIOMNI_ATLAS_DATA_ROOT;
  delete process.env.BIOMNI_ATLAS_DATA_SHA256;
});
