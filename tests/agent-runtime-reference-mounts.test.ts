import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { preflightReferenceBindings, referenceManifestHash, type ReferenceManifest, type ResolvedReferenceBinding } from "../src/lib/references/registry";
import {
  approveReferenceMountsOrThrow,
  assertNamespaceSeparated,
  buildApprovedReferenceMounts,
  getReferenceMountExecutor,
  parseApprovedReferenceMounts,
  ReferenceMountContractError,
  referenceMountAdapterAvailable,
  requireMountsForPlan,
  setReferenceMountExecutor,
  verifyReferenceMountSnapshot,
  READONLY_MOUNT_NAMESPACE,
  WRITABLE_INPUT_NAMESPACE,
  type ApprovedReferenceMountsSnapshot,
} from "../src/lib/agent/runtime/reference-mounts";

/**
 * WB5B — the approved-execution readonly reference-mount contract.
 *
 * Everything here is contract pass-through and fail-closed rejection against
 * REAL on-disk registry fixtures (same pattern as reference-registry.test.ts).
 * No real mount, HPC or production DB is touched, and nothing here claims a
 * real readonly consumer exists: without one, approvals with mounts keep
 * failing with reference_mount_adapter_unavailable.
 */
const fileBody = Buffer.from("wb5b reference fixture bytes\n");
const digest = createHash("sha256").update(fileBody).digest("hex");

function manifest(overrides: Partial<ReferenceManifest> = {}): ReferenceManifest {
  return {
    schemaVersion: 1,
    resourceId: "star",
    version: "test-v1",
    source: { name: "wb5b fixture", version: "1", uri: null, license: "test-only" },
    species: "human",
    assembly: "GRCh38",
    annotationRelease: null,
    index: { name: "STAR", version: "2.7.11b", builder: "STAR", parameters: {} },
    compatibleTools: [],
    files: [{ path: "index/part.bin", bytes: fileBody.length, sha256: digest }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1, minimumDiskBytes: 1 },
    license: { status: "approved", terms: "fixture" },
    ownerScope: { kind: "project", projectId: "project-1", ownerId: "owner-1" },
    validation: { state: "available", checksumsVerifiedAt: "2026-10-24T00:00:00.000Z", toolValidatedAt: "2026-10-24T00:00:01.000Z", gpuValidatedAt: null, evidence: "fixture" },
    ...overrides,
  };
}

async function setup(overrides: Partial<ReferenceManifest> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wb5b-refs-"));
  const versionDir = path.join(root, "star", "test-v1");
  await mkdir(path.join(versionDir, "index"), { recursive: true });
  await writeFile(path.join(versionDir, "index", "part.bin"), fileBody);
  const raw = JSON.stringify(manifest(overrides));
  await writeFile(path.join(versionDir, "manifest.json"), raw);
  return { root, raw };
}

async function fixtureHash(root: string): Promise<string> {
  // manifest.json content hash (stable within a fixture)
  return referenceManifestHash(await readFile(path.join(root, "star", "test-v1", "manifest.json")));
}

function snapshotFor(bindings: ResolvedReferenceBinding[], overrides: Partial<ApprovedReferenceMountsSnapshot> = {}): ApprovedReferenceMountsSnapshot {
  return buildApprovedReferenceMounts({
    runId: "run-1", ownerId: "owner-1", projectId: "project-1", inputHash: "a".repeat(64), revision: 1, bindings, ...overrides,
  });
}

test("build produces an identity-only snapshot — no host paths, contract_only isolation", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const bindings = (await preflightReferenceBindings({
    registryRoot: fixture.root,
    ownerScope: { ownerId: "owner-1", projectId: "project-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: await fixtureHash(fixture.root) }],
  })).bindings;
  const snapshot = snapshotFor(bindings);
  assert.equal(snapshot.mounts.length, 1);
  const entry = snapshot.mounts[0];
  assert.equal(entry.resourceId, "star");
  assert.equal(entry.containerAlias, `${READONLY_MOUNT_NAMESPACE}star/test-v1`);
  assert.equal(entry.readOnly, true);
  assert.equal(entry.isolation, "contract_only");
  assert.equal(JSON.stringify(snapshot).includes(fixture.root), false, "host paths never enter the snapshot");
  assert.deepEqual(snapshotFor([]).mounts, []);
});

test("parse rejects client-injected fields (hostPath/proof/mounted) and wrong shapes", () => {
  const base = {
    schema: 1, runId: "run-1", ownerId: "owner-1", projectId: "project-1",
    inputHash: "a".repeat(64), revision: 1,
    mounts: [{ resourceId: "star", version: "test-v1", manifestSha256: "b".repeat(64), containerAlias: `${READONLY_MOUNT_NAMESPACE}star/test-v1`, readOnly: true, isolation: "contract_only" }],
  };
  assert.ok(parseApprovedReferenceMounts(base));
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], hostPath: "/etc/passwd" }] }), null, "client hostPath rejected");
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], proof: true }] }), null, "proof booleans rejected");
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], mounted: true }] }), null, "mounted claims rejected");
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], readOnly: false }] }), null);
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], isolation: "os_isolated" }] }), null, "invention of isolation words rejected");
  assert.equal(parseApprovedReferenceMounts({ ...base, mounts: [{ ...base.mounts[0], containerAlias: "/mnt/fsx/dbs/star/test-v1" }] }), null, "aliases outside the readonly namespace rejected");
  assert.equal(parseApprovedReferenceMounts({ ...base, extra: 1 }), null, "unknown snapshot fields rejected");
});

test("verify re-reads the registry server-side and matches the approving context", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const bindings = (await preflightReferenceBindings({
    registryRoot: fixture.root,
    ownerScope: { ownerId: "owner-1", projectId: "project-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: await fixtureHash(fixture.root) }],
  })).bindings;
  const snapshot = snapshotFor(bindings);
  const ctx = { runId: "run-1", ownerId: "owner-1", projectId: "project-1", inputHash: "a".repeat(64), revision: 1 };
  const verified = await verifyReferenceMountSnapshot({ snapshot, ...ctx, registryRoot: fixture.root });
  assert.equal(verified.mounts[0].hostPath, `${fixture.root}/star/test-v1`, "host path derived server-side only");
  assert.notEqual(verified.mounts[0].hostPath, verified.mounts[0].containerAlias);

  for (const override of [
    { runId: "run-2" }, { ownerId: "owner-2" }, { projectId: "project-2" },
    { inputHash: "c".repeat(64) }, { revision: 2 },
  ]) {
    await assert.rejects(
      verifyReferenceMountSnapshot({ snapshot, ...ctx, ...override, registryRoot: fixture.root } as Parameters<typeof verifyReferenceMountSnapshot>[0]),
      (error: unknown) => error instanceof ReferenceMountContractError && error.code === "snapshot_scope_mismatch",
      `scope mismatch via ${JSON.stringify(override)} must fail closed`,
    );
  }
});

test("verify fails closed when the registry truth changed after approval", async (t) => {
  const fixture = await setup();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const bindings = (await preflightReferenceBindings({
    registryRoot: fixture.root,
    ownerScope: { ownerId: "owner-1", projectId: "project-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: await fixtureHash(fixture.root) }],
  })).bindings;
  const snapshot = snapshotFor(bindings);
  const ctx = { runId: "run-1", ownerId: "owner-1", projectId: "project-1", inputHash: "a".repeat(64), revision: 1 };
  // Tamper the payload bytes: the pinned manifestSha256 no longer matches disk.
  await writeFile(path.join(fixture.root, "star", "test-v1", "index", "part.bin"), Buffer.from("tampered bytes"));
  await assert.rejects(
    verifyReferenceMountSnapshot({ snapshot, ...ctx, registryRoot: fixture.root }),
    (error: unknown) => ["checksum_mismatch", "manifest_hash_mismatch", "file_mismatch"].includes((error as { code?: string }).code ?? ""),
    "post-approval registry tampering must fail closed (size or hash mismatch)",
  );
});

test("readonly namespace and writable inputs must stay disjoint", () => {
  assert.ok(assertNamespaceSeparated([`${READONLY_MOUNT_NAMESPACE}star/test-v1`], [WRITABLE_INPUT_NAMESPACE]).ok);
  assert.equal(assertNamespaceSeparated([`${WRITABLE_INPUT_NAMESPACE}/refs`], [WRITABLE_INPUT_NAMESPACE]).ok, false, "readonly alias outside its namespace");
  assert.equal(assertNamespaceSeparated([`${READONLY_MOUNT_NAMESPACE}star/test-v1`], [`${READONLY_MOUNT_NAMESPACE}star`]).ok, false, "writable root inside the readonly namespace");
});

test("approval gate stays fail-closed without a verified readonly consumer", async () => {
  setReferenceMountExecutor(null);
  assert.equal(referenceMountAdapterAvailable(), false);
  const empty = snapshotFor([]);
  await approveReferenceMountsOrThrow(empty); // empty mounts always pass

  const fixture = await setup();
  const bindings = (await preflightReferenceBindings({
    registryRoot: fixture.root,
    ownerScope: { ownerId: "owner-1", projectId: "project-1" },
    bindings: [{ resourceId: "star", version: "test-v1", manifestSha256: await fixtureHash(fixture.root) }],
  })).bindings;
  const withMounts = snapshotFor(bindings);
  await assert.rejects(
    approveReferenceMountsOrThrow(withMounts),
    (error: unknown) => error instanceof ReferenceMountContractError && error.code === "reference_mount_adapter_unavailable",
    "non-empty mounts without a real executor keep the historical refusal",
  );

  // A registered verified consumer (test double of the REAL kind — there is no
  // fake kind to abuse) receives the exact identity-only snapshot: this
  // proves parameter pass-through only, never a real mount capability.
  const seen: ApprovedReferenceMountsSnapshot[] = [];
  setReferenceMountExecutor({
    kind: "verified_readonly_consumer",
    prepare: async (snapshot) => { seen.push(snapshot); },
  });
  try {
    assert.equal(referenceMountAdapterAvailable(), true);
    await approveReferenceMountsOrThrow(withMounts);
    assert.deepEqual(seen, [withMounts]);
    assert.equal(JSON.stringify(seen[0]).includes(fixture.root), false);
  } finally {
    setReferenceMountExecutor(null);
    assert.equal(getReferenceMountExecutor(), null);
  }
});

test("worker-side reconciliation: bindings without evidence (or evidence without bindings) fail", () => {
  const snapshot = {
    schema: 1, runId: "run-1", ownerId: "owner-1", projectId: "project-1",
    inputHash: "a".repeat(64), revision: 1,
    mounts: [{ resourceId: "star", version: "test-v1", manifestSha256: "b".repeat(64), containerAlias: `${READONLY_MOUNT_NAMESPACE}star/test-v1`, readOnly: true, isolation: "contract_only" }],
  };
  // Plan requests bindings but the approval evidence carries none → refuse.
  assert.throws(
    () => requireMountsForPlan({ referenceBindings: [{ resourceId: "star" }] }, {}),
    (error: unknown) => error instanceof ReferenceMountContractError && error.code === "reference_mount_evidence_missing",
  );
  // Evidence carries mounts the plan never asked for → refuse.
  assert.throws(
    () => requireMountsForPlan({}, { referenceMounts: snapshot }),
    (error: unknown) => error instanceof ReferenceMountContractError && error.code === "reference_mount_evidence_unexpected",
  );
  // Consistent pair passes and returns the pinned identity + scope.
  const ok = requireMountsForPlan({ referenceBindings: [{ resourceId: "star" }] }, { referenceMounts: snapshot });
  assert.equal(ok.mounts.length, 1);
  assert.equal(ok.evidence.runId, "run-1");
  // No bindings and no evidence → nothing to do.
  assert.deepEqual(requireMountsForPlan({}, {}).mounts, []);
});

test("adapter refuses in-process execution paths for mount-consuming plans", async () => {
  const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
  const mounts = [{
    resourceId: "star" as const, version: "test-v1", manifestSha256: "b".repeat(64),
    containerAlias: `${READONLY_MOUNT_NAMESPACE}star/test-v1`, readOnly: true as const,
    isolation: "contract_only" as const, hostPath: "/server/derived/only",
  }];
  // A native-tool plan (in-process) may never receive host mounts.
  await assert.rejects(
    executeApprovedPlan({
      runId: "run-x", inputHash: "a".repeat(64), revision: 1,
      budget: { cpuSeconds: 1, memoryMb: 1, maxToolCalls: 1 },
      plan: { params: { execution: "native", biomniTool: "whatever" } },
      userId: "u", projectId: "p", signal: new AbortController().signal,
      onEvent: async () => undefined,
      referenceMounts: mounts,
    }),
    /reference_mounts_require_isolated_worker/,
  );
});

test("legacy src/lib/hpc/jobs.ts is untouched and stays out of this contract", () => {
  // Source gate: the legacy boundary must not gain any mount wiring.
  const legacy = readFileSync("src/lib/hpc/jobs.ts", "utf8");
  assert.equal(legacy.includes("referenceMounts"), false);
  assert.equal(legacy.includes("biomni-refs"), false);
});
