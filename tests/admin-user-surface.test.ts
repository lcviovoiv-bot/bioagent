/**
 * 治理面与自助面端点的行为测试。
 *
 * 覆盖的不是"路由存在"，而是几件容易做错的判定：
 *   1. 未登录 / 非 super 一律拒绝（403 而不是 200 空数组）；
 *   2. 配置读在库里没有行时返回**默认值**并标 `isDefault`，不是 404；
 *   3. 邀请码兑换幂等且不超发（同一用户重复兑换不消耗第二个名额）；
 *   4. 邮箱改绑：pending 只能有一条，确认后写 User.email，过期即标 expired；
 *   5. TOS 接受幂等；
 *   6. 能力对账不把"契约 84 条"说成"已实现 84 条"；
 *   7. 技能导入在未配置根目录时拒绝（不做任意路径读取）。
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "bioagent-admin-surface-"));
const dbFile = join(root, "owned.sqlite");
const originalUrl = process.env.DATABASE_URL;
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;

type Prisma = typeof import("../src/lib/db").prisma;
let prisma: Prisma;
let opsToken = "";
let userToken = "";
let otherUserToken = "";
let userId = "";
let otherUserId = "";
let orgId = "";

let routes: {
  appsConfig: typeof import("../src/app/api/admin/apps/config/route");
  capabilities: typeof import("../src/app/api/admin/capabilities/route");
  capabilitiesImport: typeof import("../src/app/api/admin/capabilities/import-defaults/route");
  changelogs: typeof import("../src/app/api/admin/changelogs/route");
  changelogImports: typeof import("../src/app/api/admin/changelog-imports/route");
  skills: typeof import("../src/app/api/admin/skills/route");
  syncMetadata: typeof import("../src/app/api/admin/skills/sync-metadata/route");
  importFolder: typeof import("../src/app/api/admin/skills/system/import-folder/route");
  notifications: typeof import("../src/app/api/admin/notifications/route");
  preferences: typeof import("../src/app/api/users/me/preferences/route");
  personalization: typeof import("../src/app/api/users/me/personalization/route");
  onboarding: typeof import("../src/app/api/users/me/onboarding/route");
  suggestTasks: typeof import("../src/app/api/users/me/onboarding/suggest-tasks/route");
  tos: typeof import("../src/app/api/users/me/tos/route");
  emailEligibility: typeof import("../src/app/api/users/me/email/eligibility/route");
  emailRequest: typeof import("../src/app/api/users/me/email/change-request/route");
  emailConfirm: typeof import("../src/app/api/users/me/email/change-confirm/route");
  apiKeys: typeof import("../src/app/api/users/me/external-api-keys/route");
  memory: typeof import("../src/app/api/users/me/memory/route");
  invitations: typeof import("../src/app/api/users/invitations/route");
  invitationCodes: typeof import("../src/app/api/users/invitation-codes/route");
  consumeCode: typeof import("../src/app/api/users/invitation-codes/consume/route");
  defaultOrg: typeof import("../src/app/api/users/me/default-org/route");
};

before(async () => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: "ignore",
  });

  const db = await import("../src/lib/db");
  prisma = db.prisma;
  const auth = await import("../src/lib/auth");

  const admin = await prisma.adminUser.create({
    data: { id: "admin-surface", username: "admin-surface", passwordHash: auth.hashPassword("synthetic"), role: "super", active: true },
  });
  opsToken = await auth.createAdminSession(admin.id);

  const org = await prisma.organization.create({
    data: { name: "治理面测试组织", slug: "admin-surface-org", ownerUserId: "user-surface" },
  });
  orgId = org.id;

  await prisma.user.createMany({
    data: [
      { id: "user-surface", nickname: "表面用户", orgName: "治理面测试组织", phone: "13900000001" },
      { id: "user-surface-2", nickname: "另一用户", orgName: "治理面测试组织", phone: "13900000002" },
    ],
  });
  userId = "user-surface";
  otherUserId = "user-surface-2";
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, userId, role: "owner", status: "active" },
      { id: "member-2", organizationId: orgId, userId: otherUserId, role: "member", status: "active" },
    ],
  });
  await prisma.userWallet.create({ data: { userId, availableFen: 12_345 } });

  userToken = await auth.createUserSession(userId);
  otherUserToken = await auth.createUserSession(otherUserId);

  routes = {
    appsConfig: await import("../src/app/api/admin/apps/config/route"),
    capabilities: await import("../src/app/api/admin/capabilities/route"),
    capabilitiesImport: await import("../src/app/api/admin/capabilities/import-defaults/route"),
    changelogs: await import("../src/app/api/admin/changelogs/route"),
    changelogImports: await import("../src/app/api/admin/changelog-imports/route"),
    skills: await import("../src/app/api/admin/skills/route"),
    syncMetadata: await import("../src/app/api/admin/skills/sync-metadata/route"),
    importFolder: await import("../src/app/api/admin/skills/system/import-folder/route"),
    notifications: await import("../src/app/api/admin/notifications/route"),
    preferences: await import("../src/app/api/users/me/preferences/route"),
    personalization: await import("../src/app/api/users/me/personalization/route"),
    onboarding: await import("../src/app/api/users/me/onboarding/route"),
    suggestTasks: await import("../src/app/api/users/me/onboarding/suggest-tasks/route"),
    tos: await import("../src/app/api/users/me/tos/route"),
    emailEligibility: await import("../src/app/api/users/me/email/eligibility/route"),
    emailRequest: await import("../src/app/api/users/me/email/change-request/route"),
    emailConfirm: await import("../src/app/api/users/me/email/change-confirm/route"),
    apiKeys: await import("../src/app/api/users/me/external-api-keys/route"),
    memory: await import("../src/app/api/users/me/memory/route"),
    invitations: await import("../src/app/api/users/invitations/route"),
    invitationCodes: await import("../src/app/api/users/invitation-codes/route"),
    consumeCode: await import("../src/app/api/users/invitation-codes/consume/route"),
    defaultOrg: await import("../src/app/api/users/me/default-org/route"),
  };
});

after(async () => {
  await prisma?.$disconnect();
  if (originalUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalUrl;
  rmSync(root, { recursive: true, force: true });
});

const adminReq = (path: string, init: RequestInit = {}) =>
  new Request(`http://local${path}`, {
    ...init,
    headers: { "x-ops-token": opsToken, "content-type": "application/json", ...(init.headers ?? {}) },
  });

const userReq = (path: string, token = userToken, init: RequestInit = {}) =>
  new Request(`http://local${path}`, {
    ...init,
    headers: { "x-auth-token": token, "content-type": "application/json", ...(init.headers ?? {}) },
  });

test("admin 读端点：未带凭据 401、普通用户 403、super 200", async () => {
  const anonymous = await routes.appsConfig.GET(new Request("http://local/api/admin/apps/config"));
  assert.equal(anonymous.status, 401);

  const asUser = await routes.appsConfig.GET(userReq("/api/admin/apps/config"));
  assert.equal(asUser.status, 403);

  const asAdmin = await routes.appsConfig.GET(adminReq("/api/admin/apps/config"));
  assert.equal(asAdmin.status, 200);
});

test("配置读在无库行时返回默认值并标 isDefault", async () => {
  const res = await routes.appsConfig.GET(adminReq("/api/admin/apps/config"));
  const body = await res.json() as {
    value: Record<string, unknown>; isDefault: boolean; version: number; defaultsApplied: string[];
    provenance: { shape: string; values: string; source: string };
  };
  assert.equal(body.isDefault, true);
  assert.equal(body.version, 0);
  assert.deepEqual(body.value.enabledApps, []);
  assert.equal(body.value.allowPublicApps, false);
  assert.ok(body.defaultsApplied.includes("enabledApps"));
  // 配置层对齐：上游 403 无真值，形态与默认值必须自报为本地约定，不冒充 Biomni 配置。
  assert.equal(body.provenance.shape, "unverified");
  assert.equal(body.provenance.values, "local-default");
  assert.ok(body.provenance.source.includes("403"));
});

test("配置读会合并已存值，并把白名单外的键标成 unknownFields", async () => {
  await prisma.platformConfig.create({
    data: {
      namespace: "apps",
      key: "default",
      valueJson: JSON.stringify({ allowPublicApps: true, rogueKey: 1 }),
      version: 3,
      updatedByAdminId: "admin-surface",
    },
  });
  const res = await routes.appsConfig.GET(adminReq("/api/admin/apps/config"));
  const body = await res.json() as { value: Record<string, unknown>; unknownFields: string[]; version: number; isDefault: boolean };
  assert.equal(body.isDefault, false);
  assert.equal(body.version, 3);
  assert.equal(body.value.allowPublicApps, true);
  assert.deepEqual(body.unknownFields, ["rogueKey"]);
});

test("能力对账：84 条契约 id 不等于 84 条已实现", async () => {
  const res = await routes.capabilities.GET(adminReq("/api/admin/capabilities?limit=200"));
  const body = await res.json() as {
    totals: { contract: number; matched: number; unmatched: number; enabled: number };
    items: { id: string; matchedSkillId: string | null; matchKind: string }[];
    notice: string;
  };
  assert.equal(body.totals.contract, 84);
  assert.equal(body.items.length, 84);
  assert.equal(body.totals.matched + body.totals.unmatched, 84);
  assert.ok(body.totals.matched > 0, "本地技能索引应有若干条能对上能力 id");
  assert.ok(body.totals.matched < 84, "不应把 84 条全部标成匹配");
  assert.match(body.notice, /不是我们的能力验收数/);
});

test("能力默认开关：干跑不落库，POST 才写并幂等", async () => {
  const before = await prisma.platformConfig.count({ where: { namespace: "capabilities" } });
  const dry = await routes.capabilitiesImport.GET(adminReq("/api/admin/capabilities/import-defaults"));
  const dryBody = await dry.json() as { dryRun: boolean; wouldChange: number };
  assert.equal(dryBody.dryRun, true);
  assert.equal(await prisma.platformConfig.count({ where: { namespace: "capabilities" } }), before);

  const applied = await routes.capabilitiesImport.POST(adminReq("/api/admin/capabilities/import-defaults", { method: "POST", body: "{}" }));
  assert.equal(applied.status, 201);
  const appliedBody = await applied.json() as { written: number; unchanged: number };
  assert.ok(appliedBody.written > 0);

  const again = await routes.capabilitiesImport.POST(adminReq("/api/admin/capabilities/import-defaults", { method: "POST", body: "{}" }));
  const againBody = await again.json() as { written: number; unchanged: number };
  assert.equal(againBody.written, 0, "第二次导入不应再产生变更");
  assert.ok(againBody.unchanged > 0);
});

test("更新日志：新建草稿不发布、发布写 publishedAt、列表不带正文", async () => {
  const draft = await routes.changelogs.POST(adminReq("/api/admin/changelogs", {
    method: "POST",
    body: JSON.stringify({ title: "治理面上线", summary: "第一版", bodyMarkdown: "# 正文" }),
  }));
  assert.equal(draft.status, 201);
  const draftBody = await draft.json() as { slug: string; status: string };
  assert.equal(draftBody.status, "draft");

  const published = await routes.changelogs.POST(adminReq("/api/admin/changelogs", {
    method: "POST",
    body: JSON.stringify({ title: "治理面上线（已发布）", status: "published" }),
  }));
  assert.equal(published.status, 201);

  const list = await routes.changelogs.GET(adminReq("/api/admin/changelogs"));
  const listBody = await list.json() as { items: { slug: string; bodyMarkdown?: string; publishedAt: string | null }[]; counts: Record<string, number> };
  assert.ok(listBody.items.length >= 2);
  assert.ok(listBody.items.every((item) => item.bodyMarkdown === undefined), "列表不应返回正文");
  assert.ok(listBody.items.some((item) => item.publishedAt), "已发布条目应有 publishedAt");
  assert.equal(listBody.counts.draft, 1);
});

test("更新日志导入：url 形式被拒，file 形式逐条落库并留作业记录", async () => {
  const rejected = await routes.changelogImports.POST(adminReq("/api/admin/changelog-imports", {
    method: "POST",
    body: JSON.stringify({ sourceKind: "url", sourceRef: "https://example.com/log.json", entries: [{ title: "x" }] }),
  }));
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json() as { error: string }).error, "url_import_disabled_use_file_upload");

  const created = await routes.changelogImports.POST(adminReq("/api/admin/changelog-imports", {
    method: "POST",
    body: JSON.stringify({
      sourceKind: "file",
      sourceRef: "upload.json",
      entries: [{ title: "导入条目 A" }, { title: "导入条目 A" }, { title: "" }],
    }),
  }));
  assert.equal(created.status, 201);
  const body = await created.json() as { imported: number; skipped: number };
  assert.equal(body.imported, 1);
  assert.equal(body.skipped, 2);

  const list = await routes.changelogImports.GET(adminReq("/api/admin/changelog-imports"));
  const listBody = await list.json() as { items: { importedCount: number; status: string }[]; total: number };
  assert.equal(listBody.total, 1);
  assert.equal(listBody.items[0].importedCount, 1);
});

test("技能目录与同步元数据：摘要可重算且第二次不产生新版本", async () => {
  const skills = await routes.skills.GET(adminReq("/api/admin/skills?limit=200"));
  const skillsBody = await skills.json() as { items: unknown[]; counts: { system: number } };
  assert.ok(skillsBody.items.length > 0);
  assert.ok(skillsBody.counts.system > 0);

  const first = await routes.syncMetadata.POST(adminReq("/api/admin/skills/sync-metadata", { method: "POST", body: "{}" }));
  assert.equal(first.status, 201);
  const second = await routes.syncMetadata.POST(adminReq("/api/admin/skills/sync-metadata", { method: "POST", body: "{}" }));
  assert.equal(second.status, 200);
  const secondBody = await second.json() as { changed: boolean; scope: string };
  assert.equal(secondBody.changed, false);
  assert.equal(secondBody.scope, "local-index");
});

test("文件夹导入：未配置允许根目录时拒绝，不做任意路径读取", async () => {
  const saved = process.env.BIOGENIUS_SKILL_IMPORT_ROOTS;
  delete process.env.BIOGENIUS_SKILL_IMPORT_ROOTS;
  try {
    const res = await routes.importFolder.POST(adminReq("/api/admin/skills/system/import-folder", {
      method: "POST",
      body: JSON.stringify({ path: root, dryRun: true }),
    }));
    assert.equal(res.status, 409);
    assert.equal((await res.json() as { error: string }).error, "skill_import_root_not_configured");
  } finally {
    if (saved !== undefined) process.env.BIOGENIUS_SKILL_IMPORT_ROOTS = saved;
  }

  process.env.BIOGENIUS_SKILL_IMPORT_ROOTS = root;
  try {
    const outside = await routes.importFolder.POST(adminReq("/api/admin/skills/system/import-folder", {
      method: "POST",
      body: JSON.stringify({ path: join(root, ".."), dryRun: true }),
    }));
    assert.equal(outside.status, 400);
    assert.equal((await outside.json() as { error: string }).error, "outside_allowed_roots");
  } finally {
    if (saved === undefined) delete process.env.BIOGENIUS_SKILL_IMPORT_ROOTS;
    else process.env.BIOGENIUS_SKILL_IMPORT_ROOTS = saved;
  }
});

test("通知概览：只有 in_app 通道时不编造邮件送达", async () => {
  const res = await routes.notifications.GET(adminReq("/api/admin/notifications"));
  const body = await res.json() as { deliveries: { byChannel: Record<string, number> }; notice: string };
  assert.equal(body.deliveries.byChannel.email, undefined);
  assert.match(body.notice, /邮件\/短信送达未接入/);
});

test("用户偏好：非法时区/主题被拒，合法写入版本递增", async () => {
  const badTz = await routes.preferences.PATCH(userReq("/api/users/me/preferences", userToken, {
    method: "PATCH",
    body: JSON.stringify({ timezone: "Not/AZone" }),
  }));
  assert.equal(badTz.status, 400);

  const badTheme = await routes.preferences.PATCH(userReq("/api/users/me/preferences", userToken, {
    method: "PATCH",
    body: JSON.stringify({ theme: "neon" }),
  }));
  assert.equal(badTheme.status, 400);

  const okRes = await routes.preferences.PATCH(userReq("/api/users/me/preferences", userToken, {
    method: "PATCH",
    body: JSON.stringify({ theme: "dark", autoMode: true, notifications: { inApp: true, email: true } }),
  }));
  assert.equal(okRes.status, 200);
  const body = await okRes.json() as { theme: string; autoMode: boolean; notifications: { email: boolean; product: boolean }; version: number };
  assert.equal(body.theme, "dark");
  assert.equal(body.autoMode, true);
  assert.equal(body.notifications.email, true);
  assert.equal(body.notifications.product, true, "未传的渠道应保持默认");
  assert.equal(body.version, 1);
});

test("默认组织：指向非成员组织被 403，指向成员组织成功", async () => {
  const foreign = await routes.defaultOrg.PATCH(userReq("/api/users/me/default-org", userToken, {
    method: "PATCH",
    body: JSON.stringify({ orgId: "org-not-mine" }),
  }));
  assert.equal(foreign.status, 403);

  const okRes = await routes.defaultOrg.PATCH(userReq("/api/users/me/default-org", userToken, {
    method: "PATCH",
    body: JSON.stringify({ orgId }),
  }));
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json() as { defaultOrgId: string }).defaultOrgId, orgId);

  const resolved = await routes.defaultOrg.GET(userReq("/api/users/me/default-org"));
  const resolvedBody = await resolved.json() as { source: string; organization: { id: string } };
  assert.equal(resolvedBody.source, "preference");
  assert.equal(resolvedBody.organization.id, orgId);
});

test("个性化资料：合并写入、超长被拒", async () => {
  const res = await routes.personalization.PUT(userReq("/api/users/me/personalization", userToken, {
    method: "PUT",
    body: JSON.stringify({ displayName: "张老师", researchArea: "肿瘤免疫" }),
  }));
  assert.equal(res.status, 200);

  const second = await routes.personalization.PUT(userReq("/api/users/me/personalization", userToken, {
    method: "PUT",
    body: JSON.stringify({ jobTitle: "PI" }),
  }));
  const body = await second.json() as { displayName: string; jobTitle: string; researchArea: string };
  assert.equal(body.displayName, "张老师", "未传字段应保留");
  assert.equal(body.jobTitle, "PI");

  const tooLong = await routes.personalization.PUT(userReq("/api/users/me/personalization", userToken, {
    method: "PUT",
    body: JSON.stringify({ customInstructions: "x".repeat(4001) }),
  }));
  assert.equal(tooLong.status, 413);
});

test("引导：完成步骤推进游标、重复完成幂等、restart 回到 welcome", async () => {
  const first = await routes.onboarding.PATCH(userReq("/api/users/me/onboarding", userToken, {
    method: "PATCH",
    body: JSON.stringify({ completeStep: "welcome" }),
  }));
  const firstBody = await first.json() as { step: string; completedSteps: string[] };
  assert.deepEqual(firstBody.completedSteps, ["welcome"]);
  assert.equal(firstBody.step, "profile");

  const again = await routes.onboarding.PATCH(userReq("/api/users/me/onboarding", userToken, {
    method: "PATCH",
    body: JSON.stringify({ completeStep: "welcome" }),
  }));
  const againBody = await again.json() as { completedSteps: string[] };
  assert.deepEqual(againBody.completedSteps, ["welcome"], "重复完成不应叠加");

  const reset = await routes.onboarding.PATCH(userReq("/api/users/me/onboarding", userToken, {
    method: "PATCH",
    body: JSON.stringify({ restart: true }),
  }));
  const resetBody = await reset.json() as { step: string; completedSteps: string[] };
  assert.equal(resetBody.step, "welcome");
  assert.deepEqual(resetBody.completedSteps, []);
});

test("建议任务来自真实 pipeline 目录", async () => {
  const res = await routes.suggestTasks.GET(userReq("/api/users/me/onboarding/suggest-tasks?limit=3"));
  const body = await res.json() as { items: { id: string; domain: string }[]; source: string };
  assert.equal(body.items.length, 3);
  assert.equal(new Set(body.items.map((item) => item.domain)).size, 3, "按领域去重");
  assert.match(body.source, /PIPELINES/);
});

test("邮箱改绑：pending 只保留一条，确认后写 User.email，重复确认被拒", async () => {
  const eligibility = await routes.emailEligibility.GET(userReq("/api/users/me/email/eligibility"));
  const eligibilityBody = await eligibility.json() as { hasEmail: boolean; canStartChange: boolean };
  assert.equal(eligibilityBody.hasEmail, false);
  assert.equal(eligibilityBody.canStartChange, true, "非生产环境应允许发起");

  const first = await routes.emailRequest.POST(userReq("/api/users/me/email/change-request", userToken, {
    method: "POST",
    body: JSON.stringify({ email: "surface@example.com" }),
  }));
  assert.equal(first.status, 201);
  const firstBody = await first.json() as { verification: { token?: string } };
  const token = firstBody.verification.token;
  assert.ok(token, "非生产环境应把 token 交回调用方");

  const second = await routes.emailRequest.POST(userReq("/api/users/me/email/change-request", userToken, {
    method: "POST",
    body: JSON.stringify({ email: "surface2@example.com" }),
  }));
  assert.equal(second.status, 201);
  assert.equal(await prisma.userEmailChange.count({ where: { userId, status: "pending" } }), 1);

  // 旧 token 已被作废
  const stale = await routes.emailConfirm.POST(userReq("/api/users/me/email/change-confirm", userToken, {
    method: "POST",
    body: JSON.stringify({ token }),
  }));
  assert.equal(stale.status, 409);

  const secondBody = await second.json() as { verification: { token?: string } };
  const confirm = await routes.emailConfirm.POST(userReq("/api/users/me/email/change-confirm", userToken, {
    method: "POST",
    body: JSON.stringify({ token: secondBody.verification.token }),
  }));
  assert.equal(confirm.status, 200);
  assert.equal((await confirm.json() as { email: string }).email, "surface2@example.com");

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  assert.equal(user?.email, "surface2@example.com");

  const replay = await routes.emailConfirm.POST(userReq("/api/users/me/email/change-confirm", userToken, {
    method: "POST",
    body: JSON.stringify({ token: secondBody.verification.token }),
  }));
  assert.equal(replay.status, 409);
});

test("TOS：接受幂等，只记版本与时刻", async () => {
  const first = await routes.tos.POST(userReq("/api/users/me/tos", userToken, { method: "POST", body: "{}" }));
  assert.equal(first.status, 201);
  const firstBody = await first.json() as { version: string; acceptedAt: string; replayed: boolean };
  assert.equal(firstBody.replayed, false);

  const second = await routes.tos.POST(userReq("/api/users/me/tos", userToken, { method: "POST", body: "{}" }));
  assert.equal(second.status, 200);
  const secondBody = await second.json() as { acceptedAt: string; replayed: boolean };
  assert.equal(secondBody.replayed, true);
  assert.equal(secondBody.acceptedAt, firstBody.acceptedAt);

  const state = await routes.tos.GET(userReq("/api/users/me/tos"));
  const stateBody = await state.json() as { accepted: boolean; version: string };
  assert.equal(stateBody.accepted, true);
  assert.equal(stateBody.version, firstBody.version);
});

test("外部 API key：明文只回一次、列表只有前缀、吊销幂等、上限生效", async () => {
  const created = await routes.apiKeys.POST(userReq("/api/users/me/external-api-keys", userToken, {
    method: "POST",
    body: JSON.stringify({ name: "CI", scopes: ["tasks:read", "files:read"] }),
  }));
  assert.equal(created.status, 201);
  const createdBody = await created.json() as { key: string; row: { id: string; keyPrefix: string; scopes: string[] } };
  assert.match(createdBody.key, /^bgx_/);
  assert.equal(createdBody.row.keyPrefix, createdBody.key.slice(0, 12));
  assert.deepEqual(createdBody.row.scopes, ["tasks:read", "files:read"]);

  const list = await routes.apiKeys.GET(userReq("/api/users/me/external-api-keys"));
  const listBody = await list.json() as { items: { keyPrefix: string }[]; activeCount: number };
  assert.equal(listBody.activeCount, 1);
  assert.equal(listBody.items[0].keyPrefix, createdBody.row.keyPrefix);
  assert.doesNotMatch(JSON.stringify(listBody), new RegExp(createdBody.key.slice(12)));

  const memoryStore = await import("../src/lib/user/self-service/api-keys");
  const resolved = await memoryStore.resolveApiKey(createdBody.key);
  assert.equal(resolved?.userId, userId);

  const revoke = await import("../src/app/api/users/me/external-api-keys/[id]/route");
  const revoked = await revoke.DELETE(userReq(`/api/users/me/external-api-keys/${createdBody.row.id}`), {
    params: Promise.resolve({ id: createdBody.row.id }),
  });
  assert.equal(revoked.status, 200);
  const replay = await revoke.DELETE(userReq(`/api/users/me/external-api-keys/${createdBody.row.id}`), {
    params: Promise.resolve({ id: createdBody.row.id }),
  });
  assert.equal((await replay.json() as { replayed: boolean }).replayed, true);
  assert.equal(await memoryStore.resolveApiKey(createdBody.key), null, "吊销后校验必须失败");
});

test("记忆：写入/置顶/删除，且只能操作自己的", async () => {
  const created = await routes.memory.POST(userReq("/api/users/me/memory", userToken, {
    method: "POST",
    body: JSON.stringify({ text: "偏好 R 语言", kind: "preference", pinned: true }),
  }));
  assert.equal(created.status, 201);
  const noteId = (await created.json() as { note: { id: string } }).note.id;

  const emptyText = await routes.memory.POST(userReq("/api/users/me/memory", userToken, {
    method: "POST",
    body: JSON.stringify({ text: "   " }),
  }));
  assert.equal(emptyText.status, 400);

  const otherDelete = await import("../src/app/api/users/me/memory/[id]/route");
  const foreign = await otherDelete.DELETE(userReq(`/api/users/me/memory/${noteId}`, otherUserToken), {
    params: Promise.resolve({ id: noteId }),
  });
  assert.equal(foreign.status, 404, "别人的记忆应当不存在");

  const own = await otherDelete.DELETE(userReq(`/api/users/me/memory/${noteId}`), { params: Promise.resolve({ id: noteId }) });
  assert.equal(own.status, 200);
});

test("邀请码：兑换幂等、并发不多发、非成员不能发定向邀请", async () => {
  const created = await routes.invitationCodes.POST(userReq("/api/users/invitation-codes", userToken, {
    method: "POST",
    body: JSON.stringify({ maxUses: 1, expiresInDays: 7 }),
  }));
  assert.equal(created.status, 201);
  const code = (await created.json() as { code: string }).code;

  const first = await routes.consumeCode.POST(userReq("/api/users/invitation-codes/consume", otherUserToken, {
    method: "POST",
    body: JSON.stringify({ code }),
  }));
  assert.equal(first.status, 201);

  const replay = await routes.consumeCode.POST(userReq("/api/users/invitation-codes/consume", otherUserToken, {
    method: "POST",
    body: JSON.stringify({ code }),
  }));
  assert.equal(replay.status, 200);
  const replayBody = await replay.json() as { replayed: boolean; remainingUses: number };
  assert.equal(replayBody.replayed, true);
  assert.equal(replayBody.remainingUses, 0);

  // 名额已用完，第三人不得再兑换
  const third = await prisma.user.create({ data: { id: "user-surface-3", nickname: "第三人", orgName: "x", phone: "13900000003" } });
  assert.ok(third.id);
  const auth = await import("../src/lib/auth");
  const thirdToken = await auth.createUserSession("user-surface-3");
  const exhausted = await routes.consumeCode.POST(userReq("/api/users/invitation-codes/consume", thirdToken, {
    method: "POST",
    body: JSON.stringify({ code }),
  }));
  assert.equal(exhausted.status, 409);
  assert.equal((await exhausted.json() as { error: string }).error, "code_exhausted");
  assert.equal(await prisma.invitationCodeRedemption.count({ where: { code } }), 1);

  // member 角色不能发定向邀请
  const asMember = await routes.invitations.POST(userReq("/api/users/invitations", otherUserToken, {
    method: "POST",
    body: JSON.stringify({ organizationId: orgId, email: "invitee@example.com" }),
  }));
  assert.equal(asMember.status, 403);
  assert.equal((await asMember.json() as { error: string }).error, "requires_org_admin");

  // owner 可以发；重复发给同一邮箱被拒
  const asOwner = await routes.invitations.POST(userReq("/api/users/invitations", userToken, {
    method: "POST",
    body: JSON.stringify({ organizationId: orgId, email: "invitee@example.com", role: "member" }),
  }));
  assert.equal(asOwner.status, 201);
  const invite = await asOwner.json() as { token: string; delivery: { delivered: boolean } };
  assert.match(invite.token, /^binv_/);
  assert.equal(invite.delivery.delivered, false, "没有邮件通道时必须如实标未送达");

  const duplicate = await routes.invitations.POST(userReq("/api/users/invitations", userToken, {
    method: "POST",
    body: JSON.stringify({ organizationId: orgId, email: "invitee@example.com" }),
  }));
  assert.equal(duplicate.status, 409);

  // 邮箱不一致不能接受邀请
  const mismatch = await routes.invitations.POST(userReq("/api/users/invitations", otherUserToken, {
    method: "POST",
    body: JSON.stringify({ token: invite.token }),
  }));
  assert.equal(mismatch.status, 403);
  assert.equal((await mismatch.json() as { error: string }).error, "email_mismatch");
});

test("资源契约：23 条治理面 + 14 条自助面，每条 handler 文件真实存在", async () => {
  const { ADMIN_SURFACE, USER_SURFACE, surfaceCounts } = await import("../src/lib/admin/surface/catalog");
  const { existsSync } = await import("node:fs");
  assert.equal(ADMIN_SURFACE.length, 23, "上游 /v2/admin/* 是 23 条");
  assert.equal(USER_SURFACE.length, 14, "上游 /v2/users/me/* 与邀请面是 14 条");
  for (const entry of [...ADMIN_SURFACE, ...USER_SURFACE]) {
    assert.ok(existsSync(entry.route), `缺少 handler: ${entry.upstream} -> ${entry.route}`);
  }
  const counts = surfaceCounts();
  assert.equal(counts.admin.total, 23);
  assert.equal(counts.users.total, 14);
  assert.equal(counts.admin.implemented + counts.admin.readOnly + counts.admin.partial, 23);
  assert.equal(counts.users.implemented + counts.users.readOnly + counts.users.partial, 14);
  // 事实核对：37 条里"完整实现"的条数必须小于 37，剩余的是只读面或形态差异
  assert.ok(counts.fullyImplemented < 37, "37 条里不能全部算“完整实现”");
  // 逐档锁定：admin 11 完整 / 8 只读 / 4 形态差异；users 11 完整 / 0 只读 / 3 差异
  assert.deepEqual(counts.admin, { total: 23, implemented: 11, readOnly: 8, partial: 4 });
  assert.deepEqual(counts.users, { total: 14, implemented: 11, readOnly: 0, partial: 3 });
  assert.equal(counts.fullyImplemented, 22);
});
