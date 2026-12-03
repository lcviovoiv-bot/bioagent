import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * 项目结果发布（proposals → publish → publications → unpublish）与任务分组。
 *
 * 这两条链路的状态都在 SQLite 里（版本号、归属、排序），用临时库真跑一遍，
 * 比 mock 出来更有价值：`revisionsJson` 与 `version` 必须始终一致，分组删除必须
 * 把组内任务退回未分组 —— 这两点只有在真表结构上才能验证。
 */
test("project results publish chain and task groups behave like the upstream contract", async () => {
  const dir = await mkdtemp(join(tmpdir(), "project-results-"));
  const database = join(dir, "test.db");
  new DatabaseSync(database).close();
  Object.assign(process.env, {
    DATABASE_URL: "file:" + database.replaceAll("\\", "/"),
    NODE_ENV: "test",
    BIOMNI_CONTROL_PROXY: "0",
    BIOMNI_TEST_MODE: "1",
  });
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { stdio: "pipe" });

  const { prisma } = await import("../src/lib/db");
  const results = await import("../src/lib/projects/results");
  const groups = await import("../src/lib/projects/groups");

  try {
    await prisma.user.create({ data: { id: "u1", nickname: "u1", orgName: "", phone: "t-u1" } });
    await prisma.project.create({ data: { id: "p1", name: "P1", userId: "u1" } });

    const [r1, r2] = [
      await prisma.projectFile.create({
        data: { projectId: "p1", name: "de.csv", kind: "output", size: 10n, sha256: "a", relPath: "u1/p1/out/conv1/de.csv" },
      }),
      await prisma.projectFile.create({
        data: { projectId: "p1", name: "go.csv", kind: "output", size: 20n, sha256: "b", relPath: "u1/p1/out/conv1/go.csv" },
      }),
    ];
    // 非 out/ 的文件不参与结果发布（那是用户上传，不是任务产物）。
    const rawUpload = await prisma.projectFile.create({
      data: { projectId: "p1", name: "raw.csv", kind: "input", size: 5n, relPath: "u1/p1/in/raw.csv" },
    });

    // ---- proposals：out/ 下未发布未忽略的产物 ----
    let view = await results.listProjectResults("p1");
    assert.deepEqual(view.proposals.map((p) => p.name).sort(), ["de.csv", "go.csv"]);
    assert.equal(view.publications.length, 0);
    assert.equal(view.proposals[0].conversationId, "conv1");

    // 用户上传（in/）不是任务产物：按 id 直接发布会把"结果"变成"文件"的同义词。
    const notResult = await results.publishProjectResult({ projectId: "p1", fileId: rawUpload.id, userId: "u1" });
    assert.equal(notResult.ok, false);
    assert.equal(!notResult.ok && notResult.error, "not_a_result");

    // ---- publish：升版本，revisions 与 version 同步 ----
    const first = await results.publishProjectResult({ projectId: "p1", fileId: r1.id, userId: "u1" });
    assert.ok(first.ok);
    assert.equal(first.publication.version, 1);
    assert.equal(first.publication.revisions.length, 1);
    assert.equal(first.publication.publishedByUserId, "u1");

    const second = await results.publishProjectResult({ projectId: "p1", fileId: r1.id, userId: "u1" });
    assert.ok(second.ok);
    assert.equal(second.publication.version, 2);
    assert.equal(second.publication.revisions.length, 2);
    assert.equal(second.publication.revisions[1].version, 2);

    view = await results.listProjectResults("p1");
    assert.deepEqual(view.publications.map((p) => p.name), ["de.csv"]);
    assert.deepEqual(view.proposals.map((p) => p.name), ["go.csv"]);

    // ---- dismiss：不再作为提案出现，也不进 publications ----
    const dismissed = await results.dismissProjectResult({ projectId: "p1", fileId: r2.id });
    assert.ok(dismissed.ok);
    view = await results.listProjectResults("p1");
    assert.equal(view.proposals.length, 0);
    assert.equal(view.publications.length, 1);
    // 忽略的提案即使被再发布，也不该残留 dismissedAt。
    const rePublished = await results.publishProjectResult({ projectId: "p1", fileId: r2.id, userId: "u1" });
    assert.ok(rePublished.ok);
    assert.equal(rePublished.publication.version, 1);
    const row = await prisma.projectPublication.findUnique({
      where: { projectId_relPath: { projectId: "p1", relPath: "u1/p1/out/conv1/go.csv" } },
    });
    assert.equal(row?.dismissedAt, null);

    // ---- unpublish：撤下但保留版本历史，提案重新出现 ----
    const unpublished = await results.unpublishProjectResult({ projectId: "p1", publicationId: first.publication.id });
    assert.ok(unpublished.ok);
    view = await results.listProjectResults("p1");
    assert.deepEqual(view.publications.map((p) => p.name), ["go.csv"]);
    const back = view.proposals.find((p) => p.name === "de.csv");
    assert.ok(back);
    assert.equal(back!.previouslyPublished, true);
    const kept = await prisma.projectPublication.findUnique({ where: { id: first.publication.id } });
    assert.equal(kept?.version, 2);
    assert.equal(results.toPublicationDTO(kept!).revisions.length, 2);

    // ---- groups：建立 / 同名拒绝 / 归组 / 重排 / 删除退回未分组 ----
    const created = await groups.createProjectGroup("p1", "  Cohort  A  ");
    assert.ok(created.ok);
    assert.equal(created.value.name, "Cohort A");
    const duplicate = await groups.createProjectGroup("p1", "Cohort A");
    assert.equal(duplicate.ok, false);
    assert.equal(!duplicate.ok && duplicate.error, "name_taken");

    const secondGroup = await groups.createProjectGroup("p1", "Cohort B");
    assert.ok(secondGroup.ok);
    assert.deepEqual((await groups.listProjectGroups("p1")).map((g) => g.name), ["Cohort A", "Cohort B"]);

    const reordered = await groups.reorderProjectGroups("p1", [secondGroup.value.id, created.value.id]);
    assert.ok(reordered.ok);
    assert.deepEqual(reordered.value.map((g) => g.name), ["Cohort B", "Cohort A"]);

    const conversation = await prisma.conversation.create({ data: { userId: "u1", projectId: "p1", title: "task" } });
    const moved = await groups.moveConversationToGroup({
      conversationId: conversation.id,
      projectId: "p1",
      groupId: created.value.id,
    });
    assert.ok(moved.ok);
    assert.equal((await prisma.conversation.findUnique({ where: { id: conversation.id } }))?.groupId, created.value.id);

    // 分组必须属于同一项目：跨项目 id 一律拒绝，不能把任务挂到别人的分组上。
    const rejected = await groups.moveConversationToGroup({
      conversationId: conversation.id,
      projectId: "p1",
      groupId: "not-a-group",
    });
    assert.equal(rejected.ok, false);

    await groups.deleteProjectGroup("p1", created.value.id);
    assert.equal((await prisma.conversation.findUnique({ where: { id: conversation.id } }))?.groupId, "");
    assert.equal((await prisma.conversation.findUnique({ where: { id: conversation.id } }))?.id, conversation.id);

    // 入参校验：空白名、超长名都直接拒绝，而不是悄悄落一列空字符串。
    assert.equal(groups.parseGroupName("   ").ok, false);
    assert.equal(groups.parseGroupName("x".repeat(groups.GROUP_NAME_MAX + 1)).ok, false);
  } finally {
    const { prisma: client } = await import("../src/lib/db");
    await client.$disconnect();
    await rm(dir, { recursive: true, force: true });
  }
});
