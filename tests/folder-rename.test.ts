import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { PATCH as FolderPatch } from "../src/app/api/files/folder/route";
import type { GET as TreeGet } from "../src/app/api/projects/[id]/files/tree/route";

/**
 * 目录重命名（对齐上游 `POST /v2/files/folders/rename`）。
 *
 * 上游走 SSE 推进度；我方是有界同步实现，钉住的是：
 *   - 隐式目录整棵子树的 `relPath` 前缀一起换，字节跟着搬家；
 *   - 显式目录行（`folders/<id>`）只改展示名，relPath 里的 id 句柄不动；
 *   - 目标冲突 409、非法 path 400、不存在 404、viewer 403 且一行不改；
 *   - 受影响行 > 500 直接 409 `folder_rename_requires_stream`，绝不改一半；
 *   - 隐藏运行态产物跟着改名，但仍然不进文件树。
 */
const tmpBase =
  process.env.BIOMNI_TEST_TMP ||
  (existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir());
const testDirectory = mkdtempSync(join(tmpBase, "biomni-folder-rename-"));
const dbFile = join(testDirectory, "folder-rename.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-frn-owner-${suffix}`;
const VIEWER = `u-frn-viewer-${suffix}`;
const OUTSIDER = `u-frn-outsider-${suffix}`;
const PROJECT = `p-frn-${suffix}`;

let prisma: PrismaClient;
let folderPatch: typeof FolderPatch;
let treeGet: typeof TreeGet;
let blobPath: (parts: string[]) => string;
let ownerToken = "";
let viewerToken = "";
let outsiderToken = "";

type TreeNode = {
  name: string;
  path: string;
  kind: "dir" | "file";
  children?: TreeNode[];
};

async function seedBlob(relPath: string, text: string) {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, text);
}

async function fileRow(input: {
  id: string;
  relPath: string;
  kind?: string;
  name?: string;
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
      projectId: PROJECT,
      kind: input.kind ?? "data",
      name: input.name ?? input.relPath.split("/").pop() ?? "f",
      relPath: input.relPath,
      mime: input.kind === "folder" ? "inode/directory" : "text/plain",
      size: BigInt(size),
      sourceRef: "",
      uploadMethod: "direct",
      byteFidelity: "exact",
    },
  });
}

function auth(token: string) {
  return { authorization: "Bearer " + token };
}

function rename(body: unknown, token = ownerToken) {
  return folderPatch(
    new Request("http://localhost/api/files/folder", {
      method: "PATCH",
      headers: { ...auth(token), "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function tree(token: string, path = "") {
  return treeGet(
    new Request(
      `http://localhost/api/projects/${PROJECT}/files/tree${path ? `?path=${encodeURIComponent(path)}` : ""}`,
      { headers: auth(token) },
    ),
    { params: Promise.resolve({ id: PROJECT }) },
  );
}

function findNode(nodes: TreeNode[], name: string): TreeNode | undefined {
  return nodes.find((node) => node.name === name);
}

async function rowPaths(prefix: string): Promise<string[]> {
  const rows = await prisma.projectFile.findMany({
    where: { projectId: PROJECT, relPath: { startsWith: prefix } },
    select: { relPath: true },
    orderBy: { relPath: "asc" },
  });
  return rows.map((row) => row.relPath);
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  prisma = (await import("../src/lib/db")).prisma;
  folderPatch = (await import("../src/app/api/files/folder/route")).PATCH;
  treeGet = (await import("../src/app/api/projects/[id]/files/tree/route")).GET;
  blobPath = (await import("../src/lib/files")).blobPath;

  for (const [id, phone] of [
    [OWNER, "13600000301"],
    [VIEWER, "13600000302"],
    [OUTSIDER, "13600000303"],
  ] as const) {
    await prisma.user.create({ data: { id, nickname: id, orgName: "test", phone } });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "目录重命名项目" } });
  await prisma.projectMember.create({ data: { projectId: PROJECT, userId: VIEWER, role: "viewer" } });

  // ① 普通隐式目录：改名后整棵子树前缀都要换。
  for (const [rel, text] of [
    [`${OWNER}/${PROJECT}/docs/a.txt`, "alpha"],
    [`${OWNER}/${PROJECT}/docs/sub/b.csv`, "x,y\n1,2\n"],
  ] as const) {
    await seedBlob(rel, text);
  }
  await fileRow({ id: "docs-a", relPath: `${OWNER}/${PROJECT}/docs/a.txt` });
  await fileRow({ id: "docs-b", relPath: `${OWNER}/${PROJECT}/docs/sub/b.csv` });

  // ② 冲突：out/taken 已经存在。
  await seedBlob(`${OWNER}/${PROJECT}/out/taken/x.txt`, "taken");
  await fileRow({ id: "taken-x", relPath: `${OWNER}/${PROJECT}/out/taken/x.txt` });
  await seedBlob(`${OWNER}/${PROJECT}/out/conv-1/a.png`, "png");
  await fileRow({ id: "conv-a", relPath: `${OWNER}/${PROJECT}/out/conv-1/a.png` });

  // ⑤ viewer 只读：in/ 下的普通文件不受任务可见性影响，读得到但写不了。
  await seedBlob(`${OWNER}/${PROJECT}/in/viewer-dir/keep.txt`, "keep");
  await fileRow({ id: "viewer-keep", relPath: `${OWNER}/${PROJECT}/in/viewer-dir/keep.txt` });

  // ⑦ 隐藏运行态产物：跟着目录改名，但不进树。
  await seedBlob(`${OWNER}/${PROJECT}/out/conv-1/execution_trace_1.ipynb`, "{}");
  await fileRow({ id: "conv-hidden", relPath: `${OWNER}/${PROJECT}/out/conv-1/execution_trace_1.ipynb` });

  // ⑧ 显式目录行：relPath 末段是句柄 id，展示名走 name 列。
  await seedBlob(`${OWNER}/${PROJECT}/folders/folder-1/notes.txt`, "note");
  await fileRow({
    id: "folder-1",
    relPath: `${OWNER}/${PROJECT}/folders/folder-1`,
    kind: "folder",
    name: "上传目录",
  });
  await fileRow({ id: "folder-1-note", relPath: `${OWNER}/${PROJECT}/folders/folder-1/notes.txt` });
  await fileRow({
    id: "folder-2",
    relPath: `${OWNER}/${PROJECT}/folders/folder-2`,
    kind: "folder",
    name: "另一个目录",
  });

  const { createUserSession } = await import("../src/lib/auth");
  ownerToken = await createUserSession(OWNER);
  viewerToken = await createUserSession(VIEWER);
  outsiderToken = await createUserSession(OUTSIDER);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("folder rename", () => {
  it("renames an implicit subtree: every relPath prefix changes and bytes move", async () => {
    const res = await rename({ path: "docs", new_name: "文献" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, renamed: 2, path: "文献" });

    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/文献/`), [
      `${OWNER}/${PROJECT}/文献/a.txt`,
      `${OWNER}/${PROJECT}/文献/sub/b.csv`,
    ]);
    const stale = await prisma.projectFile.count({
      where: { projectId: PROJECT, relPath: { startsWith: `${OWNER}/${PROJECT}/docs/` } },
    });
    assert.equal(stale, 0);

    // 字节跟着搬：新路径读得到，旧路径不再有文件。
    assert.equal(await readFile(blobPath([OWNER, PROJECT, "文献", "a.txt"]), "utf8"), "alpha");
    assert.equal(existsSync(blobPath([OWNER, PROJECT, "docs", "a.txt"])), false);
  });

  it("rejects a target name that already exists with 409 folder_name_conflict", async () => {
    const res = await rename({ path: "out/conv-1", name: "taken" });
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as { error: string }).error, "folder_name_conflict");
    // 一行都没改。
    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/out/conv-1/`), [
      `${OWNER}/${PROJECT}/out/conv-1/a.png`,
      `${OWNER}/${PROJECT}/out/conv-1/execution_trace_1.ipynb`,
    ]);
  });

  it("rejects traversal and absolute paths with 400 invalid_path", async () => {
    for (const bad of ["../etc", "out/../../x", "/etc", "C:/windows", "out\\conv-1", "out//conv-1", "."]) {
      const res = await rename({ path: bad, name: "whatever" });
      assert.equal(res.status, 400, bad);
      assert.equal(((await res.json()) as { error: string }).error, "invalid_path", bad);
    }
    const empty = await rename({ path: "", name: "whatever" });
    assert.equal(empty.status, 400);
    assert.equal(((await empty.json()) as { error: string }).error, "folder_path_required");
    const noRoot = await rename({ path: "out", name: "results" });
    assert.equal(noRoot.status, 400);
    assert.equal(((await noRoot.json()) as { error: string }).error, "invalid_path");
  });

  it("returns 404 folder_not_found for a missing directory and for outsiders", async () => {
    const missing = await rename({ path: "nope/missing", name: "x" });
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as { error: string }).error, "folder_not_found");

    // 无关用户不看项目是否存在，统一 404。
    const foreign = await rename({ path: "docs", name: "x" }, outsiderToken);
    assert.equal(foreign.status, 404);
    assert.equal(((await foreign.json()) as { error: string }).error, "project_not_found");
  });

  it("refuses viewer writes with 403 project_read_only and changes nothing", async () => {
    const before = await rowPaths(`${OWNER}/${PROJECT}/in/viewer-dir/`);
    const res = await rename(
      { path: "in/viewer-dir", name: "viewer-renamed", projectId: PROJECT },
      viewerToken,
    );
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { error: string }).error, "project_read_only");
    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/in/viewer-dir/`), before);
    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/in/viewer-renamed/`), []);
  });

  it("renames hidden run artifacts with the directory but keeps them out of the tree", async () => {
    const res = await rename({ path: "out/conv-1", name: "conv-1-final" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, renamed: 2, path: "out/conv-1-final" });

    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/out/conv-1-final/`), [
      `${OWNER}/${PROJECT}/out/conv-1-final/a.png`,
      `${OWNER}/${PROJECT}/out/conv-1-final/execution_trace_1.ipynb`,
    ]);

    const resTree = await tree(ownerToken);
    assert.equal(resTree.status, 200);
    const data = (await resTree.json()) as { nodes: TreeNode[] };
    const out = findNode(data.nodes, "out");
    assert.ok(out?.children);
    const dir = findNode(out.children!, "conv-1-final");
    assert.ok(dir, "renamed directory should be listed");
    assert.deepEqual(dir!.children?.map((node) => node.name), ["a.png"]);
  });

  it("renames an explicit folders/* row by display name and leaves the id handle intact", async () => {
    const res = await rename({ path: "folders/folder-1", name: "归档目录" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, renamed: 1, path: "folders/folder-1" });

    const folder = await prisma.projectFile.findUniqueOrThrow({ where: { id: "folder-1" } });
    assert.equal(folder.name, "归档目录");
    // relPath 里的 id 是上传/搬移的句柄，改名不能动它。
    assert.equal(folder.relPath, `${OWNER}/${PROJECT}/folders/folder-1`);
    assert.deepEqual(await rowPaths(`${OWNER}/${PROJECT}/folders/folder-1/`), [
      `${OWNER}/${PROJECT}/folders/folder-1/notes.txt`,
    ]);

    const resTree = await tree(ownerToken);
    const data = (await resTree.json()) as { nodes: TreeNode[] };
    const folders = findNode(data.nodes, "folders");
    assert.ok(folders?.children);
    const names = folders.children!.map((node) => node.name).sort();
    // 只有一个目录节点，展示名与文件行同属一棵子树，没有「旧目录 + 新目录」两份。
    assert.deepEqual(names, ["另一个目录", "归档目录"]);
    const renamed = findNode(folders.children!, "归档目录");
    assert.deepEqual(renamed?.children?.map((node) => node.name), ["notes.txt"]);
  });

  it("rejects a display-name clash between explicit folder rows", async () => {
    const res = await rename({ path: "folders/folder-2", name: "归档目录" });
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as { error: string }).error, "folder_name_conflict");
    const folder = await prisma.projectFile.findUniqueOrThrow({ where: { id: "folder-2" } });
    assert.equal(folder.name, "另一个目录");
  });

  it("refuses more than 500 affected rows with 409 and leaves every row untouched", async () => {
    const { MAX_FOLDER_RENAME_ROWS } = await import("../src/lib/files/directory");
    const rows = Array.from({ length: MAX_FOLDER_RENAME_ROWS + 1 }, (_, index) => ({
      id: `bulk-${index}`,
      projectId: PROJECT,
      kind: "data",
      name: `f${index}.txt`,
      relPath: `${OWNER}/${PROJECT}/bulk/big/f${index}.txt`,
      size: BigInt(0),
    }));
    await prisma.projectFile.createMany({ data: rows });

    const res = await rename({ path: "bulk/big", name: "huge" });
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as { error: string }).error, "folder_rename_requires_stream");
    assert.equal(
      await prisma.projectFile.count({
        where: { projectId: PROJECT, relPath: { startsWith: `${OWNER}/${PROJECT}/bulk/big/` } },
      }),
      MAX_FOLDER_RENAME_ROWS + 1,
    );
    assert.equal(
      await prisma.projectFile.count({
        where: { projectId: PROJECT, relPath: { startsWith: `${OWNER}/${PROJECT}/bulk/huge/` } },
      }),
      0,
    );
  });
});
