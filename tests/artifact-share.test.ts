import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type * as ShareLib from "../src/lib/shares/artifact-share";

/**
 * 逐文件分享（对齐上游 artifact-shares）。
 *
 * 钉住的是四态语义而不是 SQL：
 *   - 非授权查看者拿不到文件名（`not_shared_with_viewer` 时 files 必须为空）；
 *   - 撤销是立即的，字节通道同样 410；
 *   - 行在字节没了是 `gone`，不是 404 也不是 available；
 *   - `task_link` 从 `ProjectFile.sourceRef` 反查到产生它的会话。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-share-"));
const dbFile = join(testDirectory, "share.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-share-${suffix}`;
const GRANTEE = `u-share-grantee-${suffix}`;
const STRANGER = `u-share-stranger-${suffix}`;
const COLLEAGUE = `u-share-colleague-${suffix}`;
const PROJECT = `p-share-${suffix}`;
const CONV = `c-share-${suffix}`;
const ORG = `org-share-${suffix}`;

let prisma: PrismaClient;
let lib: typeof ShareLib;
let blobPath: (parts: string[]) => string;

async function seedFile(input: { id: string; name: string; relPath: string; sourceRef?: string; projectId?: string }) {
  const full = blobPath(input.relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, `bytes:${input.id}`);
  return prisma.projectFile.create({
    data: {
      id: input.id,
      projectId: input.projectId ?? PROJECT,
      kind: "data",
      name: input.name,
      relPath: input.relPath,
      mime: "text/csv",
      size: BigInt(`bytes:${input.id}`.length),
      uploadMethod: "direct",
      byteFidelity: "exact",
      sourceRef: input.sourceRef ?? "",
    },
  });
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  const db = await import("../src/lib/db");
  prisma = db.prisma;
  lib = await import("../src/lib/shares/artifact-share");
  blobPath = (await import("../src/lib/files")).blobPath;

  for (const [id, phone] of [[OWNER, "13600000001"], [GRANTEE, "13600000002"], [STRANGER, "13600000003"], [COLLEAGUE, "13600000004"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "分享项目" } });
  await prisma.conversation.create({ data: { id: CONV, userId: OWNER, projectId: PROJECT, title: "钙信号分析" } });
  // OWNER / GRANTEE / COLLEAGUE 同组织（team workspace）；STRANGER 没有组织 = 个人工作区。
  await prisma.organization.create({ data: { id: ORG, name: "lab", slug: ORG, ownerUserId: OWNER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `om-${suffix}-1`, organizationId: ORG, userId: OWNER, role: "owner" },
      { id: `om-${suffix}-2`, organizationId: ORG, userId: COLLEAGUE, role: "member" },
      { id: `om-${suffix}-3`, organizationId: ORG, userId: GRANTEE, role: "member" },
    ],
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("artifact share", () => {
  const rel = `${OWNER}/${PROJECT}/out/${CONV}/steps.csv`;

  it("creates a people-share and exposes task_link from sourceRef", async () => {
    await seedFile({ id: "sh1", name: "steps.csv", relPath: rel, sourceRef: `kernel-turn:${CONV}` });
    const created = await lib.createArtifactShare({
      userId: OWNER,
      kind: "session_result",
      artifactIds: ["sh1"],
      audience: "people",
      granteeUserIds: [GRANTEE],
    });
    assert.equal(created.state, "available");
    assert.equal(created.fileCount, 1);

    const view = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: GRANTEE });
    assert.equal(view.state, "available");
    assert.equal(view.files.length, 1);
    assert.equal(view.files[0].name, "steps.csv");
    assert.deepEqual(view.files[0].taskLink, { projectId: PROJECT, conversationId: CONV });
    assert.equal(view.files[0].taskName, "钙信号分析");
    assert.equal(view.files[0].projectName, "分享项目");
    assert.equal(view.files[0].downloadUrl, `/api/shared/artifacts/${created.shareId}/files/0`);
    assert.equal(view.canCopy, true);
  });

  it("hides names and bytes from an ungranted viewer", async () => {
    const created = await lib.createArtifactShare({
      userId: OWNER, kind: "session_result", artifactIds: ["sh1"], audience: "people", granteeUserIds: [GRANTEE],
    });
    for (const viewer of [STRANGER, null]) {
      const view = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: viewer });
      assert.equal(view.state, "not_shared_with_viewer");
      assert.deepEqual(view.files, [], "no file names may leak to an ungranted viewer");
      assert.equal(view.canCopy, false);
    }
    await assert.rejects(
      () => lib.readSharedArtifactFile({ shareId: created.shareId, index: 0, viewerUserId: STRANGER }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.status === 403,
    );
  });

  it("opens workspace shares to colleagues but not to outsiders", async () => {
    const created = await lib.createArtifactShare({
      userId: OWNER, kind: "project_file", artifactIds: ["sh1"], audience: "workspace",
    });
    const colleague = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: COLLEAGUE });
    assert.equal(colleague.state, "available");
    const stranger = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: STRANGER });
    assert.equal(stranger.state, "not_shared_with_viewer");
  });

  it("revokes immediately on both the metadata and the byte channel", async () => {
    const created = await lib.createArtifactShare({
      userId: OWNER, kind: "session_result", artifactIds: ["sh1"], audience: "people", granteeUserIds: [GRANTEE],
    });
    const revoked = await lib.revokeArtifactShare({ userId: OWNER, shareId: created.shareId });
    assert.equal(revoked.state, "revoked");

    const view = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: GRANTEE });
    assert.equal(view.state, "revoked");
    assert.deepEqual(view.files, []);
    await assert.rejects(
      () => lib.readSharedArtifactFile({ shareId: created.shareId, index: 0, viewerUserId: GRANTEE }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.status === 410,
    );
    // 别人的分享撤不掉，且不暴露存在性。
    await assert.rejects(
      () => lib.revokeArtifactShare({ userId: GRANTEE, shareId: created.shareId }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.status === 404,
    );
  });

  it("reports gone when the row survives but the bytes do not", async () => {
    await seedFile({ id: "sh-gone", name: "gone.csv", relPath: `${OWNER}/${PROJECT}/out/${CONV}/gone.csv` });
    const created = await lib.createArtifactShare({
      userId: OWNER, kind: "session_result", artifactIds: ["sh-gone"], audience: "people", granteeUserIds: [GRANTEE],
    });
    rmSync(blobPath(`${OWNER}/${PROJECT}/out/${CONV}/gone.csv`.split("/")), { force: true });
    const view = await lib.readArtifactShare({ shareId: created.shareId, viewerUserId: GRANTEE });
    assert.equal(view.state, "gone");
    assert.equal(view.goneCount, 1);
    assert.equal(view.files[0].present, false);
    await assert.rejects(
      () => lib.readSharedArtifactFile({ shareId: created.shareId, index: 0, viewerUserId: GRANTEE }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.status === 410,
    );
  });

  it("enforces ownership on create and filters the list by artifact", async () => {
    await assert.rejects(
      () => lib.createArtifactShare({ userId: GRANTEE, kind: "session_result", artifactIds: ["sh1"], audience: "workspace" }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.code === "artifact_not_found",
    );
    await assert.rejects(
      () => lib.createArtifactShare({ userId: OWNER, kind: "session_result", artifactIds: ["sh1"], audience: "people", granteeUserIds: [] }),
      (error: unknown) => error instanceof lib.ArtifactShareError && error.code === "grantee_required",
    );
    const all = await lib.listArtifactShares({ userId: OWNER });
    assert.ok(all.length >= 3);
    const filtered = await lib.listArtifactShares({ userId: OWNER, artifactId: "sh-gone" });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].fileCount, 1);
  });

  it("refuses to share from a personal workspace (upstream returns 403 too)", async () => {
    // STRANGER 没有任何 active 组织 = personal workspace。
    await assert.rejects(
      () => lib.createArtifactShare({ userId: STRANGER, kind: "project_file", artifactIds: ["sh1"], audience: "workspace" }),
      (error: unknown) => error instanceof lib.ArtifactShareError
        && error.code === "sharing_disabled_for_workspace" && error.status === 403,
    );
  });

  it("honours only_admins_can_share_projects_with_workspace", async () => {
    await prisma.organization.update({
      where: { id: ORG },
      data: { settingsJson: JSON.stringify({ only_admins_can_share_projects_with_workspace: true }) },
    });
    const capability = await (await import("../src/lib/organizations/sharing")).sharingCapability(COLLEAGUE);
    assert.equal(capability.enabled, true);
    assert.equal(capability.canShareWithWorkspace, false, "a plain member loses workspace-wide sharing");
    // 组织管理员（owner）不受影响，个人定向分享也不受这条开关限制。
    const admin = await (await import("../src/lib/organizations/sharing")).sharingCapability(OWNER);
    assert.equal(admin.canShareWithWorkspace, true);
    const personal = await lib.createArtifactShare({
      userId: OWNER, kind: "session_result", artifactIds: ["sh1"], audience: "people", granteeUserIds: [GRANTEE],
    });
    assert.equal(personal.state, "available");
    await prisma.organization.update({ where: { id: ORG }, data: { settingsJson: "{}" } });
  });
});
