import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseReferenceManifest, referenceManifestHash, validateReferenceVersion } from "../src/lib/references/registry";

const body = Buffer.from("local registration fixture\n");
const repoRoot = path.resolve(import.meta.dirname, "..");

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "reference-register-test-"));
  const versionDir = path.join(root, "star", "test-v1");
  await mkdir(path.join(versionDir, "index"), { recursive: true });
  await writeFile(path.join(versionDir, "index", "part.bin"), body);
  const draft = {
    schemaVersion: 1, resourceId: "star", version: "test-v1",
    source: { name: "local fixture", version: "1", uri: null, license: "test-only" },
    species: "human", assembly: "GRCh38", annotationRelease: "fixture",
    index: { name: "STAR", version: "fixture", builder: "STAR", parameters: {} },
    compatibleTools: [{ id: "star", version: "fixture", indexName: "STAR", indexVersion: "fixture", assembly: "GRCh38" }],
    files: [{ path: "index/part.bin", bytes: 999, sha256: "draft-placeholder" }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1, minimumDiskBytes: 1 },
    license: { status: "restricted", terms: "fixture is not production licensed" },
    ownerScope: { kind: "project", projectId: "project-1", ownerId: "owner-1" },
    validation: { state: "available", checksumsVerifiedAt: "old", toolValidatedAt: "old", gpuValidatedAt: "old", evidence: "untrusted draft claim" },
  };
  const draftPath = path.join(root, "draft.json");
  const run = async () => {
    await writeFile(draftPath, JSON.stringify(draft));
    return spawnSync(process.execPath, [path.join(repoRoot, "node_modules/tsx/dist/cli.mjs"), "scripts/reference-register.ts", "star", "test-v1", draftPath], {
      cwd: repoRoot, env: { ...process.env, BIOMNI_REFERENCE_REGISTRY_ROOT: root }, encoding: "utf8", timeout: 30_000,
    });
  };
  return { root, versionDir, draft, run };
}

async function assertNoRegistrationDebris(root: string, versionDir: string) {
  await assert.rejects(readFile(path.join(versionDir, "manifest.json")), { code: "ENOENT" });
  await assert.rejects(readFile(path.join(root, "star", ".reference-register.lock")), { code: "ENOENT" });
  assert.ok((await readdir(versionDir)).every((name) => !name.startsWith(".manifest.")));
}

test("registration hashes actual bytes and never trusts draft availability claims", async (t) => {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  const result = await f.run();
  assert.equal(result.status, 0, result.stderr);
  const raw = await readFile(path.join(f.versionDir, "manifest.json"));
  const manifest = parseReferenceManifest(JSON.parse(raw.toString()));
  assert.deepEqual(manifest.files, [{ path: "index/part.bin", bytes: body.length, sha256: createHash("sha256").update(body).digest("hex") }]);
  assert.equal(manifest.validation.state, "checksum_verified");
  assert.equal(manifest.validation.toolValidatedAt, null);
  assert.equal(manifest.validation.gpuValidatedAt, null);
  assert.ok(Number.isFinite(Date.parse(manifest.validation.checksumsVerifiedAt!)));
  assert.deepEqual(manifest.license, f.draft.license);
  assert.equal(JSON.parse(result.stdout).manifestSha256, referenceManifestHash(raw));
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: f.root }), { code: "not_available" });
  await assert.rejects(readFile(path.join(f.root, "star", ".reference-register.lock")), { code: "ENOENT" });
});

test("duplicate paths are rejected before payload IO and leave no publication or lock", async (t) => {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  // A missing first file proves duplicate validation precedes stat/hash IO.
  f.draft.files = ["missing.bin", "missing.bin"].map((file) => ({ path: file, bytes: 0, sha256: "placeholder" }));
  const result = await f.run();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Duplicate reference file path/);
  assert.equal(result.stdout, "");
  await assertNoRegistrationDebris(f.root, f.versionDir);
  // Existing content must likewise not produce an unusable immutable manifest.
  f.draft.files = ["index/part.bin", "index/part.bin"].map((file) => ({ path: file, bytes: 0, sha256: "placeholder" }));
  const existing = await f.run();
  assert.equal(existing.status, 1, existing.stderr);
  assert.match(existing.stderr, /Duplicate reference file path/);
  await assertNoRegistrationDebris(f.root, f.versionDir);
});

test("an existing immutable manifest cannot be overwritten", async (t) => {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  assert.equal((await f.run()).status, 0);
  const before = await readFile(path.join(f.versionDir, "manifest.json"));
  await writeFile(path.join(f.versionDir, "index", "part.bin"), "changed payload");
  const result = await f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /registered versions are immutable/);
  assert.deepEqual(await readFile(path.join(f.versionDir, "manifest.json")), before);
  await assert.rejects(readFile(path.join(f.root, "star", ".reference-register.lock")), { code: "ENOENT" });
});

test("a pre-existing registration lock is preserved", async (t) => {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  const lock = path.join(f.root, "star", ".reference-register.lock");
  await writeFile(lock, "other-registration");
  const result = await f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Another registration is running/);
  assert.equal(await readFile(lock, "utf8"), "other-registration");
  await assert.rejects(readFile(path.join(f.versionDir, "manifest.json")), { code: "ENOENT" });
});

test("wrong manifest key and symlink payload are rejected without publishing", async (t) => {
  const f = await fixture();
  t.after(() => rm(f.root, { recursive: true, force: true }));
  f.draft.version = "wrong-v1";
  assert.match((await f.run()).stderr, /version does not match/);
  await assertNoRegistrationDebris(f.root, f.versionDir);
  f.draft.version = "test-v1";
  const outside = path.join(f.root, "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "part.bin"), body);
  await rm(path.join(f.versionDir, "index"), { recursive: true });
  await symlink(outside, path.join(f.versionDir, "index"), "junction");
  const result = await f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Symlink is forbidden/);
  await assertNoRegistrationDebris(f.root, f.versionDir);
});
