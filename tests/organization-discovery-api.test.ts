import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const path = join(mkdtempSync(join(tmpdir(), "org-discovery-")), "fixture.db");
process.env.DATABASE_URL = `file:${path.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
let db: typeof import("../src/lib/db").prisma;
let get: typeof import("../src/app/api/organizations/route").GET;
before(async () => {
  const raw = new DatabaseSync(path);
  raw.exec(`CREATE TABLE Session(id TEXT PRIMARY KEY,userId TEXT,tokenHash TEXT,expiresAt DATETIME,revokedAt DATETIME);
    CREATE TABLE Organization(id TEXT PRIMARY KEY,name TEXT,slug TEXT,ownerUserId TEXT,status TEXT,createdAt DATETIME);
    CREATE TABLE OrganizationMember(id TEXT PRIMARY KEY,organizationId TEXT,userId TEXT,role TEXT,status TEXT,createdAt DATETIME,UNIQUE(organizationId,userId));`);
  // Allow slow module loading and test runners without expiring valid fixtures.
  for (const user of ["alice", "bob", "empty"]) raw.prepare("INSERT INTO Session VALUES(?,?,?,?,NULL)").run(user, user, createHash("sha256").update(user + "-token").digest("hex"), Date.now() + 24 * 60 * 60 * 1000);
  for (const [id, status] of [["a", "active"], ["b", "active"], ["c", "inactive"], ["d", "active"], ["e", "active"], ["foreign", "active"]]) raw.prepare("INSERT INTO Organization VALUES(?,?,?,?,?,?)").run(id, "Org " + id, id, "owner-" + id, status, 1000);
  for (const [id, user, role, status] of [["a", "alice", "owner", "active"], ["b", "alice", "member", "active"], ["c", "alice", "owner", "active"], ["d", "alice", "owner", "revoked"], ["e", "alice", "super", "active"], ["foreign", "bob", "owner", "active"]]) raw.prepare("INSERT INTO OrganizationMember VALUES(?,?,?,?,?,?)").run(id + user, id, user, role, status, 1000);
  raw.close();
  db = (await import("../src/lib/db")).prisma;
  get = (await import("../src/app/api/organizations/route")).GET;
});
after(async () => { await db?.$disconnect(); });
function request(user?: string, query = "", extra = {}) {
  return get(new Request(`http://localhost/api/organizations${query}`, { headers: { ...(user ? { authorization: `Bearer ${user}-token` } : {}), ...extra } }));
}
it("discovery is authenticated, bounded and private on success and errors", async () => {
  for (const result of [await request(), await request(undefined, "", { "x-user-id": "alice" })]) { assert.equal(result.status, 401); assert.equal(result.headers.get("cache-control"), "private, no-store"); }
  for (const query of ["?take=51", "?skip=-1", "?take=NaN"]) { const result = await request("alice", query); assert.equal(result.status, 400); assert.equal(result.headers.get("cache-control"), "private, no-store"); }
});
it("only own active legal memberships in active organizations are projected, with stable paging", async () => {
  const first = await request("alice", "?take=1&skip=0&userId=bob&role=platform-admin");
  assert.equal(first.status, 200); assert.equal(first.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await first.json(), { organizations: [{ id: "a", name: "Org a", role: "org-admin" }], total: 2, take: 1, skip: 0 });
  assert.deepEqual(await (await request("alice", "?take=1&skip=1")).json(), { organizations: [{ id: "b", name: "Org b", role: "member" }], total: 2, take: 1, skip: 1 });
  const bob = await (await request("bob")).json(); assert.deepEqual(bob.organizations.map((o: { id: string }) => o.id), ["foreign"]);
  assert.deepEqual(await (await request("empty")).json(), { organizations: [], total: 0, take: 25, skip: 0 });
});
it("revoked membership and expired session disappear or fail on the next request", async () => {
  await db.$executeRawUnsafe("UPDATE OrganizationMember SET status='revoked' WHERE id='aalice'");
  assert.deepEqual((await (await request("alice")).json()).organizations.map((o: { id: string }) => o.id), ["b"]);
  await db.$executeRawUnsafe("UPDATE Session SET expiresAt=0 WHERE id='empty'");
  assert.equal((await request("empty")).status, 401);
});
it("database failure is 503 and never a misleading empty list", async () => {
  await db.$executeRawUnsafe("ALTER TABLE Organization RENAME TO unavailable_organizations");
  try { const result = await request("alice"); assert.equal(result.status, 503); assert.equal(result.headers.get("cache-control"), "private, no-store"); assert.deepEqual(await result.json(), { error: "organizations_unavailable" }); }
  finally { await db.$executeRawUnsafe("ALTER TABLE unavailable_organizations RENAME TO Organization"); }
});
