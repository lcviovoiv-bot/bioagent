/**
 * P0 回归：结果区「全部打包下载（ZIP）」在生产恒 404。
 *
 * 现场证据（构建 e311ace0，会话 cmwu56i3v153r57gwnb5ckcnw）：菜单项存在，点击后
 * POST /api/files/archive 返回 404，提示「ZIP 下载失败，请重试」；同会话单文件
 * 下载（/api/files/<user>/<project>/out/<conv>/benchmark10.csv）却是 200。
 *
 * 原因是请求体里发的不是存储路径：结果面板的 relPath 来自 displayProjectPath，
 * 已经把 `<user>/<project>` 和 `out/<conv>` 剥成展示路径（只剩 benchmark10.csv），
 * 而 buildFilesArchive / readOwnedFile 按 ProjectFile.relPath 精确匹配，一行都
 * 匹配不到 → skipped → packed === 0 → FilesArchiveError("not_found") → 404。
 *
 * 修复口径：展示路径继续用于渲染，另带真实存储路径 archivePath 用于打包；
 * 本文件把「取哪条路径」与「两条路径各自的结局」都钉住，避免再次退化。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import JSZip from "jszip";
import { apiFilesHref, archivePathOf, type ResultFile } from "../src/lib/workbench/run-results";

const repoRoot = process.cwd();
const temp = mkdtempSync(join(tmpdir(), "result-dock-archive-path-"));
const dbPath = join(temp, "fixture.db");

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;

let prisma: typeof import("../src/lib/db").prisma;
let buildFilesArchive: typeof import("../src/lib/files/archive").buildFilesArchive;
let FilesArchiveError: typeof import("../src/lib/files/archive").FilesArchiveError;

const USER = "user-demo";
const PROJECT = "cmvq2hy200003zlu01a6z6itd";
const CONV = "cmwu56i3v153r57gwnb5ckcnw";
const NAME = "benchmark10.csv";
/** store 里的真实存储路径，也就是 DB 里 ProjectFile.relPath 的样子。 */
const STORAGE_PATH = `${USER}/${PROJECT}/out/${CONV}/${NAME}`;
/** 结果面板渲染用的展示路径（displayProjectPath 的输出）。 */
const DISPLAY_PATH = NAME;

before(async () => {
  const sqlite = await import("node:sqlite");
  new sqlite.DatabaseSync(dbPath).close();
  execFileSync(
    process.execPath,
    [
      join(repoRoot, "node_modules/prisma/build/index.js"),
      "db",
      "push",
      "--skip-generate",
      "--accept-data-loss",
      "--schema",
      join(repoRoot, "prisma/schema.prisma"),
    ],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 120_000 },
  );
  process.chdir(temp);
  ({ prisma } = await import("../src/lib/db"));
  ({ buildFilesArchive, FilesArchiveError } = await import("../src/lib/files/archive"));

  await prisma.user.create({ data: { id: USER, nickname: "demo", orgName: "demo", phone: "13800000101" } });
  await prisma.project.create({ data: { id: PROJECT, userId: USER, name: "benchmark" } });

  const bytes = Buffer.from("method\tmetric\nbaseline\t0.91\n");
  const blob = join(temp, "blobs", ...STORAGE_PATH.split("/"));
  await mkdir(dirname(blob), { recursive: true });
  await writeFile(blob, bytes);
  await prisma.projectFile.create({
    data: {
      projectId: PROJECT,
      kind: "output",
      name: NAME,
      relPath: STORAGE_PATH,
      mime: "text/csv",
      size: BigInt(bytes.length),
      sha256: "c".repeat(64),
      byteFidelity: "generated",
    },
  });
});

after(async () => {
  try {
    await prisma?.$disconnect();
  } finally {
    process.chdir(repoRoot);
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* temp dir is reclaimed by the OS */
    }
  }
});

/** TaskShell 把 /api/projects 的一行映射成结果面板的行，这里照抄它的形状。 */
function dockFile(overrides: Partial<ResultFile> = {}): ResultFile {
  return {
    id: "pf-1",
    name: NAME,
    relPath: DISPLAY_PATH,
    time: "刚刚",
    ...overrides,
  };
}

describe("archivePathOf picks the path /api/files/archive can match", () => {
  it("uses archivePath — the full storage path — instead of the display path", () => {
    const file = dockFile({ archivePath: STORAGE_PATH });
    assert.equal(archivePathOf(file), STORAGE_PATH);
    assert.match(archivePathOf(file), new RegExp(`^${USER}/${PROJECT}/out/${CONV}/`));
    assert.notEqual(archivePathOf(file), DISPLAY_PATH, "must not send the stripped name again");
  });

  it("puts the full storage path in the request body", () => {
    const files = [dockFile({ archivePath: STORAGE_PATH })];
    const body = JSON.stringify({ paths: files.map((file) => archivePathOf(file)) });
    assert.equal(body, JSON.stringify({ paths: [STORAGE_PATH] }));
    // 回归点：旧代码发的是 ["benchmark10.csv"]，服务端一行都匹配不到 → 404。
    assert.ok(!body.includes(`["${NAME}"]`), "request body must not be the bare display name");
  });

  it("falls back to relPath for rows without archivePath", () => {
    assert.equal(archivePathOf(dockFile()), DISPLAY_PATH);
    assert.equal(archivePathOf(dockFile({ relPath: "run-1/benchmark10.csv" })), "run-1/benchmark10.csv");
  });

  it("falls back to name when relPath is empty", () => {
    assert.equal(archivePathOf(dockFile({ relPath: "" })), NAME);
  });
});

describe("the archive route matches the fixed request body", () => {
  it("packs the file when the body carries the full storage path", async () => {
    const files = [dockFile({ archivePath: STORAGE_PATH })];
    const { zipBytes, count, skipped } = await buildFilesArchive(
      USER,
      files.map((file) => archivePathOf(file)),
    );
    assert.equal(count, 1);
    assert.deepEqual(skipped, []);
    const zip = await JSZip.loadAsync(zipBytes);
    const entries = Object.entries(zip.files).filter(([, entry]) => !entry.dir).map(([name]) => name);
    assert.equal(entries.length, 1);
    assert.ok(!entries[0].startsWith(`${USER}/`), `zip entry must not repeat the owner id: ${entries[0]}`);
    assert.match(entries[0].replace(/\\/g, "/"), new RegExp(`^${PROJECT}/out/${CONV}/${NAME}$`));
  });

  it("reproduces the old 404: the bare display path matches no row", async () => {
    await assert.rejects(
      () => buildFilesArchive(USER, [DISPLAY_PATH]),
      (error: unknown) => error instanceof FilesArchiveError && error.code === "not_found",
    );
  });
});

describe("single-file download is unchanged", () => {
  it("still resolves the full storage path to the canonical /api/files URL", () => {
    const href = apiFilesHref(USER, STORAGE_PATH);
    assert.equal(href, `/api/files/${USER}/${PROJECT}/out/${CONV}/${NAME}`);
  });

  it("does not affect rows whose href comes from the storage path (projectFileHref path)", () => {
    // TaskShell 的 href 一直用 sourcePath（= archivePath），与本次改动无关。
    const docked = dockFile({ archivePath: STORAGE_PATH, href: apiFilesHref(USER, STORAGE_PATH) });
    assert.equal(docked.href, `/api/files/${STORAGE_PATH}`);
    assert.equal(docked.relPath, DISPLAY_PATH, "display path still drives rendering and grouping");
  });
});

/**
 * 「复制文件清单」是给人看的，必须复制展示路径。曾一度和 ZIP 一起改用
 * archivePathOf，等于把内部 userId / projectId / conversationId 写进用户剪贴板；
 * ZIP 需要真实存储路径，清单不需要。两者口径不同，用源码断言钉住，避免又被
 * 「统一」回去。
 */
describe("copy list keeps the display path off the internal ids", () => {
  it("copies relPath, never the storage path", () => {
    const files = [dockFile({ archivePath: STORAGE_PATH }), dockFile({ name: "notes.md", relPath: "notes.md" })];
    const lines = files.map((file) => file.relPath || file.name);
    assert.deepEqual(lines, [DISPLAY_PATH, "notes.md"]);
    for (const line of lines) {
      assert.ok(!line.includes(USER), `clipboard line must not carry the owner id: ${line}`);
      assert.ok(!line.includes(PROJECT), `clipboard line must not carry the project id: ${line}`);
      assert.ok(!line.includes(CONV), `clipboard line must not carry the conversation id: ${line}`);
    }
  });

  it("downloadZip uses archivePathOf while copyList uses the display path", () => {
    const source = readFileSync(join(repoRoot, "src/components/workbench/biomni/task/TaskDock.tsx"), "utf8");
    const bodyOf = (signature: string) => {
      const start = source.indexOf(signature);
      assert.notEqual(start, -1, `${signature} missing from TaskDock.tsx`);
      const end = source.indexOf("\n  }\n", start);
      assert.notEqual(end, -1, `could not find the end of ${signature}`);
      return source.slice(start, end);
    };
    const zipBody = bodyOf("async function downloadZip() {");
    const listBody = bodyOf("async function copyList() {");
    assert.match(zipBody, /archivePathOf\(file\)/, "ZIP 请求体必须用真实存储路径");
    assert.doesNotMatch(zipBody, /file\.relPath \|\| file\.name/, "ZIP 不能退回展示路径（会 404）");
    assert.match(listBody, /file\.relPath \|\| file\.name/, "清单必须用展示路径");
    assert.doesNotMatch(listBody, /archivePathOf/, "清单不能把内部 id 写进剪贴板");
  });

  /**
   * P0 断言「刷新后重下，字节一致」的回归。JSZip 省略 date 时用当前时间，
   * 同一批文件的两次打包只差 8 字节 DOS 时间戳，sha256 就变了。
   */
  it("两次打包同一批文件得到逐字节相同的结果", async () => {
    const first = await buildFilesArchive(USER, [STORAGE_PATH]);
    // 跨过 DOS 时间戳的 2 秒粒度，否则旧实现也可能碰巧落在同一格。
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const second = await buildFilesArchive(USER, [STORAGE_PATH]);
    assert.ok(first.zipBytes.length > 0);
    assert.equal(
      Buffer.from(second.zipBytes).toString("hex"),
      Buffer.from(first.zipBytes).toString("hex"),
      "同一文件集二次打包必须字节一致",
    );

    const parsed = await JSZip.loadAsync(Buffer.from(first.zipBytes));
    // 包内条目已剥掉 <user>/ 前缀，只剩 <project>/out/<conversation>/<name>。
    const entryName = STORAGE_PATH.replace(`${USER}/`, "");
    const names = Object.keys(parsed.files);
    assert.ok(
      names.includes(entryName),
      `ZIP 内应有该条目，实际条目=${JSON.stringify(names)}`,
    );
    const entry = parsed.files[entryName];
    assert.equal(entry.date.getUTCFullYear(), 1980, "条目时间戳必须固定，不能是当前时间");
  });
});

