import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";

// Disposable DB and synthetic data; actual requests traverse a real local Next server.
const root = mkdtempSync(join(tmpdir(), "atlas-http-"));
const database = join(root, "fixture.sqlite");
const hash = value => createHash("sha256").update(value).digest("hex");
const tokens = Object.fromEntries(["super", "staff", "revoked", "demoted", "inactive", "expired"].map(id => [id, randomBytes(32).toString("hex")]));
const fixture = JSON.stringify({ dataset: { sourceId: "synthetic", version: "test-v1", digest: "a".repeat(64), rightsHolder: "fixture", use: "test", scope: "test", licenseRef: "fixture" }, citations: [{ id: "c", sourceId: "synthetic", version: "test-v1", locator: "fixture" }], evidence: [{ id: "e", assertion: "synthetic only", citationIds: ["c"], gaps: [] }], method: { kind: "project_defined", name: "fixture", version: "1", definitionRef: "fixture", inputDigest: "b".repeat(64), denominator: "fixture", missingPolicy: "fixture", dimensions: [{ id: "d", weight: 1, evidenceIds: ["e"] }] } });
let db, server, base, serverLog = "", started = false, serverError, closed = false, stopError;

function seed() {
  db = new DatabaseSync(database);
  db.exec(`CREATE TABLE AdminUser(id TEXT PRIMARY KEY,username TEXT,passwordHash TEXT,role TEXT,active BOOLEAN,createdAt DATETIME);
    CREATE TABLE AdminSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME);
    CREATE TABLE OpsSession(id TEXT PRIMARY KEY,adminUserId TEXT,tokenHash TEXT UNIQUE,expiresAt DATETIME,createdAt DATETIME,revokedAt DATETIME,label TEXT);
    CREATE TABLE OpsAudit(id TEXT PRIMARY KEY,adminUserId TEXT,action TEXT,targetJobId TEXT DEFAULT '',targetUserId TEXT DEFAULT '',note TEXT DEFAULT '',createdAt DATETIME);`);
  for (const [id, token] of Object.entries(tokens)) {
    db.prepare("INSERT INTO AdminUser VALUES(?,?,?,?,?,?)").run(id, id, "", id === "staff" ? "admin" : "super", 1, Date.now());
    db.prepare("INSERT INTO AdminSession VALUES(?,?,?,?,?,NULL)").run(id, id, hash(token), Date.now() + 86400000, Date.now());
  }
  writeFileSync(join(root, "atlas-evidence.json"), fixture);
}
async function freePort() {
  const socket = createServer();
  await new Promise((ok, fail) => { socket.once("error", fail); socket.listen(0, "127.0.0.1", ok); });
  const port = socket.address().port;
  await new Promise((ok, fail) => socket.close(error => error ? fail(error) : ok()));
  return port;
}
async function call(id) {
  const res = await fetch(`${base}/api/ops/atlas`, { headers: id ? { cookie: `zs_ops=${tokens[id]}` } : {}, signal: AbortSignal.timeout(20000) });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}
before(async () => {
  seed();
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, DATABASE_URL: `file:${database.replaceAll("\\", "/")}`, BIOGENIUS_TEST_MODE: "1", BIOGENIUS_CONTROL_PROXY: "0", BIOMNI_ATLAS_DATA_ROOT: root, BIOMNI_ATLAS_DATA_SHA256: hash(fixture), NEXT_TELEMETRY_DISABLED: "1", VERCEL: "0", VERCEL_ENV: "" },
  });
  server.stdout.on("data", chunk => { serverLog += String(chunk); });
  server.stderr.on("data", chunk => { serverLog += String(chunk); });
  server.on("error", error => { serverError = error; });
  server.on("close", () => { closed = true; });
  const until = Date.now() + 120000;
  while (Date.now() < until) {
    if (serverError) throw new Error(`Next failed to start: ${serverError.message}`);
    if (server.exitCode !== null) throw new Error(`Next exited before readiness: ${server.exitCode}`);
    if (/\bReady\b/i.test(serverLog)) {
      let response;
      try { response = await fetch(`${base}/api/ops/atlas`, { signal: AbortSignal.timeout(20000) }); } catch { /* listener is starting */ }
      if (response?.status === 401) { started = true; return; }
      if (response && response.status >= 500) throw new Error(`Next readiness returned ${response.status}; content-type=${response.headers.get("content-type") ?? "unknown"}`);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Next server readiness timed out");
});
after(async () => {
  if (server?.pid && server.exitCode === null) {
    if (process.platform === "win32") {
      const killed = spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 10000 });
      if (killed.error || killed.status !== 0) { stopError = `taskkill failed: ${killed.error?.message ?? killed.status}`; serverLog += `\n${stopError}\n`; }
    }
    else server.kill("SIGTERM");
  }
  if (server && !closed) await Promise.race([new Promise(resolve => server.once("close", resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
  db?.close();
  const evidence = process.env.ATLAS_HTTP_EVIDENCE_DIR;
  if (evidence) writeFileSync(join(evidence, "next-server.log"), serverLog);
  if (stopError || (server && !closed)) throw new Error("test server shutdown not confirmed; its fixture was retained");
  // Cleanup is restricted to the directory created by this test.
  rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
});
test("real HTTP enforces admin permission, revocation and audit without claiming data rights", async () => {
  assert.equal(started, true);
  const anon = await call(); assert.equal(anon.status, 401); assert.equal(anon.cache, "private, no-store");
  const staff = await call("staff"); assert.equal(staff.status, 403); assert.equal(staff.cache, "private, no-store");
  const superResult = await call("super");
  assert.equal(superResult.status, 200); assert.equal(superResult.cache, "private, no-store");
  assert.deepEqual(superResult.body, { status: "structurally_valid", authorization: "unverified", availability: "unavailable", sourceId: "synthetic", selfReportedVersion: "test-v1", fileSha256: hash(fixture), citationCount: 1, assertionCount: 1, dimensionCount: 1 });
  for (const id of ["revoked", "expired", "demoted", "inactive"]) assert.equal((await call(id)).status, 200, `${id} session is initially valid`);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM OpsAudit WHERE action='atlas.inventory.read'").get().count, 5);
  db.prepare("UPDATE AdminSession SET revokedAt=? WHERE id=?").run(Date.now(), "revoked");
  db.prepare("UPDATE AdminSession SET expiresAt=? WHERE id=?").run(0, "expired");
  db.prepare("UPDATE AdminUser SET role=? WHERE id=?").run("admin", "demoted");
  db.prepare("UPDATE AdminUser SET active=0 WHERE id=?").run("inactive");
  for (const [id, status] of [["revoked", 401], ["expired", 401], ["demoted", 403], ["inactive", 401]]) {
    const result = await call(id); assert.equal(result.status, status); assert.equal(result.cache, "private, no-store");
    assert.equal("fileSha256" in result.body, false);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM OpsAudit WHERE action='atlas.inventory.read'").get().count, 5);
  db.exec(`CREATE TRIGGER atlas_http_audit_failure BEFORE INSERT ON OpsAudit BEGIN SELECT RAISE(ABORT, 'test audit failure'); END`);
  try {
    const result = await call("super");
    assert.equal(result.status, 503); assert.equal(result.cache, "private, no-store");
    assert.deepEqual(result.body, { error: "atlas_inventory_unavailable" });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM OpsAudit WHERE action='atlas.inventory.read'").get().count, 5);
  } finally { db.exec("DROP TRIGGER atlas_http_audit_failure"); }
});
