import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";

import type { PrismaClient } from "@prisma/client";
import type { GET as ArchiveGet } from "../src/app/api/projects/[id]/files/archive/route";

/**
 * 目录（文件夹）打包下载 —— 对齐上游「下载文件夹」。
 *
 * 钉住的是：
 *   - 根目录包保留**相对项目根**的路径（`out/<cid>/a.png`），不拍平、不带 user/project；
 *   - 指定子目录只含该子树，`depth` 收缩层数；
 *   - 隐藏运行态产物不入包；
 *   - 权限逐条判定：项目 viewer 只拿到已共享任务的产物；
 *   - 非法 path / 不可读项目 / 空目录分别 400 / 404 / 404 folder_empty；
 *   - 超过条目上限直接报错，绝不产出半包。
 */
const tmpBase =
  process.env.BIOMNI_TEST_TMP ||
  (existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir());
const testDirectory = mkdtempSync(join(tmpBase, "biomni-folder-archive-"));
const dbFile = join(testDirectory, "folder-archive.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-faz-owner-${suffix}`;
const VIEWER = `u-faz-viewer-${suffix}`;
const OUTSIDER = `u-faz-outsider-${suffix}`;
const OTHER = `u-faz-other-${suffix}`;
const PROJECT = `p-faz-${suffix}`;
const OTHER_PROJECT = `p-faz-other-${suffix}`;
const PROJECT_NAME = "Folder Archive Project";

let prisma: PrismaClient;
let archiveGet: typeof ArchiveGet;
let blobPath: (parts: string[]) => string;
let ownerToken = "";
let viewerToken = "";
let outsiderToken = "";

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

async function archive(token: string, projectId = PROJECT, query = "") {
  return archiveGet(
    new Request(`http://localhost/api/projects/${projectId}/files/archive${query}`, {
      headers: auth(token),
    }),
    { params: Promise.resolve({ id: projectId }) },
  );
}

/** 只取文件条目；显式目录条目（`out/`）不算文件。 */
async function zipFiles(res: Response): Promise<string[]> {
  const zip = await JSZip.loadAsync(new Uint8Array(await res.arrayBuffer()));
  return Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => entry.name)
    .sort();
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  prisma = (await import("../src/lib/db")).prisma;
  archiveGet = (await import("../src/app/api/projects/[id]/files/archive/route")).GET;
  blobPath = (await import("../src/lib/files")).blobPath;

  for (const [id, phone] of [
    [OWNER, "13600000201"],
    [VIEWER, "13600000202"],
    [OUTSIDER, "13600000203"],
    [OTHER, "13600000204"],
  ] as const) {
    await prisma.user.create({ data: { id, nickname: id, orgName: "test", phone } });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: PROJECT_NAME } });
  await prisma.project.create({ data: { id: OTHER_PROJECT, userId: OTHER, name: "别人的项目" } });
  await prisma.projectMember.create({ data: { projectId: PROJECT, userId: VIEWER, role: "viewer" } });

  // 已共享给项目的任务：viewer 能读到它的产物。
  await prisma.conversation.create({
    data: { id: "shared-task", userId: OWNER, projectId: PROJECT, sharedWithProjectId: PROJECT, title: "共享任务" },
  });

  for (const [rel, text] of [
    [`${OWNER}/${PROJECT}/in/upload.txt`, "upload"],
    [`${OWNER}/${PROJECT}/out/conv-1/a.png`, "png-bytes"],
    [`${OWNER}/${PROJECT}/out/conv-1/sub/b.csv`, "a,b\n1,2\n"],
    [`${OWNER}/${PROJECT}/out/private-task/secret.txt`, "secret"],
    [`${OWNER}/${PROJECT}/out/shared-task/report.csv`, "shared"],
    [`${OWNER}/${PROJECT}/out/conv-1/execution_trace_1.ipynb`, "{}"],
  ] as const) {
    await seedBlob(rel, text);
  }

  await fileRow({ id: "fa-upload", relPath: `${OWNER}/${PROJECT}/in/upload.txt` });
  await fileRow({ id: "fa-a", relPath: `${OWNER}/${PROJECT}/out/conv-1/a.png` });
  await fileRow({ id: "fa-b", relPath: `${OWNER}/${PROJECT}/out/conv-1/sub/b.csv` });
  await fileRow({ id: "fa-hidden", relPath: `${OWNER}/${PROJECT}/out/conv-1/execution_trace_1.ipynb` });
  // 私有任务产物：没有 Conversation 行，只有 owner 能读。
  await fileRow({ id: "fa-private", relPath: `${OWNER}/${PROJECT}/out/private-task/secret.txt` });
  // 已共享任务的产物：项目 viewer 能读。
  await fileRow({ id: "fa-shared", relPath: `${OWNER}/${PROJECT}/out/shared-task/report.csv` });
  // 显式文件夹行不是可打包文件。
  await fileRow({ id: "fa-folder", relPath: `${OWNER}/${PROJECT}/folders/folder-1`, kind: "folder", name: "上传目录" });
  // 别人的项目：绝不能混进本项目的包。
  await fileRow({
    id: "fa-foreign",
    projectId: OTHER_PROJECT,
    relPath: `${OTHER}/${OTHER_PROJECT}/in/foreign.txt`,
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
  try { rmSync(join(process.cwd(), "blobs", OTHER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("folder archive", () => {
  it("packs the whole project with project-relative paths and hidden artifacts excluded", async () => {
    const res = await archive(ownerToken);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/zip");
    assert.match(res.headers.get("cache-control") ?? "", /private, no-store/);

    const disposition = res.headers.get("content-disposition") ?? "";
    assert.match(disposition, /^attachment; filename="Folder-Archive-Project-\d{4}-\d{2}-\d{2}\.zip"/);
    assert.match(disposition, /filename\*=UTF-8''/);

    assert.deepEqual(await zipFiles(res), [
      "in/upload.txt",
      "out/conv-1/a.png",
      "out/conv-1/sub/b.csv",
      "out/private-task/secret.txt",
      "out/shared-task/report.csv",
    ]);
    assert.equal(res.headers.get("x-archive-file-count"), "5");
    assert.equal(res.headers.get("x-archive-skipped-count"), "0");
  });

  it("packs only the requested subtree and keeps paths relative to the project root", async () => {
    const res = await archive(ownerToken, PROJECT, `?path=${encodeURIComponent("out/conv-1")}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-archive-file-count"), "2");
    // 不拍平成 a.png / b.csv，也不裁剪成相对请求目录的路径。
    assert.deepEqual(await zipFiles(res), ["out/conv-1/a.png", "out/conv-1/sub/b.csv"]);
    const disposition = res.headers.get("content-disposition") ?? "";
    assert.match(disposition, /filename="conv-1-\d{4}-\d{2}-\d{2}\.zip"/);
  });

  it("honors ?depth= by dropping deeper entries", async () => {
    const res = await archive(ownerToken, PROJECT, `?path=${encodeURIComponent("out/conv-1")}&depth=1`);
    assert.equal(res.status, 200);
    assert.deepEqual(await zipFiles(res), ["out/conv-1/a.png"]);
  });

  it("filters every entry by task visibility, not only by project role", async () => {
    const res = await archive(viewerToken, PROJECT, `?path=${encodeURIComponent("out")}`);
    assert.equal(res.status, 200);
    // viewer 只拿到已共享任务的产物；私有任务目录整个不出现。
    assert.deepEqual(await zipFiles(res), ["out/shared-task/report.csv"]);
  });

  it("rejects traversal and absolute paths with 400 invalid_path", async () => {
    for (const bad of ["../etc", "out/../../x", "/etc", "C:/windows", "out\\conv-1", "out//conv-1"]) {
      const res = await archive(ownerToken, PROJECT, `?path=${encodeURIComponent(bad)}`);
      assert.equal(res.status, 400, bad);
      assert.equal(((await res.json()) as { error: string }).error, "invalid_path", bad);
    }
  });

  it("returns 404 for a project the caller cannot read", async () => {
    const res = await archive(outsiderToken);
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { error: string }).error, "not_found");
  });

  it("returns 404 folder_empty for an empty directory", async () => {
    const res = await archive(ownerToken, PROJECT, `?path=${encodeURIComponent("empty-dir")}`);
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { error: string }).error, "folder_empty");
  });

  it("refuses more readable entries than the archive cap and never returns a partial ZIP", async () => {
    const { ARCHIVE_MAX_FILES } = await import("../src/lib/files/archive");
    const rows = Array.from({ length: ARCHIVE_MAX_FILES + 1 }, (_, index) => ({
      id: `fa-bulk-${index}`,
      projectId: PROJECT,
      relPath: `${OWNER}/${PROJECT}/bulk/f${index}.txt`,
      kind: "data" as const,
      name: `f${index}.txt`,
      size: BigInt(0),
    }));
    await prisma.projectFile.createMany({ data: rows });

    const res = await archive(ownerToken, PROJECT, `?path=${encodeURIComponent("bulk")}`);
    assert.notEqual(res.status, 200);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as { error: string }).error, "too_many");
    // 一条半包都读不到：响应体是错误 JSON，不是 ZIP。
    assert.doesNotMatch(res.headers.get("content-type") ?? "", /zip/);
  });
});
