import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dbPath = join(mkdtempSync(join(tmpdir(), "org-invitations-http-")), "fixture.db");
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "organization-invitations-http-secret";

let db: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
let collection: typeof import("../src/app/api/organizations/[organizationId]/invitations/route");
let single: typeof import("../src/app/api/organizations/[organizationId]/invitations/[invitationId]/route");
let accept: typeof import("../src/app/api/organizations/invitations/accept/route");
let seq = 0;

before(async () => {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  const schema = new DatabaseSync(dbPath);
  schema.exec(readFileSync("prisma/sql/20261022_organization_audit.sql", "utf8"));
  schema.exec(readFileSync("prisma/sql/20261107_organization_invitations.sql", "utf8"));
  schema.close();
  db = (await import("../src/lib/db")).prisma;
  auth = await import("../src/lib/auth");
  collection = await import("../src/app/api/organizations/[organizationId]/invitations/route");
  single = await import("../src/app/api/organizations/[organizationId]/invitations/[invitationId]/route");
  accept = await import("../src/app/api/organizations/invitations/accept/route");
});

after(async () => {
  await db?.$disconnect();
});

async function seedUser(phone: string) {
  const id = `u${++seq}`;
  await db.$executeRaw`INSERT INTO "User" ("id","nickname","orgName","phone") VALUES (${id}, ${id}, '', ${phone})`;
  return { id, token: await auth.createUserSession(id) };
}

async function seedTeam(ownerId: string) {
  const org = await db.organization.create({
    data: { name: `Lab ${++seq}`, slug: `lab-http-${seq}-${Date.now()}`, ownerUserId: ownerId },
    select: { id: true },
  });
  await db.organizationMember.create({ data: { organizationId: org.id, userId: ownerId, role: "owner", status: "active" } });
  return org.id;
}

function request(path: string, token?: string, init: { method?: string; body?: unknown; origin?: string } = {}) {
  const headers: Record<string, string> = { host: "localhost" };
  if (token) headers.cookie = `${auth.SESSION_COOKIE}=${token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.origin) headers.origin = init.origin;
  return new Request(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

it("creates, lists, and revokes over HTTP with admin-only access", async () => {
  const owner = await seedUser("13800000101");
  const member = await seedUser("13800000102");
  const orgId = await seedTeam(owner.id);
  await db.organizationMember.create({ data: { organizationId: orgId, userId: member.id, role: "member", status: "active" } });

  const created = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, owner.token, { method: "POST", body: { inviteePhone: "13900000103" } }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  assert.equal(created.status, 201);
  const createdBody = (await created.json()) as { invitation: { id: string; inviteePhone: string }; invitePath: string };
  assert.equal(createdBody.invitation.inviteePhone, "139****0103");
  assert.match(createdBody.invitePath, /token=/);

  const listed = await collection.GET(request(`/api/organizations/${orgId}/invitations?status=pending`, owner.token), {
    params: Promise.resolve({ organizationId: orgId }),
  });
  assert.equal(listed.status, 200);
  const listedBody = (await listed.json()) as { total: number; invitations: Array<{ inviteePhone: string }> };
  assert.equal(listedBody.total, 1);
  assert.equal(JSON.stringify(listedBody).includes("13900000103"), false);

  const forbidden = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, member.token, { method: "POST", body: { inviteePhone: "13900000104" } }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  assert.equal(forbidden.status, 403);

  const invalid = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, owner.token, { method: "POST", body: { inviteePhone: "123" } }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  assert.equal(invalid.status, 400);

  const revoked = await single.DELETE(
    request(`/api/organizations/${orgId}/invitations/${createdBody.invitation.id}`, owner.token, { method: "DELETE" }),
    { params: Promise.resolve({ organizationId: orgId, invitationId: createdBody.invitation.id }) },
  );
  assert.equal(revoked.status, 200);
});

it("accepts the invitation only for the invited account", async () => {
  const owner = await seedUser("13800000111");
  const invitee = await seedUser("13800000112");
  const stranger = await seedUser("13800000113");
  const orgId = await seedTeam(owner.id);

  const created = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, owner.token, { method: "POST", body: { inviteePhone: "13800000112" } }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  const { invitePath } = (await created.json()) as { invitePath: string };
  const token = new URL(`http://x${invitePath}`).searchParams.get("token");
  assert.ok(token);

  const wrong = await accept.POST(request("/api/organizations/invitations/accept", stranger.token, { method: "POST", body: { token } }));
  assert.equal(wrong.status, 403);
  assert.equal(((await wrong.json()) as { error: string }).error, "invitation_forbidden");

  const ok = await accept.POST(request("/api/organizations/invitations/accept", invitee.token, { method: "POST", body: { token } }));
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as { organization: { id: string }; role: string };
  assert.equal(body.organization.id, orgId);
  assert.equal(body.role, "member");

  const again = await accept.POST(request("/api/organizations/invitations/accept", invitee.token, { method: "POST", body: { token } }));
  assert.equal(again.status, 409);
  assert.equal(((await again.json()) as { error: string }).error, "invitation_used");
});

it("rejects cross-origin writes and unauthenticated calls", async () => {
  const owner = await seedUser("13800000121");
  const orgId = await seedTeam(owner.id);

  const crossOrigin = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, owner.token, {
      method: "POST",
      body: { inviteePhone: "13900000122" },
      origin: "https://evil.example",
    }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  assert.equal(crossOrigin.status, 403);

  const anonymous = await collection.POST(
    request(`/api/organizations/${orgId}/invitations`, undefined, { method: "POST", body: { inviteePhone: "13900000122" } }),
    { params: Promise.resolve({ organizationId: orgId }) },
  );
  assert.equal(anonymous.status, 401);
});
