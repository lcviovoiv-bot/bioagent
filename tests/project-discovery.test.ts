import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

test("project discovery follows explicit and workspace access without exposing personal drive data", async () => {
  const dir = await mkdtemp(join(tmpdir(), "project-discovery-"));
  const database = join(dir, "test.db");
  new DatabaseSync(database).close();
  Object.assign(process.env, { DATABASE_URL: "file:" + database.replaceAll("\\", "/"), NODE_ENV: "test", BIOMNI_CONTROL_PROXY: "0", BIOMNI_TEST_MODE: "1" });
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { stdio: "pipe" });
  const { prisma } = await import("../src/lib/db");
  const { createUserSession } = await import("../src/lib/auth");
  const { GET } = await import("../src/app/api/projects/route");
  try {
    const [owner, guest, outsider] = ["owner", "guest", "outsider"];
    for (const id of [owner, guest, outsider]) {
      await prisma.user.create({ data: { id, nickname: id, orgName: "", phone: "test-" + id } });
    }
    await prisma.organization.create({ data: { id: "org", name: "Test", slug: "test", ownerUserId: owner } });
    await prisma.organizationMember.createMany({ data: [owner, guest].map(userId => ({ userId, organizationId: "org" })) });
    await prisma.project.createMany({ data: [
      { id: "shared", name: "Shared", userId: owner }, { id: "personal", name: "Personal", userId: guest },
      { id: "other", name: "Other project", userId: owner },
    ] });
    await prisma.projectFile.create({ data: { projectId: "shared", name: "private.csv", kind: "input", size: 1, relPath: "owner/shared/in/private.csv" } });
    const viewerToken = await createUserSession(guest);
    const strangerToken = await createUserSession(outsider);
    const request = (query: string, token = viewerToken) => GET(new Request("http://localhost/api/projects" + query, { headers: { authorization: "Bearer " + token } }));
    async function visible(token = viewerToken) {
      const res = await request("?scope=picker", token);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control") ?? "", /private, no-store/);
      const data = await res.json() as { projects: { id: string; role: string }[] };
      return data.projects.find(project => project.id === "shared")?.role;
    }
    assert.equal(await visible(), undefined);
    assert.equal((await request("?projectId=shared")).status, 404);
    const granted = await prisma.projectMember.create({ data: { userId: guest, projectId: "shared", role: "viewer" } });
    assert.equal(await visible(), "viewer");
    assert.equal(await visible(strangerToken), undefined);
    const list = await (await request("")).json();
    assert.equal(list.project.id, "personal");
    assert.equal(list.projects.some((p: { id: string }) => p.id === "other"), false);
    assert.equal(list.projects.some((p: { id: string }) => p.id === "shared"), true);
    const page = await (await request("?projectId=shared")).json();
    assert.equal(page.project.name, "Shared");
    assert.equal(page.role, "viewer");
    assert.deepEqual(page.files, []);
    assert.deepEqual(page.datasets, []);
    assert.deepEqual((await (await request("?scope=owned")).json()).projects.map((p: { id: string }) => p.id), ["personal"]);
    await prisma.project.update({ where: { id: "shared" }, data: { workspaceAccess: "editor" } });
    assert.equal(await visible(), "viewer");
    await prisma.projectMember.delete({ where: { id: granted.id } });
    assert.equal(await visible(), "editor");
    const { listWorkbenchTasksForViewer } = await import("../src/lib/workbench/tasks");
    const { resolveConversationAccess, canWriteConversation } = await import("../src/lib/workbench/conversation-access");
    await prisma.project.update({ where: { id: "shared" }, data: { workspaceAccess: "" } });
    await prisma.conversation.create({ data: { id: "shared-task", userId: owner, projectId: "shared", sharedWithProjectId: "shared", title: "Shared task" } });
    await prisma.conversation.create({ data: { id: "personal-task", userId: guest, projectId: "personal", title: "Personal task" } });
    const admin = await prisma.projectMember.create({ data: { userId: guest, projectId: "shared", role: "admin" } });
    assert.equal(await visible(), "admin");
    const scoped = await listWorkbenchTasksForViewer(guest, 50, "shared");
    assert.deepEqual(scoped.map(task => [task.conversationId, task.shared, task.runId]), [["shared-task", true, ""]]);
    const opened = await resolveConversationAccess(guest, "shared-task");
    assert.ok(opened.kind === "ok");
    assert.equal(canWriteConversation(opened.access.role), false);
    assert.deepEqual(await listWorkbenchTasksForViewer(outsider, 50, "shared"), []);
    await prisma.projectMember.delete({ where: { id: admin.id } });
    assert.deepEqual(await listWorkbenchTasksForViewer(guest, 50, "shared"), []);
    assert.equal((await resolveConversationAccess(guest, "shared-task")).kind, "forbidden");
    await prisma.projectMember.create({ data: { userId: guest, projectId: "shared", role: "admin" } });
    await prisma.project.update({ where: { id: "shared" }, data: { workspaceAccess: "editor" } });
    await prisma.organization.update({ where: { id: "org" }, data: { status: "archived" } });
    assert.deepEqual(await listWorkbenchTasksForViewer(guest, 50, "shared"), []);
    assert.equal((await resolveConversationAccess(guest, "shared-task")).kind, "forbidden");
    assert.equal(await visible(), undefined);
    assert.equal((await request("?projectId=shared")).status, 404);
  } finally {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
