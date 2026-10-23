import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdir, rm, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { createAdminSession, createUserSession, hashPassword, OPS_COOKIE, SESSION_COOKIE } from "../src/lib/auth";
import { loadBioAgentAdminConsole } from "../src/lib/ops/biomni/console-data";
import { BIOAGENT_ADMIN_CATALOG } from "../src/lib/ops/biomni/catalog";

/**
 * WB3A — in-app notification inbox API against a throwaway SQLite file.
 *
 * Gates, idempotency and tenant isolation are asserted on database side
 * effects, not just status codes. `in_app`/`recorded` is the only channel this
 * package produces — no email/SMS send exists and none is claimed here.
 */
const dbPath = join(process.cwd(), "prisma", "notifications-api.db").replace(/\\/g, "/");
const dbUrl = `file:${dbPath}`;
process.env.DATABASE_URL = dbUrl;
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const OWNER = "u-wb3a-owner";
const OTHER = "u-wb3a-other";
let ownerToken = "";
let otherToken = "";
let superToken = "";
let staffToken = "";
let superAdminId = "";
let orgId = "";

function request(url: string, token?: string, init: RequestInit = {}, cookieName = OPS_COOKIE) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${cookieName}=${token}`);
  return new Request(`http://localhost${url}`, { ...init, headers });
}

async function postDelivery(body: unknown, token = superToken) {
  const { POST } = await import("../src/app/api/ops/biomni/notification-deliveries/route");
  return POST(
    request("/api/ops/biomni/notification-deliveries", token, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

before(async () => {
  await mkdir(dirname(dbPath), { recursive: true });
  await rm(dbPath, { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  const prisma = new PrismaClient();
  for (const [id, phone] of [[OWNER, "13900009401"], [OTHER, "13900009402"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "x", phone, wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
    });
  }
  const superAdmin = await prisma.adminUser.create({ data: { username: "wb3a-super", passwordHash: hashPassword("test-only"), role: "super" } });
  const staff = await prisma.adminUser.create({ data: { username: "wb3a-staff", passwordHash: hashPassword("test-only"), role: "admin" } });
  superAdminId = superAdmin.id;
  const org = await prisma.organization.create({ data: { name: "wb3a-org", slug: "wb3a-org", ownerUserId: OWNER } });
  orgId = org.id;
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId: OWNER, role: "member", status: "active" } });
  await prisma.$disconnect();

  ownerToken = await createUserSession(OWNER);
  otherToken = await createUserSession(OTHER);
  superToken = await createAdminSession(superAdmin.id);
  staffToken = await createAdminSession(staff.id);
});

after(async () => {
  await unlink(`${dbPath}-journal`).catch(() => undefined);
  await unlink(dbPath).catch(() => undefined);
});

describe("ops gates", () => {
  it("templates and deliveries are platform-super only", async () => {
    const { GET: tplGet, POST: tplPost } = await import("../src/app/api/ops/biomni/notification-templates/route");
    const { GET: delGet } = await import("../src/app/api/ops/biomni/notification-deliveries/route");
    for (const handler of [tplGet, tplPost, delGet]) {
      assert.equal((await handler(request("/api/ops/biomni/notification-templates"))).status, 401);
      assert.equal((await handler(request("/api/ops/biomni/notification-templates", ownerToken, {}, SESSION_COOKIE))).status, 403);
      assert.equal((await handler(request("/api/ops/biomni/notification-templates", staffToken))).status, 403);
    }
    assert.equal((await tplGet(request("/api/ops/biomni/notification-templates", superToken))).status, 200);
  });
});

describe("templates", () => {
  it("creates once, refuses duplicate keys and enforces plain-text length bounds", async () => {
    const create = (body: unknown) =>
      import("../src/app/api/ops/biomni/notification-templates/route").then(({ POST }) =>
        POST(request("/api/ops/biomni/notification-templates", superToken, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })));
    const first = await create({ key: "plan.ready", title: "计划已就绪", body: "你的计划已经准备好，请在工作台查看。" });
    assert.equal(first.status, 201);
    const dup = await create({ key: "plan.ready", title: "另一个", body: "内容不同" });
    assert.equal(dup.status, 409);
    assert.equal((await create({ key: "t2", title: "x".repeat(257), body: "b" })).status, 400);
    assert.equal((await create({ key: "t3", title: "t", body: "" })).status, 400);
  });
});

describe("delivery recording", () => {
  it("records in_app/recorded, replays idempotently and 409s different content for the same key", async () => {
    const first = await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e1", title: "第一条", body: "内容A" });
    assert.equal(first.status, 201);
    const firstBody = (await first.json()) as { id: string; channel: string; status: string };
    assert.equal(firstBody.channel, "in_app");
    assert.equal(firstBody.status, "recorded");

    const replay = await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e1", title: "第一条", body: "内容A" });
    assert.equal(replay.status, 200);
    assert.equal(((await replay.json()) as { replayed: boolean }).replayed, true);

    const conflict = await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e1", title: "改了", body: "内容B" });
    assert.equal(conflict.status, 409);

    const prisma = new PrismaClient();
    assert.equal(await prisma.notificationDelivery.count({ where: { recipientUserId: OWNER } }), 1);
    await prisma.$disconnect();
  });

  it("snapshots an enabled template and refuses disabled/unknown templates", async () => {
    const prisma = new PrismaClient();
    await prisma.notificationTemplate.create({ data: { key: "wb3a.tpl", title: "模板标题", body: "模板正文" } });
    await prisma.notificationTemplate.create({ data: { key: "wb3a.off", title: "停用", body: "x", enabled: false } });
    await prisma.$disconnect();

    const viaTemplate = await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e2", templateKey: "wb3a.tpl" });
    assert.equal(viaTemplate.status, 201);
    const prisma2 = new PrismaClient();
    const row = await prisma2.notificationDelivery.findUniqueOrThrow({ where: { recipientUserId_eventKey: { recipientUserId: OWNER, eventKey: "wb3a-e2" } } });
    assert.equal(row.title, "模板标题");
    assert.equal(row.body, "模板正文");
    assert.ok(row.templateId);
    await prisma2.$disconnect();

    assert.equal((await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e3", templateKey: "nope" })).status, 400);
    assert.equal((await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-e4", templateKey: "wb3a.off" })).status, 400);
  });

  it("verifies the recipient and organization membership against the real DB", async () => {
    assert.equal((await postDelivery({ recipientUserId: "ghost", eventKey: "wb3a-g1", title: "t", body: "b" })).status, 400);
    assert.equal(
      (await postDelivery({ recipientUserId: OTHER, eventKey: "wb3a-g2", organizationId: orgId, title: "t", body: "b" })).status,
      400,
      "OTHER is not a member of the organization",
    );
    const member = await postDelivery({ recipientUserId: OWNER, eventKey: "wb3a-g3", organizationId: orgId, title: "组织通知", body: "b" });
    assert.equal(member.status, 201);
  });
});

describe("recipient list and mark-read", () => {
  it("lists only the caller's rows with a stable cursor and a take cap", async () => {
    const prisma = new PrismaClient();
    for (let i = 0; i < 3; i++) {
      await prisma.notificationDelivery.create({
        data: { recipientUserId: OTHER, eventKey: `wb3a-o${i}`, title: `t${i}`, body: "b", channel: "in_app", status: "recorded" },
      });
    }
    await prisma.$disconnect();

    const { GET } = await import("../src/app/api/notifications/route");
    const page1 = await GET(request("/api/notifications?take=2", ownerToken, {}, SESSION_COOKIE));
    assert.equal(page1.status, 200);
    const body1 = (await page1.json()) as { items: { id: string; eventKey: string }[]; nextCursor: string | null };
    const ownerKeys = body1.items.map((item) => item.eventKey);
    assert.ok(ownerKeys.every((key) => key.startsWith("wb3a-")), "owner sees only own rows");
    assert.ok(!ownerKeys.includes("wb3a-o0"), "no cross-tenant leakage");

    const other1 = await GET(request("/api/notifications?take=2", otherToken, {}, SESSION_COOKIE));
    const otherBody1 = (await other1.json()) as { items: unknown[]; nextCursor: string | null };
    assert.equal(otherBody1.items.length, 2);
    assert.ok(otherBody1.nextCursor);
    const other2 = await GET(request(`/api/notifications?take=2&cursor=${otherBody1.nextCursor}`, otherToken, {}, SESSION_COOKIE));
    const otherBody2 = (await other2.json()) as { items: unknown[]; nextCursor: string | null };
    assert.equal(otherBody2.items.length, 1);
    assert.equal(otherBody2.nextCursor, null);

    const capped = await GET(request("/api/notifications?take=500", otherToken, {}, SESSION_COOKIE));
    assert.ok(((await capped.json()) as { take: number }).take <= 50, "take is clamped to the hard cap");
  });

  it("hides an organization-scoped row once membership is revoked", async () => {
    const { GET } = await import("../src/app/api/notifications/route");
    const before = await GET(request("/api/notifications", ownerToken, {}, SESSION_COOKIE));
    const beforeBody = (await before.json()) as { items: { eventKey: string }[] };
    assert.ok(beforeBody.items.some((item) => item.eventKey === "wb3a-g3"), "member sees the org row");

    const prisma = new PrismaClient();
    await prisma.organizationMember.deleteMany({ where: { organizationId: orgId, userId: OWNER } });
    await prisma.$disconnect();

    const after = await GET(request("/api/notifications", ownerToken, {}, SESSION_COOKIE));
    const afterBody = (await after.json()) as { items: { eventKey: string }[] };
    assert.ok(!afterBody.items.some((item) => item.eventKey === "wb3a-g3"), "revoked membership hides the org row");
  });

  it("marks read idempotently; foreign and unknown ids both 404", async () => {
    const { PATCH } = await import("../src/app/api/notifications/[id]/route");
    const prisma = new PrismaClient();
    const row = await prisma.notificationDelivery.findUniqueOrThrow({ where: { recipientUserId_eventKey: { recipientUserId: OWNER, eventKey: "wb3a-e1" } } });
    await prisma.$disconnect();

    const patch = (id: string, token: string) =>
      PATCH(request(`/api/notifications/${id}`, token, { method: "PATCH" }, SESSION_COOKIE), { params: Promise.resolve({ id }) });
    const first = await patch(row.id, ownerToken);
    assert.equal(first.status, 200);
    assert.ok(((await first.json()) as { readAt: string | null }).readAt);
    const replay = await patch(row.id, ownerToken);
    assert.equal(replay.status, 200);
    assert.equal(((await replay.json()) as { replayed: boolean }).replayed, true);
    assert.equal((await patch(row.id, otherToken)).status, 404, "foreign id is indistinguishable from unknown");
    assert.equal((await patch("no-such-id", ownerToken)).status, 404);
    assert.equal((await PATCH(request("/api/notifications/x", undefined, { method: "PATCH" }, SESSION_COOKIE), { params: Promise.resolve({ id: "x" }) })).status, 401);
  });
});

describe("console integration", () => {
  it("serves the notifications section from real rows and stays partial, not implemented", async () => {
    const prisma = new PrismaClient();
    const data = await loadBioAgentAdminConsole(prisma, { section: "notifications", take: 10, skip: 0, q: "", status: "", days: 7 });
    assert.equal(data.availability, "partial");
    assert.equal(data.source, "NotificationTemplate, NotificationDelivery");
    assert.equal(data.rows.length > 0, true, "real delivery rows are visible to the console");
    const entry = BIOAGENT_ADMIN_CATALOG.find((item) => item.id === "notifications");
    assert.equal(entry?.status, "partial");
    assert.equal(entry?.missingModel, undefined);
    await prisma.$disconnect();
  });
});
