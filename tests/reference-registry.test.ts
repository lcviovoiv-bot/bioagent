import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdtemp, mkdir, rm, writeFile, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  listReferenceInventory,
  parseReferenceManifest,
  preflightReferenceBindings,
  projectReferenceManifest,
  referenceErrorStatus,
  referenceManifestHash,
  REFERENCE_IDS,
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

async function setup(overrides: Partial<ReferenceManifest> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "biogenius-ref-test-"));
  const versionDir = path.join(root, "star", "test-v1");
  await mkdir(path.join(versionDir, "index"), { recursive: true });
  await writeFile(path.join(versionDir, "index", "part.bin"), fileBody);
  const raw = JSON.stringify(manifest(overrides));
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
  const previous = process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  delete process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  try {
    const inventory = await listReferenceInventory();
    assert.equal(inventory.resources.length, 10);
    assert.deepEqual(inventory.resources.map((resource) => resource.id).sort(), [...REFERENCE_IDS].sort());
    for (const resource of inventory.resources) {
      assert.equal(resource.availability, "unverified");
      assert.equal(resource.status, "unverified");
      assert.equal(resource.versions.length, 0);
      assert.equal(typeof resource.family, "string");
      assert.equal(typeof resource.usageClueCount, "number");
      assert.equal(resource.usageClueCount, resource.usageClues.length);
      assert.equal(resource.registryRootConfigured, false);
    }
  } finally {
    if (previous !== undefined) process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = previous;
  }
});

test("inventory reflects whether a registry root is configured", async () => {
  const previous = process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
  process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = "/tmp/synthetic-registry-root";
  try {
    const inventory = await listReferenceInventory();
    assert.ok(inventory.resources.every((resource) => resource.registryRootConfigured === true));
  } finally {
    if (previous === undefined) delete process.env.BIOMNI_REFERENCE_REGISTRY_ROOT;
    else process.env.BIOMNI_REFERENCE_REGISTRY_ROOT = previous;
  }
});

test("public projection never exposes source URI, owner scope, host directory, or per-file paths/hashes", () => {
  const m = manifest({
    source: { name: "internal-mirror", version: "1", uri: "s3://internal-bucket/secret/star.tar", license: "approved" },
    ownerScope: { kind: "project", projectId: "project-1", ownerId: "owner-1" },
  });
  const projected = projectReferenceManifest(m, "a".repeat(64));
  assert.deepEqual(
    Object.keys(projected).sort(),
    ["family", "fileCount", "license", "manifestSha256", "resourceId", "totalBytes", "validation", "version"].sort(),
  );
  assert.equal(projected.manifestSha256, "a".repeat(64));
  assert.equal(projected.resourceId, "star");
  assert.equal(projected.version, "test-v1");
  assert.equal(projected.family, "rna-seq-index");
  assert.deepEqual(projected.validation, { state: "available" });
  assert.deepEqual(projected.license, { status: "approved" });
  assert.equal(projected.fileCount, 1);
  assert.equal(projected.totalBytes, fileBody.length);
  const serialized = JSON.stringify(projected);
  assert.equal(serialized.includes("s3://internal-bucket"), false);
  assert.equal(serialized.includes("project-1"), false);
  assert.equal(serialized.includes("index/part.bin"), false);
  assert.equal(serialized.includes(digest), false);
});

test("production consumers keep the full manifest shape; only admin projects", async (t) => {
  const fixture = await setup({
    source: { name: "internal-mirror", version: "1", uri: "s3://internal-bucket/secret/star.tar", license: "approved" },
  });
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const manifestSha256 = referenceManifestHash(fixture.raw);
  // validateReferenceVersion is the shared production path used by preflight /
  // Nextflow / registry consumers. It must keep returning the ORIGINAL manifest.
  const validated = await validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root });
  assert.equal(validated.manifestSha256, manifestSha256);
  const full = validated.manifest;
  assert.equal(full.source.name, "internal-mirror");
  assert.equal(full.source.uri, "s3://internal-bucket/secret/star.tar");
  assert.deepEqual(full.files, [{ path: "index/part.bin", bytes: fileBody.length, sha256: digest }]);
  assert.equal(full.ownerScope.kind, "project");
  assert.equal(full.compatibleTools.length, 1);
  assert.equal(full.index.name, "STAR");
  // The admin projection is a separate whitelist-only view; production callers
  // keep source/owner/file facts and never receive the projection.
  const projected = projectReferenceManifest(full, manifestSha256);
  assert.equal("source" in projected, false);
  assert.equal("ownerScope" in projected, false);
  assert.equal("files" in projected, false);
  assert.equal("index" in projected, false);
  assert.equal("compatibleTools" in projected, false);
});

test("stable HTTP status mapping for registry error codes", () => {
  assert.equal(referenceErrorStatus("registry_unavailable"), 503);
  assert.equal(referenceErrorStatus("resource_mismatch"), 400);
  assert.equal(referenceErrorStatus("version_mismatch"), 400);
  assert.equal(referenceErrorStatus("invalid_version"), 400);
  assert.equal(referenceErrorStatus("invalid_scope"), 400);
  assert.equal(referenceErrorStatus("invalid_binding"), 400);
  assert.equal(referenceErrorStatus("duplicate_binding"), 400);
  assert.equal(referenceErrorStatus("not_available"), 409);
  assert.equal(referenceErrorStatus("gpu_not_validated"), 409);
  assert.equal(referenceErrorStatus("checksum_mismatch"), 409);
  assert.equal(referenceErrorStatus("file_mismatch"), 409);
  assert.equal(referenceErrorStatus("manifest_hash_mismatch"), 409);
  assert.equal(referenceErrorStatus("invalid_manifest"), 409);
  assert.equal(referenceErrorStatus("scope_mismatch"), 409);
  assert.equal(referenceErrorStatus("compatibility_mismatch"), 409);
  assert.equal(referenceErrorStatus("index_mismatch"), 409);
  assert.equal(referenceErrorStatus("assembly_mismatch"), 409);
  assert.equal(referenceErrorStatus("accelerator_mismatch"), 409);
  assert.equal(referenceErrorStatus("path_escape"), 404);
  assert.equal(referenceErrorStatus("symlink_forbidden"), 404);
  assert.equal(referenceErrorStatus("missing_file"), 404);
  assert.equal(referenceErrorStatus("unknown_code"), 500);
});


test("index parameters accept only finite scalar metadata", () => {
  const base = manifest();
  const parameters = { text: "", enabled: false, zero: 0, negative: -1, fractional: 0.5 };
  assert.deepEqual(parseReferenceManifest({ ...base, index: { ...base.index, parameters } }).index.parameters, parameters);
  for (const value of [null, [], {}, NaN, Infinity, -Infinity]) {
    assert.throws(() => parseReferenceManifest({ ...base, index: { ...base.index, parameters: { invalid: value } } }), { code: "invalid_manifest" });
  }
});

test("malformed on-disk index metadata cannot become available", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const base = manifest();
  await writeFile(path.join(fixture.versionDir, "manifest.json"), JSON.stringify({ ...base, index: { ...base.index, parameters: { nested: { value: 1 } } } }));
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root }), { code: "invalid_manifest" });
});

test("tool version without tool id fails before registry IO", async () => {
  await assert.rejects(preflightReferenceBindings({
    registryRoot: path.join(os.tmpdir(), "not-read-for-invalid-binding"),
    ownerScope: { ownerId: "owner-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: digest, toolVersion: "2.7.11b" }],
  }), { code: "invalid_binding" });
});

test("explicit accelerator selection respects real validated resource requirements", async (t) => {
  for (const accelerator of ["cpu", "gpu", "either"] as const) {
    const base = manifest();
    const fixture = await setup({
      runtime: { ...base.runtime, accelerator },
      validation: { ...base.validation, gpuValidatedAt: "2026-10-21T00:00:02.000Z" },
    });
    t.after(() => rm(fixture.root, { recursive: true, force: true }));
    const run = (selected?: "cpu" | "gpu") => preflightReferenceBindings({
      registryRoot: fixture.root,
      ownerScope: { ownerId: "owner-1", projectId: "project-1" },
      bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: referenceManifestHash(fixture.raw), ...(selected ? { accelerator: selected } : {}) }],
    });
    assert.equal((await run()).bindings.length, 1);
    for (const selected of ["cpu", "gpu"] as const) {
      if (accelerator !== "either" && accelerator !== selected) {
        await assert.rejects(run(selected), { code: "accelerator_mismatch" });
      } else {
        assert.equal((await run(selected)).bindings[0].accelerator, selected);
      }
    }
  }
});

test("license and GPU validation gates still block disk-backed resources", async (t) => {
  const base = manifest();
  for (const status of ["restricted", "unverified"] as const) {
    const fixture = await setup({ license: { ...base.license, status } });
    t.after(() => rm(fixture.root, { recursive: true, force: true }));
    await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root }), { code: "not_available" });
  }
  const gpu = await setup({ runtime: { ...base.runtime, accelerator: "gpu" } });
  t.after(() => rm(gpu.root, { recursive: true, force: true }));
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: gpu.root }), { code: "gpu_not_validated" });
});

test("pre-aborted verification preserves cancellation before any registry IO", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: "missing", signal: controller.signal }), { name: "AbortError" });
  await assert.rejects(preflightReferenceBindings({ ownerScope: { ownerId: "owner-1" }, signal: controller.signal }), { name: "AbortError" });
  await assert.rejects(preflightReferenceBindings({ bindings: [], ownerScope: { ownerId: "owner-1" }, signal: controller.signal }), { name: "AbortError" });
});

test("cancellation after real payload IO closes the stream and returns no partial bindings", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const payload = Buffer.alloc(2 * 1024 * 1024, 0x61);
  await writeFile(path.join(fixture.versionDir, "index", "part.bin"), payload);
  const raw = JSON.stringify(manifest({ files: [{ path: "index/part.bin", bytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex") }] }));
  await writeFile(path.join(fixture.versionDir, "manifest.json"), raw);
  const original = fs.createReadStream;
  let active: fs.ReadStream | undefined;
  let observedBytes = 0;
  let closed = false;
  let controller: AbortController;
  let reason: Error | undefined;
  t.mock.method(fs, "createReadStream", (...args: Parameters<typeof fs.createReadStream>) => {
    // Observe real native file IO, retaining the original stream and content.
    const stream = original(...args);
    active = stream;
    stream.once("data", (chunk: Buffer) => {
      observedBytes += chunk.length;
      controller.abort(reason);
    });
    stream.once("close", () => { closed = true; });
    return stream;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  for (const customReason of [undefined, new Error("caller stopped local reference verification")]) {
    controller = new AbortController();
    reason = customReason;
    closed = false;
    observedBytes = 0;
    await assert.rejects(preflightReferenceBindings({
      registryRoot: fixture.root,
      ownerScope: { ownerId: "owner-1", projectId: "project-1" },
      bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: referenceManifestHash(raw) }],
      signal: controller.signal,
    }), (error: unknown) => customReason ? error === customReason : error instanceof Error && error.name === "AbortError");
    assert.ok(observedBytes > 0 && observedBytes < payload.length);
    assert.ok(active!.bytesRead > 0 && active!.bytesRead < payload.length);
    assert.equal(closed, true, "verification must await FD closure before rejecting");
    assert.equal(active!.closed, true);
    assert.equal(active!.destroyed, true);
  }
});

test("same-size corruption fails its actual checksum while old version pins remain stable", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const oldPin = referenceManifestHash(fixture.raw);
  const nextDir = path.join(fixture.root, "star", "test-v2");
  await mkdir(path.join(nextDir, "index"), { recursive: true });
  await writeFile(path.join(nextDir, "index", "part.bin"), fileBody);
  const nextRaw = JSON.stringify(manifest({ version: "test-v2" }));
  await writeFile(path.join(nextDir, "manifest.json"), nextRaw);
  assert.equal((await validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root, expectedManifestSha256: oldPin })).manifest.version, "test-v1");
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v2", registryRoot: fixture.root, expectedManifestSha256: oldPin }), { code: "manifest_hash_mismatch" });
  assert.equal((await validateReferenceVersion({ resourceId: "star", version: "test-v2", registryRoot: fixture.root, expectedManifestSha256: referenceManifestHash(nextRaw) })).manifest.version, "test-v2");
  const changed = Buffer.from(fileBody);
  changed[0] ^= 1;
  await writeFile(path.join(fixture.versionDir, "index", "part.bin"), changed);
  await assert.rejects(validateReferenceVersion({ resourceId: "star", version: "test-v1", registryRoot: fixture.root, expectedManifestSha256: oldPin }), { code: "checksum_mismatch" });
});
