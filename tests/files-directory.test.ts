import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { GET as TreeGet } from "../src/app/api/projects/[id]/files/tree/route";
import type { PATCH as FilePatch } from "../src/app/api/files/[id]/route";
import type { POST as BulkPost } from "../src/app/api/files/bulk-delete/route";

/**
 * 文件目录面（对齐上游 `files/tree` / `PATCH files/{id}` / `files/bulk-delete`）。
 *
 * 钉住的是：
 *   - 树按 relPath 剩余段聚合，目录在前、名称升序，隐藏产物不出现；
 *   - 树的每一条都过任务级可见性：共享项目里看得到「已共享任务」的文件，
 *     看不到别人私有任务的文件；
 *   - 重命名同时改 name 与 relPath 末段，字节跟着搬，重名 409，viewer 403；
 *   - 批量删除整批原子：任一条不可写则 403 且数据库一行不动。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-files-dir-"));
const dbFile = join(testDirectory, "files-dir.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-dir-owner-${suffix}`;
const VIEWER = `u-dir-viewer-${suffix}`;
const OUTSIDER = `u-dir-outsider-${suffix}`;
const OTHER = `u-dir-other-${suffix}`;
const PROJECT = `p-dir-${suffix}`;
const OTHER_PROJECT = `p-dir-other-${suffix}`;

let prisma: PrismaClient;
let treeGet: typeof TreeGet;
let filePatch: typeof FilePatch;
let bulkPost: typeof BulkPost;
let blobPath: (parts: string[]) => string;
let ownerToken = "";
let viewerToken = "";
let outsiderToken = "";

type TreeNode = {
  name: string;
  path: string;
  kind: "dir" | "file";
  children?: TreeNode[];
  fileId?: string;
};

async function seedBlob(relPath: string, text: string) {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, text);
}

async function fileRow(input: {
  id: string;
  projectId?: string;
  relPath: string;
  kind?: string;
  name?: string;
  sourceRef?: string;
}) {
  const full = blobPath(input.relPath.split("/"));
  let size = 0;
  try {
    size = (await readFile(full)).byteLength;
  } catch {
    size = 0;
  }
  return prisma.projectFile.create({
    data: {
      id: input.id,
      projectId: input.projectId ?? PROJECT,
      kind: input.kind ?? "data",
      name: input.name ?? input.relPath.split("/").pop() ?? "f",
      relPath: input.relPath,
      mime: input.kind === "folder" ? "inode/directory" : "text/plain",
      size: BigInt(size),
      sourceRef: input.sourceRef ?? "",
      uploadMethod: "direct",
      byteFidelity: "exact",
    },
  });
}

function auth(token: string) {
  return { authorization: "Bearer " + token };
}

function findNode(nodes: TreeNode[], name: string): TreeNode | undefined {
  return nodes.find((node) => node.name === name);
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  prisma = (await import("../src/lib/db")).prisma;
  treeGet = (await import("../src/app/api/projects/[id]/files/tree/route")).GET;
  filePatch = (await import("../src/app/api/files/[id]/route")).PATCH;
  bulkPost = (await import("../src/app/api/files/bulk-delete/route")).POST;
  blobPath = (await import("../src/lib/files")).blobPath;

  for (const [id, phone] of [
    [OWNER, "13600000101"],
    [VIEWER, "13600000102"],
    [OUTSIDER, "13600000103"],
    [OTHER, "13600000104"],
  ] as const) {
    await prisma.user.create({ data: { id, nickname: id, orgName: "test", phone } });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "文件目录项目" } });
  await prisma.project.create({ data: { id: OTHER_PROJECT, userId: OTHER, name: "别人的项目" } });
  await prisma.projectMember.create({ data: { projectId: PROJECT, userId: VIEWER, role: "viewer" } });

  // 已共享给项目的任务：viewer 能读到它的产物。
  await prisma.conversation.create({
    data: { id: "shared-task", userId: OWNER, projectId: PROJECT, sharedWithProjectId: PROJECT, title: "共享任务" },
  });

  // 项目根下的普通文件（非任务产物）：项目成员按角色可读。
  await fileRow({ id: "root-notes", relPath: `${OWNER}/${PROJECT}/in/notes.txt` });
  await fileRow({ id: "viewer-file", relPath: `${OWNER}/${PROJECT}/in/viewer-notes.txt` });
  // 私有任务的产物：没有 Conversation 行，只有 owner 能读。
  await fileRow({ id: "private-task-file", relPath: `${OWNER}/${PROJECT}/out/private-task/a.png` });
  // 已共享任务的产物：项目 viewer 能读。
  await fileRow({ id: "shared-task-file", relPath: `${OWNER}/${PROJECT}/out/shared-task/report.csv` });
  // 运行态产物：任何列表都不出现。
  await fileRow({ id: "hidden-trace", relPath: `${OWNER}/${PROJECT}/out/private-task/execution_trace_1.ipynb` });
  // 文件夹行：relPath 末段是内部 id，展示名走 name 列。
  await fileRow({ id: "folder-row", relPath: `${OWNER}/${PROJECT}/folders/folder-row`, kind: "folder", name: "上传目录" });
  // 别人的项目文件：OWNER 不可写。
  await fileRow({ id: "foreign-file", projectId: OTHER_PROJECT, relPath: `${OTHER}/${OTHER_PROJECT}/in/foreign.txt` });

  const { createUserSession } = await import("../src/lib/auth");
  ownerToken = await createUserSession(OWNER);
  viewerToken = await createUserSession(VIEWER);
  outsiderToken = await createUserSession(OUTSIDER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(join(process.cwd(), "blobs", OTHER), { recursive: true, force: true }); } catch { /* ignore */ }
});

async function tree(token: string, path = "") {
  return treeGet(
    new Request(`http://localhost/api/projects/${PROJECT}/files/tree${path ? `?path=${encodeURIComponent(path)}` : ""}`, {
      headers: auth(token),
    }),
    { params: Promise.resolve({ id: PROJECT }) },
  );
}

function patch(id: string, body: unknown, token: string) {
  return filePatch(
    new Request(`http://localhost/api/files/${id}`, {
      method: "PATCH",
      headers: { ...auth(token), "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

function bulk(ids: unknown, token: string) {
  return bulkPost(
    new Request("http://localhost/api/files/bulk-delete", {
      method: "POST",
      headers: { ...auth(token), "content-type": "application/json" },
      body: JSON.stringify({ ids }),
    }),
  );
}

describe("file directory tree", () => {
  it("nests out/<conversationId>/<file> under the project root", async () => {
    const res = await tree(ownerToken);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control") ?? "", /private, no-store/);
    const data = (await res.json()) as { nodes: TreeNode[]; truncated: boolean };
    assert.equal(data.truncated, false);

    const out = findNode(data.nodes, "out");
    assert.ok(out && out.kind === "dir", "out must be a directory node");
    assert.equal(out.path, "out");
    const conversation = out.children?.find((node) => node.name === "private-task");
    assert.ok(conversation && conversation.kind === "dir");
    const image = conversation.children?.find((node) => node.name === "a.png");
    assert.ok(image && image.kind === "file");
    assert.equal(image.path, "out/private-task/a.png");
    assert.equal(image.fileId, "private-task-file");

    // 目录在前、名称升序：folders → in → out。
    assert.deepEqual(data.nodes.map((node) => [node.name, node.kind]), [
      ["folders", "dir"],
      ["in", "dir"],
      ["out", "dir"],
    ]);
    // 显式文件夹行用 name 列展示，而不是随机 id。
    const folders = findNode(data.nodes, "folders");
    assert.equal(folders?.children?.[0]?.name, "上传目录");
  });

  it("hides execution_trace*.ipynb artifacts", async () => {
    const data = (await (await tree(ownerToken)).json()) as { nodes: TreeNode[] };
    const out = findNode(data.nodes, "out");
    const conversation = out?.children?.find((node) => node.name === "private-task");
    assert.deepEqual(conversation?.children?.map((node) => node.name), ["a.png"]);
  });

  it("filters each entry by task visibility, not only by project role", async () => {
    const data = (await (await tree(viewerToken)).json()) as { nodes: TreeNode[] };
    const out = findNode(data.nodes, "out");
    // viewer 只看到已共享任务的产物；私有任务目录整个不出现。
    assert.deepEqual(out?.children?.map((node) => node.name), ["shared-task"]);
    const shared = out?.children?.[0];
    assert.deepEqual(shared?.children?.map((node) => node.name), ["report.csv"]);
    // 普通输入文件仍可见。
    assert.ok(findNode(data.nodes, "in"));
  });

  it("rejects traversal paths and absolute paths with 400", async () => {
    for (const bad of ["../etc", "out/../../x", "/etc", "C:/windows", "out\\private-task"]) {
      assert.equal((await tree(ownerToken, bad)).status, 400, bad);
    }
  });

  it("returns 404 when the caller cannot read the project", async () => {
    const res = await treeGet(
      new Request(`http://localhost/api/projects/${PROJECT}/files/tree`, { headers: auth(outsiderToken) }),
      { params: Promise.resolve({ id: PROJECT }) },
    );
    assert.equal(res.status, 404);
  });
});

describe("file rename", () => {
  it("renames a file and keeps name and relPath tail in sync", async () => {
    const rel = `${OWNER}/${PROJECT}/in/rename-me.txt`;
    await seedBlob(rel, "hello");
    await fileRow({ id: "rename-me", relPath: rel });

    const res = await patch("rename-me", { name: "renamed.txt" }, ownerToken);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; file: { name: string; relPath: string } };
    assert.equal(body.file.name, "renamed.txt");
    assert.ok(body.file.relPath.endsWith("/renamed.txt"));
    assert.equal(body.file.relPath, `${OWNER}/${PROJECT}/in/renamed.txt`);

    assert.equal(await readFile(blobPath(body.file.relPath.split("/")), "utf8"), "hello");
    assert.equal(existsSync(blobPath(rel.split("/"))), false, "old bytes must be moved");
  });

  it("returns 409 when the target name already exists in the same directory", async () => {
    await fileRow({ id: "clash-a", relPath: `${OWNER}/${PROJECT}/in/clash-a.txt` });
    await fileRow({ id: "clash-b", relPath: `${OWNER}/${PROJECT}/in/clash-b.txt` });

    const res = await patch("clash-a", { name: "clash-b.txt" }, ownerToken);
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as { error: string }).error, "file_name_conflict");
    const row = await prisma.projectFile.findUniqueOrThrow({ where: { id: "clash-a" } });
    assert.ok(row.relPath.endsWith("/clash-a.txt"));
  });

  it("refuses a project viewer with 403 project_read_only", async () => {
    const res = await patch("viewer-file", { name: "hijacked.txt" }, viewerToken);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: string }).error, "project_read_only");
    const row = await prisma.projectFile.findUniqueOrThrow({ where: { id: "viewer-file" } });
    assert.ok(row.relPath.endsWith("/viewer-notes.txt"));
  });

  it("rejects path separators, traversal and hidden artifact names", async () => {
    for (const bad of ["../x.txt", "a/b.txt", "a\\b.txt", "", "execution_trace_x.ipynb"]) {
      const res = await patch("root-notes", { name: bad }, ownerToken);
      assert.equal(res.status, 400, bad);
    }
  });
});

describe("bulk delete", () => {
  it("rejects more than 100 ids and empty arrays", async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `bulk-${i}`);
    let res = await bulk(tooMany, ownerToken);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "too_many_ids");

    res = await bulk([], ownerToken);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "ids_required");
  });

  it("deletes everything or nothing: one unwritable id keeps the batch intact", async () => {
    await fileRow({ id: "atomic-a", relPath: `${OWNER}/${PROJECT}/in/atomic-a.txt` });
    await fileRow({ id: "atomic-b", relPath: `${OWNER}/${PROJECT}/in/atomic-b.txt` });

    const res = await bulk(["atomic-a", "foreign-file", "atomic-b"], ownerToken);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: string; deleted: string[]; denied: string[] };
    assert.equal(body.error, "forbidden");
    assert.deepEqual(body.deleted, []);
    assert.deepEqual(body.denied, ["foreign-file"]);
    assert.equal(await prisma.projectFile.count({ where: { id: { in: ["atomic-a", "atomic-b"] } } }), 2);
    assert.equal(await prisma.projectFile.count({ where: { id: "foreign-file" } }), 1);
  });

  it("deletes a fully writable batch and clears its bytes", async () => {
    const relA = `${OWNER}/${PROJECT}/in/bulk-a.txt`;
    const relB = `${OWNER}/${PROJECT}/in/bulk-b.txt`;
    await seedBlob(relA, "a");
    await seedBlob(relB, "b");
    await fileRow({ id: "bulk-a", relPath: relA });
    await fileRow({ id: "bulk-b", relPath: relB });

    const res = await bulk(["bulk-a", "bulk-b"], ownerToken);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { deleted: string[]; denied: string[] };
    assert.deepEqual(body.deleted, ["bulk-a", "bulk-b"]);
    assert.deepEqual(body.denied, []);
    assert.equal(await prisma.projectFile.count({ where: { id: { in: ["bulk-a", "bulk-b"] } } }), 0);
    assert.equal(existsSync(blobPath(relA.split("/"))), false);
    assert.equal(existsSync(blobPath(relB.split("/"))), false);
  });
});
