import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  listReferenceInventory,
  preflightReferenceBindings,
  referenceManifestHash,
  validateReferenceVersion,
  type ReferenceManifest,
} from "../src/lib/references/registry";

const fileBody = Buffer.from("tiny temporary reference fixture\n");
const digest = createHash("sha256").update(fileBody).digest("hex");

function manifest(overrides: Partial<ReferenceManifest> = {}): ReferenceManifest {
  return {
    schemaVersion: 1,
    resourceId: "star",
    version: "test-v1",
    source: { name: "synthetic test fixture", version: "1", uri: null, license: "test-only" },
    species: "human",
    assembly: "GRCh38",
    annotationRelease: "test-annotation-1",
    index: { name: "STAR", version: "2.7.11b", builder: "STAR", parameters: { sjdbOverhang: 100 } },
    compatibleTools: [{ id: "star", version: "2.7.11b", indexName: "STAR", indexVersion: "2.7.11b", assembly: "GRCh38" }],
    files: [{ path: "index/part.bin", bytes: fileBody.length, sha256: digest }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1000, minimumDiskBytes: 1000 },
    license: { status: "approved", terms: "synthetic fixture only" },
    ownerScope: { kind: "project", projectId: "project-1", ownerId: "owner-1" },
    validation: { state: "available", checksumsVerifiedAt: "2026-10-21T00:00:00.000Z", toolValidatedAt: "2026-10-21T00:00:01.000Z", gpuValidatedAt: null, evidence: "synthetic test fixture evidence" },
    ...overrides,
  };
}

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "biogenius-ref-test-"));
  const versionDir = path.join(root, "star", "test-v1");
  await mkdir(path.join(versionDir, "index"), { recursive: true });
  await writeFile(path.join(versionDir, "index", "part.bin"), fileBody);
  const raw = JSON.stringify(manifest());
  await writeFile(path.join(versionDir, "manifest.json"), raw);
  return { root, versionDir, raw };
}

test("missing optional bindings preserve existing plan compatibility", async () => {
  assert.deepEqual(await preflightReferenceBindings({ ownerScope: { ownerId: "owner-1" } }), { bindings: [], mountMap: {} });
});

test("valid pinned resource verifies real file hashes and resolves only a logical mount", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const manifestSha256 = referenceManifestHash(fixture.raw);
  const result = await preflightReferenceBindings({
    registryRoot: fixture.root,
    ownerScope: { ownerId: "owner-1", projectId: "project-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256, toolId: "star", toolVersion: "2.7.11b", indexName: "STAR", indexVersion: "2.7.11b", assembly: "GRCh38", annotationRelease: "test-annotation-1" }],
  });
  assert.equal(result.bindings[0].mountTarget, "/mnt/fsx/dbs/star/test-v1");
  assert.equal(JSON.stringify(result).includes(fixture.root), false);
  assert.deepEqual(result.mountMap, { "/mnt/fsx/dbs/star/test-v1": "star" });
});

test("build, index, tool and project-owner mismatches fail closed", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const pinned = { resourceId: "star" as const, version: "test-v1", manifestSha256: referenceManifestHash(fixture.raw) };
  const preflight = (extra: object, owner = { ownerId: "owner-1", projectId: "project-1" }) => preflightReferenceBindings({ registryRoot: fixture.root, ownerScope: owner, bindings: [{ ...pinned, ...extra }] });
  await assert.rejects(preflight({ hostPath: "C:/arbitrary" }), { code: "invalid_binding" });
  await assert.rejects(preflight({ assembly: "GRCh37" }), { code: "assembly_mismatch" });
  await assert.rejects(preflight({ indexVersion: "wrong" }), { code: "index_mismatch" });
  await assert.rejects(preflight({ toolId: "other" }), { code: "compatibility_mismatch" });
  await assert.rejects(preflight({}, { ownerId: "other-owner", projectId: "project-1" }), { code: "scope_mismatch" });
});

test("missing resource, wrong registry key, stale manifest pin, and modified content are rejected", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  await assert.rejects(validateReferenceVersion({ resourceId: "bakta", version: "test-v1", registryRoot: fixture.root }), { code: "missing_file" });
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "wrong-v1", registryRoot: fixture.root }), { code: "missing_file" });
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", expectedManifestSha256: "0".repeat(64), registryRoot: fixture.root }), { code: "manifest_hash_mismatch" });
  await writeFile(path.join(fixture.versionDir, "index", "part.bin"), "modified");
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root }), { code: "file_mismatch" });
});

test("path traversal and symlink payloads are rejected", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const traversal = { ...manifest(), files: [{ path: "../outside", bytes: 0, sha256: digest }] };
  await writeFile(path.join(fixture.versionDir, "manifest.json"), JSON.stringify(traversal));
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root }), { code: "path_escape" });
  await writeFile(path.join(fixture.versionDir, "manifest.json"), fixture.raw);
  const outsideDir = path.join(fixture.root, "outside-data");
  await mkdir(outsideDir);
  await writeFile(path.join(outsideDir, "part.bin"), fileBody);
  await rm(path.join(fixture.versionDir, "index"), { recursive: true });
  await symlink(outsideDir, path.join(fixture.versionDir, "index"), "junction");
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root }), { code: "symlink_forbidden" });
});

test("an unconfigured production inventory exposes all ten resources only as unverified", async () => {
  const inventory = await listReferenceInventory();
  assert.equal(inventory.resources.length, 10);
  assert.ok(inventory.resources.every((resource) => resource.availability === "unverified" && resource.versions.length === 0));
});
