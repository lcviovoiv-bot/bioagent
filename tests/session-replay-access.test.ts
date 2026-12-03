import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

test("session replay scopes file bytes, preview choices and invitees across access changes and revocation", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-session-replay-"));
  const path = join(temp, "qa.db");
  new DatabaseSync(path).close();
  Object.assign(process.env, {
    DATABASE_URL: "file:" + path.replaceAll("\\", "/"), NODE_ENV: "test", BIOMNI_CONTROL_PROXY: "0",
    SESSION_SECRET: "isolated-replay-session-fixture",
  });
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { stdio: "pipe" });
  const { prisma } = await import("../src/lib/db");
  const { createUserSession } = await import("../src/lib/auth");
  const { writeBlob, blobPath } = await import("../src/lib/files");
  const links = await import("../src/app/api/share/route");
  const replay = await import("../src/app/api/share/[token]/route");
  const download = await import("../src/app/api/share/[token]/files/[fileId]/route");
  const owner = "qa-replay-" + randomUUID();
  const req = (method: string, session = "", body?: object, query = "") => new Request("http://localhost/api/share" + query, {
    method, headers: { "content-type": "application/json", ...(session ? { authorization: "Bearer " + session } : {}) },
    body: body && JSON.stringify(body),
  });
  try {
    const ids = [owner, "peer", "other"];
    await prisma.user.createMany({ data: ids.map((id, i) => ({ id, nickname: id, phone: "qa-" + i, orgName: "" })) });
    const [mine, peer, other] = await Promise.all(ids.map(id => createUserSession(id)));
    const org = await prisma.organization.create({ data: { name: "QA", slug: "qa", ownerUserId: owner } });
    await prisma.organizationMember.createMany({ data: ids.map(userId => ({ userId, organizationId: org.id })) });
    const project = await prisma.project.create({ data: { userId: owner, name: "QA" } });
    const task = await prisma.conversation.create({ data: { userId: owner, projectId: project.id } });
    const base = { conversationId: task.id, access: "anyone", includeFiles: true };
    const badge = () => links.GET(req("GET", mine, undefined, "?statusOnly=1&conversationId=" + task.id)).then(r => r.json());
    assert.deepEqual(await badge(), { isShared: false });
    async function file(name: string, taskId = task.id, kind = "output") {
      const parts = [owner, project.id, "out", taskId, name];
      await writeBlob(parts, "n\n3\n");
      return prisma.projectFile.create({ data: { name, kind, size: 4, projectId: project.id, relPath: parts.join("/") } });
    }
    const [csv, notebook, foreign, upload] = await Promise.all([
      file("size.csv"), file("worker-0.ipynb"), file("other.csv", "different-task"), file("input.csv", task.id, "input"),
    ]);
    const listing = await (await links.GET(req("GET", mine, undefined, "?conversationId=" + task.id))).json();
    assert.deepEqual(listing.eligibleFiles.map((f: { id: string }) => f.id).sort(), [csv.id, notebook.id].sort());
    assert.equal((await links.POST(req("POST", mine, { ...base, previewFileIds: [foreign.id] }))).status, 400);
    for (const activeFileId of [notebook.id, foreign.id, 12]) {
      const invalid = await links.POST(req("POST", mine, { ...base, previewFileIds: [csv.id], activeFileId }));
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).error, "invalid_active_file");
    }
    const created = await links.POST(req("POST", mine, { ...base, previewFileIds: [csv.id, notebook.id], activeFileId: notebook.id }));
    assert.equal(created.status, 200);
    const { link } = await created.json();
    assert.equal(link.activeFileId, notebook.id);
    assert.deepEqual(await badge(), { isShared: true });
    const metadata = (token: string, session = "") => replay.GET(req("GET", session), { params: Promise.resolve({ token }) });
    const bytes = (token: string, fileId: string, session = "") => download.GET(req("GET", session), { params: Promise.resolve({ token, fileId }) });
    const switchAccess = (session: string, access: string, invitedUserIds: string[]) =>
      links.PATCH(req("PATCH", session, { token: link.token, access, invitedUserIds }));
    const later = await file("later.csv");
    const publicView = await (await metadata(link.token)).json();
    assert.deepEqual(publicView.previewFileIds, [csv.id, notebook.id]);
    assert.equal(publicView.activeFileId, notebook.id);
    assert.deepEqual(publicView.files.map((f: { id: string }) => f.id).sort(), [csv.id, notebook.id].sort());
    assert.equal(await (await bytes(link.token, csv.id)).text(), "n\n3\n");
    for (const f of [foreign, later, upload]) assert.equal((await bytes(link.token, f.id)).status, 404);
    const legacy = await prisma.shareLink.create({ data: { token: "legacy", userId: owner, ...base } });
    assert.deepEqual((await (await metadata(legacy.token)).json()).files, []);
    const oldPreview = await prisma.shareLink.create({ data: {
      token: "legacy-preview", userId: owner, ...base,
      replayOptionsJson: JSON.stringify({ fileIds: [csv.id, notebook.id], previewFileIds: [csv.id, notebook.id] }),
    } });
    const oldView = await (await metadata(oldPreview.token)).json();
    assert.deepEqual(oldView.previewFileIds, [csv.id, notebook.id]);
    assert.equal(oldView.activeFileId, null);
    assert.equal((await bytes(legacy.token, csv.id)).status, 404);
    const excluded = await (await links.POST(req("POST", mine, { ...base, includeFiles: false }))).json();
    assert.equal((await bytes(excluded.link.token, csv.id)).status, 404);
    assert.equal((await switchAccess(peer, "invited", ["peer"])).status, 404);
    assert.equal((await switchAccess(mine, "invited", ["invalid-user"])).status, 400);
    assert.equal((await switchAccess(mine, "invited", ["peer"])).status, 200);
    for (const s of ["", other]) {
      assert.equal((await metadata(link.token, s)).status, 403);
      assert.equal((await bytes(link.token, csv.id, s)).status, 403);
    }
    const restricted = await metadata(link.token, mine);
    assert.equal(restricted.status, 200);
    assert.equal((await restricted.json()).activeFileId, notebook.id);
    await prisma.projectFile.delete({ where: { id: notebook.id } });
    const afterRemoval = await (await metadata(link.token, peer)).json();
    assert.deepEqual(afterRemoval.previewFileIds, [csv.id]);
    assert.equal(afterRemoval.activeFileId, null);
    assert.equal((await bytes(link.token, csv.id, peer)).status, 200);
    await prisma.organizationMember.deleteMany({ where: { userId: "peer" } });
    assert.equal((await bytes(link.token, csv.id, peer)).status, 403);
    assert.equal((await links.DELETE(req("DELETE", mine, undefined, "?token=" + link.token))).status, 200);
    assert.equal((await metadata(link.token, mine)).status, 404);
    assert.equal((await bytes(link.token, csv.id, mine)).status, 404);
    for (const otherLink of [excluded.link, legacy, oldPreview]) {
      assert.equal((await links.DELETE(req("DELETE", mine, undefined, "?token=" + otherLink.token))).status, 200);
    }
    assert.deepEqual(await badge(), { isShared: false });
  } finally {
    await prisma.$disconnect();
    await rm(blobPath([owner]), { force: true, recursive: true });
    await rm(temp, { force: true, recursive: true, maxRetries: 8 });
  }
});
