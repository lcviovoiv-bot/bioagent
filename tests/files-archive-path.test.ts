import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";

/**
 * 结果区「全部打包下载」曾对 1 个、2 个、2 个文件全部报「ZIP 下载失败」。
 *
 * 原因不是 ZIP 本身：`buildFilesArchive` 以为调用方给的是「相对用户根」的路径，
 * 于是拼成 `<user>/<user>/…` 去找 ProjectFile，而 UI 传的 relPath 本来就带
 * `<user>/` 前缀，一行都匹配不到，于是每个请求都 404。这些用例把两种写法都
 * 钉住，并保证「某一行 blob 丢了」不再让整包失败。
 */
const repoRoot = process.cwd();
const temp = mkdtempSync(join(tmpdir(), "files-archive-path-"));
const dbPath = join(temp, "fixture.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.DATABASE_URL = `file:${dbPath.replaceAll("\\", "/")}`;

let prisma: typeof import("../src/lib/db").prisma;
let buildFilesArchive: typeof import("../src/lib/files/archive").buildFilesArchive;
let stripUserPrefix: typeof import("../src/lib/files/archive").stripUserPrefix;
let FilesArchiveError: typeof import("../src/lib/files/archive").FilesArchiveError;
let parseArchivePaths: typeof import("../src/lib/files/archive").parseArchivePaths;

const USER = "u-archive";
const OTHER = "u-archive-other";
const PROJECT = "p-archive";
const CONV = "conv-1";

before(async () => {
  const sqlite = await import("node:sqlite");
  new sqlite.DatabaseSync(dbPath).close();
  execFileSync(
    process.execPath,
    [join(repoRoot, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", join(repoRoot, "prisma/schema.prisma")],
    { cwd: temp, env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL }, stdio: "pipe", timeout: 120_000 },
  );
  ({ prisma } = await import("../src/lib/db"));
  ({ buildFilesArchive, stripUserPrefix, FilesArchiveError, parseArchivePaths } = await import("../src/lib/files/archive"));
  // blobs/ is resolved from cwd, so the fixture owns its own store.
  process.chdir(temp);
  await prisma.user.create({ data: { id: USER, nickname: "a", orgName: "a", phone: "13900000201" } });
  await prisma.user.create({ data: { id: OTHER, nickname: "b", orgName: "b", phone: "13900000202" } });
  await prisma.project.create({ data: { id: PROJECT, userId: USER, name: "archive" } });
});

after(async () => {
  await prisma?.$disconnect();
  await rm(temp, { recursive: true, force: true }).catch(() => undefined);
});

let counter = 0;
async function register(name: string, bytes: Buffer, owner = USER) {
  counter += 1;
  const relPath = join(owner, PROJECT, "out", CONV, name);
  await mkdir(join(temp, "blobs", owner, PROJECT, "out", CONV), { recursive: true });
  await writeFile(join(temp, "blobs", owner, PROJECT, "out", CONV, name), bytes);
  await prisma.projectFile.create({
    data: {
      id: `pf-${counter}`,
      projectId: PROJECT,
      kind: "output",
      name,
      relPath,
      mime: "text/tab-separated-values",
      size: BigInt(bytes.length),
      sha256: "b".repeat(64),
      byteFidelity: "generated",
    },
  });
  return relPath;
}

describe("archive path shapes", () => {
  it("strips only the caller's own prefix", () => {
    assert.equal(stripUserPrefix(USER, `${USER}/p/out/x.tsv`), "p/out/x.tsv");
    assert.equal(stripUserPrefix(USER, `${USER}\\p\\out\\x.tsv`), "p/out/x.tsv");
    assert.equal(stripUserPrefix(USER, `/${USER}/p/out/x.tsv`), "p/out/x.tsv");
    assert.equal(stripUserPrefix(USER, "p/out/x.tsv"), "p/out/x.tsv");
    assert.equal(stripUserPrefix(USER, USER), "");
    // Another user's id is not a prefix to strip — it just will not match a row.
    assert.equal(stripUserPrefix(USER, `${OTHER}/p/out/x.tsv`), `${OTHER}/p/out/x.tsv`);
  });

  it("accepts the full relPath the results dock sends", async () => {
    const relPath = await register("deg.tsv", Buffer.from("gene\tlog2FC\nTp53\t1.2\n"));
    const { zipBytes, count, skipped } = await buildFilesArchive(USER, [relPath]);
    assert.equal(count, 1);
    assert.deepEqual(skipped, []);
    const zip = await JSZip.loadAsync(zipBytes);
    // JSZip also records the intermediate directories; only files are entries.
    const names = Object.entries(zip.files)
      .filter(([, entry]) => !entry.dir)
      .map(([name]) => name);
    assert.equal(names.length, 1);
    assert.ok(!names[0].startsWith(`${USER}/`), `zip entry must not repeat the owner id: ${names[0]}`);
    assert.match(names[0].replace(/\\/g, "/"), /^p-archive\/out\/conv-1\/deg\.tsv$/);
    assert.equal(await zip.file(names[0])!.async("string"), "gene\tlog2FC\nTp53\t1.2\n");
  });

  it("still accepts a path relative to the user root", async () => {
    await register("volcano.png", Buffer.from("png"));
    const { count } = await buildFilesArchive(USER, [`${PROJECT}/out/${CONV}/volcano.png`]);
    assert.equal(count, 1);
  });

  it("does not double-count a file given in both shapes", async () => {
    const relPath = await register("both.tsv", Buffer.from("a\tb\n1\t2\n"));
    const { count } = await buildFilesArchive(USER, [relPath, `${PROJECT}/out/${CONV}/both.tsv`]);
    assert.equal(count, 1, "one file, one zip entry");
  });

  it("skips a row whose blob is gone instead of failing the whole download", async () => {
    const good = await register("keep.tsv", Buffer.from("a\tb\n1\t2\n"));
    const gone = await register("gone.tsv", Buffer.from("a\tb\n3\t4\n"));
    await rm(join(temp, "blobs", USER, PROJECT, "out", CONV, "gone.tsv"));

    const { zipBytes, count, skipped } = await buildFilesArchive(USER, [good, gone]);
    assert.equal(count, 1);
    assert.deepEqual(skipped, [gone]);
    const zip = await JSZip.loadAsync(zipBytes);
    assert.equal(
      Object.values(zip.files).filter((entry) => !entry.dir).length,
      1,
      "only the surviving file is in the archive",
    );
  });

  it("refuses a file that belongs to another user", async () => {
    const foreign = await register("foreign.tsv", Buffer.from("x"), OTHER);
    await assert.rejects(
      () => buildFilesArchive(USER, [foreign]),
      (error: unknown) => error instanceof FilesArchiveError && error.code === "not_found",
    );
  });

  it("rejects traversal and empty requests before reading anything", () => {
    assert.throws(() => parseArchivePaths(["../etc/passwd"]), /not_found|bad_request/);
    assert.throws(() => parseArchivePaths([]), /bad_request/);
    assert.throws(() => parseArchivePaths([""]), /bad_request/);
  });
});
