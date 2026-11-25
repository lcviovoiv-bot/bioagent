import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

/**
 * 项目协作访问（对齐上游 `projects/{id}/members` + `workspace-access`）。
 *
 * 钉住的是「谁能看到什么」：
 *   - 归属人 owner；成员 viewer/editor；工作区可见只对同组织成员成立；
 *   - 改成员与改可见性只有归属人能做；
 *   - 成员必须与归属人同组织（上游选择器就是从组织成员里筛）；
 *   - 组织开关只限制「分享给整个工作区」，不限制「邀请指定人」。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-access-"));
const dbFile = join(testDirectory, "access.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-acc-owner-${suffix}`;
const MATE = `u-acc-mate-${suffix}`;
const OUTSIDER = `u-acc-outsider-${suffix}`;
const SOLO = `u-acc-solo-${suffix}`;
const PROJECT = `p-acc-${suffix}`;
const SOLO_PROJECT = `p-acc-solo-${suffix}`;
const ORG = `org-acc-${suffix}`;

let prisma: PrismaClient;
let access: typeof import("../src/lib/projects/access");
let members: typeof import("../src/lib/projects/members");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  access = await import("../src/lib/projects/access");
  members = await import("../src/lib/projects/members");

  for (const [id, phone] of [[OWNER, "13500000001"], [MATE, "13500000002"], [OUTSIDER, "13500000003"], [SOLO, "13500000004"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "协作项目" } });
  await prisma.project.create({ data: { id: SOLO_PROJECT, userId: SOLO, name: "个人项目" } });
  await prisma.organization.create({ data: { id: ORG, name: "lab", slug: ORG, ownerUserId: OWNER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `am-${suffix}-1`, organizationId: ORG, userId: OWNER, role: "owner" },
      { id: `am-${suffix}-2`, organizationId: ORG, userId: MATE, role: "member" },
    ],
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
});

describe("project access", () => {
  it("gives the owner full rights and nobody else implicit access", async () => {
    const owner = await access.resolveProjectAccess(OWNER, PROJECT);
    assert.equal(owner?.role, "owner");
    assert.equal(access.canWriteProject(owner!.role), true);
    const outsider = await access.resolveProjectAccess(OUTSIDER, PROJECT);
    assert.equal(outsider?.role, "none");
    assert.equal(access.canReadProject(outsider!.role), false);
  });

  it("adds a colleague as viewer, then as editor", async () => {
    const added = await members.upsertProjectMember(OWNER, PROJECT, { userId: MATE, role: "viewer" });
    assert.equal(added.role, "viewer");
    assert.equal((await access.resolveProjectAccess(MATE, PROJECT))?.role, "viewer");

    await members.upsertProjectMember(OWNER, PROJECT, { userId: MATE, role: "editor" });
    assert.equal((await access.resolveProjectAccess(MATE, PROJECT))?.role, "editor");
    assert.equal(access.canWriteProject("editor"), true);
    assert.equal((await members.listProjectMembers(OWNER, PROJECT)).members.length, 1);

    await members.removeProjectMember(OWNER, PROJECT, MATE);
    assert.equal((await access.resolveProjectAccess(MATE, PROJECT))?.role, "none");
  });

  it("refuses members outside the workspace and non-owner mutations", async () => {
    await assert.rejects(
      () => members.upsertProjectMember(OWNER, PROJECT, { userId: OUTSIDER, role: "viewer" }),
      (error: unknown) => error instanceof members.ProjectMemberError && error.code === "user_not_in_workspace",
    );
    await members.upsertProjectMember(OWNER, PROJECT, { userId: MATE, role: "viewer" });
    await assert.rejects(
      () => members.upsertProjectMember(MATE, PROJECT, { userId: MATE, role: "editor" }),
      (error: unknown) => error instanceof members.ProjectMemberError && error.code === "project_owner_required",
    );
    await assert.rejects(
      () => members.upsertProjectMember(OWNER, PROJECT, { userId: OWNER, role: "viewer" }),
      (error: unknown) => error instanceof members.ProjectMemberError && error.code === "owner_is_not_a_member",
    );
  });

  it("lists invite candidates from the workspace, for the owner only", async () => {
    // 上一例留下 MATE 是 viewer：此时没有可邀请的人。
    const asOwner = await members.listProjectMembers(OWNER, PROJECT);
    assert.equal(asOwner.isOwner, true);
    assert.equal(asOwner.members.some((row) => row.userId === MATE), true);
    assert.equal(asOwner.candidates.length, 0);

    // 成员能看名单，但看不到「还能邀请谁」这种管理面信息。
    const asMember = await members.listProjectMembers(MATE, PROJECT);
    assert.equal(asMember.isOwner, false);
    assert.equal(asMember.candidates.length, 0);

    // 移出项目后重新出现在候选里；归属人自己永远不在候选里。
    await members.removeProjectMember(OWNER, PROJECT, MATE);
    const afterRemoval = await members.listProjectMembers(OWNER, PROJECT);
    assert.deepEqual(afterRemoval.candidates.map((row) => row.userId), [MATE]);
    assert.equal(afterRemoval.members.length, 0);
  });

  it("opens the project to the workspace only for same-org members", async () => {
    const set = await members.setWorkspaceAccess(OWNER, PROJECT, "viewer");
    assert.equal(set.role, "viewer");
    // MATE 同组织 → Everyone Viewer 生效；OUTSIDER 无组织 → 仍然 none。
    assert.equal((await access.resolveProjectAccess(MATE, PROJECT))?.role, "viewer");
    assert.equal((await access.resolveProjectAccess(OUTSIDER, PROJECT))?.role, "none");
    const cleared = await members.setWorkspaceAccess(OWNER, PROJECT, "");
    assert.equal(cleared.role, "");
    await assert.rejects(
      () => members.setWorkspaceAccess(OWNER, PROJECT, "everyone"),
      (error: unknown) => error instanceof members.ProjectMemberError && error.code === "invalid_workspace_access",
    );
  });

  it("blocks a personal workspace from inviting at all", async () => {
    await assert.rejects(
      () => members.upsertProjectMember(SOLO, SOLO_PROJECT, { userId: MATE, role: "viewer" }),
      (error: unknown) => error instanceof members.ProjectMemberError && error.code === "sharing_disabled_for_workspace",
    );
    assert.equal((await access.resolveProjectAccess(SOLO, SOLO_PROJECT))?.role, "owner");
  });
});
