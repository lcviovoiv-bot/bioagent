import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const helper = resolve("deploy/tencent-cloud/release-provenance.mjs");

// MSYS/GNU tar reads `D:\path` as `host:path` and tries to reach host "D", so
// hand it a POSIX-shaped path on Windows. The shipped script copies with fs
// (deliberately, to avoid tar quirks); only this test shells out to tar.
const tarPath = (p: string) =>
  process.platform === "win32"
    ? p.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
    : p;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "release-provenance-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "--quiet");
  writeFileSync(join(root, ".gitignore"), ".next/\nnode_modules/\n");
  writeFileSync(join(root, "source.txt"), "original source\n");
  git("add", ".");
  git("-c", "user.name=Synthetic", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  const bin = join(root, "node_modules/next/dist/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "next"), `
    const fs = require('node:fs');
    if (process.env.PROVENANCE_TEST_FAIL === '1') process.exit(7);
    if (process.env.PROVENANCE_TEST_MUTATE === '1') fs.writeFileSync('source.txt', 'changed during build');
    fs.mkdirSync('.next', {recursive:true});
    fs.writeFileSync('.next/BUILD_ID', process.env.PROVENANCE_TEST_EMPTY_ID === '1' ? '' : 'synthetic-build');
    fs.writeFileSync('.next/chunk.js', 'synthetic chunk');
    fs.mkdirSync('.next/server/cache', {recursive:true});
    fs.writeFileSync('.next/server/cache/runtime.js', 'nested runtime');
  `);
  const run = (command: string, env: Record<string, string> = {}, directory?: string) => spawnSync(process.execPath, [helper, command, ...(directory ? [directory] : [])], {
    cwd: root, encoding: "utf8", env: { ...process.env, ...env },
  });
  const marker = join(root, ".next/release-provenance.json");
  return { root, git, run, marker };
}

test("clean source is paired with its successful build and can be verified", (t) => {
  const f = fixture(t);
  const build = f.run("build");
  assert.equal(build.status, 0, build.stderr);
  const manifest = JSON.parse(readFileSync(f.marker, "utf8"));
  assert.equal(manifest.source.gitSha, f.git("rev-parse", "HEAD").toString().trim());
  assert.match(manifest.source.digest, /^[a-f0-9]{64}$/);
  assert.equal(manifest.buildId, "synthetic-build");
  assert.equal(manifest.version, 2);
  assert.equal(manifest.payload.files, 3);
  assert.equal(f.run("verify").status, 0);
  assert.equal(existsSync(`${f.marker}.tmp`), false);
});

test("reuse requires a receipt and rejects a different build ID", (t) => {
  const f = fixture(t);
  assert.notEqual(f.run("verify").status, 0);
  assert.equal(f.run("build").status, 0);
  writeFileSync(join(f.root, ".next/BUILD_ID"), "another-build");
  const verify = f.run("verify");
  assert.notEqual(verify.status, 0);
  assert.match(verify.stderr, /release_source_mismatch/);
});

test("dirty tracked and untracked files cannot be built or reused", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  writeFileSync(join(f.root, "new-source.txt"), "new code");
  assert.match(f.run("verify").stderr, /release_source_dirty/);
  rmSync(join(f.root, "new-source.txt"));
  writeFileSync(join(f.root, "source.txt"), "modified");
  assert.match(f.run("build").stderr, /release_source_dirty/);
  assert.equal(existsSync(f.marker), false);
});

test("committing different source does not make an old build reusable", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  writeFileSync(join(f.root, "source.txt"), "new source");
  f.git("add", "source.txt");
  f.git("-c", "user.name=Synthetic", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "new source");
  assert.match(f.run("verify").stderr, /release_source_mismatch/);
});

test("worktree byte hashing detects changes hidden from git status", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  f.git("update-index", "--assume-unchanged", "source.txt");
  writeFileSync(join(f.root, "source.txt"), "hidden change");
  assert.equal(f.git("status", "--porcelain").toString(), "");
  assert.match(f.run("verify").stderr, /release_source_mismatch/);
});

test("a failed build invalidates the previous receipt", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  assert.match(f.run("build", { PROVENANCE_TEST_FAIL: "1" }).stderr, /release_build_failed/);
  assert.equal(existsSync(f.marker), false);
  assert.notEqual(f.run("verify").status, 0);
});

test("reuse rejects changed, missing and added payload files even with the same BUILD_ID", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  const chunk = join(f.root, ".next/chunk.js");
  writeFileSync(chunk, "different chunk");
  assert.match(f.run("verify").stderr, /release_source_mismatch/);
  writeFileSync(chunk, "synthetic chunk");
  assert.equal(f.run("verify").status, 0);
  rmSync(chunk);
  assert.match(f.run("verify").stderr, /release_source_mismatch/);
  writeFileSync(chunk, "synthetic chunk");
  writeFileSync(join(f.root, ".next/extra.js"), "unexpected");
  assert.match(f.run("verify").stderr, /release_source_mismatch/);
});

test("runtime build cache changes do not invalidate the shipped payload", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  mkdirSync(join(f.root, ".next/cache"));
  writeFileSync(join(f.root, ".next/cache/data"), "transient");
  assert.equal(f.run("verify").status, 0);
});

test("verified staging and actual tar preserve nested cache and exclude root cache and temporary receipts", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  mkdirSync(join(f.root, ".next/cache"));
  writeFileSync(join(f.root, ".next/cache/transient"), "root cache");
  writeFileSync(`${f.marker}.tmp`, "unfinished receipt");
  const stage = join(f.root, "node_modules/stage");
  mkdirSync(stage);
  const staged = f.run("stage", {}, stage);
  assert.equal(staged.status, 0, staged.stderr);
  const archive = join(f.root, "node_modules/payload.tar");
  const extracted = join(f.root, "node_modules/extracted");
  mkdirSync(extracted);
  execFileSync("tar", ["cf", tarPath(archive), "-C", tarPath(stage), "."]);
  execFileSync("tar", ["xf", tarPath(archive), "-C", tarPath(extracted)]);
  assert.equal(existsSync(join(stage, "cache")), false);
  assert.equal(existsSync(join(stage, "release-provenance.json.tmp")), false);
  assert.equal(readFileSync(join(stage, "server/cache/runtime.js"), "utf8"), "nested runtime");
  assert.equal(f.run("verify", {}, extracted).status, 0);
  const verified = f.run("verify", {}, stage);
  assert.equal(verified.status, 0, verified.stderr);
  writeFileSync(join(stage, "chunk.js"), "staging changed");
  assert.equal(f.run("verify").status, 0);
  assert.match(f.run("verify", {}, stage).stderr, /release_source_mismatch/);
});

test("staging refuses nonempty destinations and destinations within the build", (t) => {
  const f = fixture(t);
  assert.equal(f.run("build").status, 0);
  assert.match(f.run("stage", {}, join(f.root, ".next")).stderr, /release_stage_inside_build/);
  mkdirSync(join(f.root, ".next/..nested"));
  assert.match(f.run("stage", {}, join(f.root, ".next/..nested")).stderr, /release_stage_inside_build/);
  rmSync(join(f.root, ".next/..nested"), { recursive: true });
  const destination = join(f.root, "node_modules/nonempty");
  mkdirSync(destination);
  writeFileSync(join(destination, "keep"), "existing data");
  assert.match(f.run("stage", {}, destination).stderr, /release_stage_not_empty/);
  assert.equal(readFileSync(join(destination, "keep"), "utf8"), "existing data");
});

test("source changes during build and empty build IDs produce no receipt", (t) => {
  const f = fixture(t);
  const changed = f.run("build", { PROVENANCE_TEST_MUTATE: "1" });
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /release_source_dirty|source_changed_during_build/);
  assert.equal(existsSync(f.marker), false);
  f.git("restore", "source.txt");
  assert.match(f.run("build", { PROVENANCE_TEST_EMPTY_ID: "1" }).stderr, /build_id_invalid/);
  assert.equal(existsSync(f.marker), false);
});

test("tracked source symlinks are supported without reading external targets", (t) => {
  const f = fixture(t);
  try { symlinkSync("source.txt", join(f.root, "source-link.txt")); }
  catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes((error as NodeJS.ErrnoException).code || "")) {
      t.skip("host does not permit file symlinks");
      return;
    }
    throw error;
  }
  f.git("config", "core.symlinks", "true");
  f.git("add", "source-link.txt");
  f.git("-c", "user.name=Synthetic", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "source link");
  const build = f.run("build");
  assert.equal(build.status, 0, build.stderr);
  assert.equal(f.run("verify").status, 0);
});

// 2026-11-05：一次从旧主线构建的发布把已经在线的 admin 修复覆盖掉了。
// 构建前必须证明「线上 sha 是 HEAD 的祖先」，否则拒绝构建。
const commit = (git: ReturnType<typeof fixture>["git"], message: string) => git(
  "-c", "user.name=Synthetic", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
  "commit", "-qm", message,
).toString();

test("lineage guard accepts a live commit that is an ancestor of HEAD", (t) => {
  const f = fixture(t);
  const head = f.git("rev-parse", "HEAD").toString().trim();
  const build = f.run("build", { BIOMNI_RELEASE_DEPLOYED_SHA: head });
  assert.equal(build.status, 0, build.stderr);
  const manifest = JSON.parse(readFileSync(f.marker, "utf8"));
  assert.deepEqual(manifest.lineage, { deployedSha: head, relation: "ancestor" });
});

test("lineage guard refuses a build that would drop a live commit", (t) => {
  const f = fixture(t);
  const base = f.git("rev-parse", "--abbrev-ref", "HEAD").toString().trim();
  // 线上那个修复，只存在于另一条分支上。
  f.git("checkout", "-qb", "live-hotfix");
  writeFileSync(join(f.root, "hotfix.txt"), "live fix\n");
  f.git("add", ".");
  commit(f.git, "live hotfix");
  const live = f.git("rev-parse", "HEAD").toString().trim();
  // 本次要构建的分支从没拿到这个修复。
  f.git("checkout", "-q", base);
  writeFileSync(join(f.root, "later.txt"), "later work\n");
  f.git("add", ".");
  commit(f.git, "later work");
  assert.notEqual(f.git("rev-parse", "HEAD").toString().trim(), live);

  const build = f.run("build", { BIOMNI_RELEASE_DEPLOYED_SHA: live });
  assert.notEqual(build.status, 0);
  assert.match(build.stderr, /release_lineage_diverged/);
  assert.match(build.stderr, /live hotfix/, "the dropped commit must be listed");
  assert.equal(existsSync(f.marker), false, "a refused build must not leave a receipt");
});

test("lineage guard rejects malformed and unknown commits", (t) => {
  const f = fixture(t);
  assert.match(f.run("build", { BIOMNI_RELEASE_DEPLOYED_SHA: "deadbeef" }).stderr, /release_deployed_sha_invalid/);
  assert.match(f.run("build", { BIOMNI_RELEASE_DEPLOYED_SHA: "a".repeat(40) }).stderr, /release_deployed_sha_unknown/);
  assert.equal(existsSync(f.marker), false);
});

test("verify-lineage reports the relation without building", (t) => {
  const f = fixture(t);
  const head = f.git("rev-parse", "HEAD").toString().trim();
  const ok = f.run("verify-lineage", { BIOMNI_RELEASE_DEPLOYED_SHA: head });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /lineage=ancestor/);
  assert.equal(existsSync(join(f.root, ".next")), false, "verify-lineage must not build");
  const missing = f.run("verify-lineage", { BIOMNI_RELEASE_DEPLOYED_SHA: "" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /release_deployed_sha_required/);
});