import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { inspectLocalAtlas } from "../src/lib/atlas/local-inventory";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const example = () => JSON.stringify({ dataset: { sourceId: "fixture", version: "v1", digest: "a".repeat(64), rightsHolder: "fixture", use: "fixture", scope: "fixture", licenseRef: "fixture" }, citations: [{ id: "c", sourceId: "fixture", version: "v1", locator: "fixture" }], evidence: [{ id: "e", assertion: "fixture", citationIds: ["c"], gaps: [] }], method: { kind: "project_defined", name: "fixture", version: "v1", definitionRef: "fixture", inputDigest: "b".repeat(64), denominator: "fixture", missingPolicy: "fixture", dimensions: [{ id: "d", weight: 1, evidenceIds: ["e"] }] } });
test("local snapshot is checksum and structure checked, without claiming rights", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-local-"));
  try {
    const body = example(); await writeFile(join(dir, "atlas-evidence.json"), body);
    assert.deepEqual(await inspectLocalAtlas(dir, digest(body)), { status: "structurally_valid", authorization: "unverified", availability: "unavailable", sourceId: "fixture", selfReportedVersion: "v1", fileSha256: digest(body), citationCount: 1, assertionCount: 1, dimensionCount: 1 });
    assert.equal((await inspectLocalAtlas(dir, "0".repeat(64))).status, "invalid");
    await writeFile(join(dir, "atlas-evidence.json"), "{}");
    assert.equal((await inspectLocalAtlas(dir, digest("{}"))).status, "invalid");
    await writeFile(join(dir, "atlas-evidence.json"), "x".repeat(1024 * 1024 + 1));
    assert.equal((await inspectLocalAtlas(dir, digest("x".repeat(1024 * 1024 + 1)))).status, "invalid");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test("missing configuration, untrusted paths and missing files fail closed", async (t) => {
  assert.equal((await inspectLocalAtlas(undefined, undefined)).status, "unconfigured");
  assert.equal((await inspectLocalAtlas("relative", "a".repeat(64))).status, "invalid");
  assert.equal((await inspectLocalAtlas("//server/share", "a".repeat(64))).status, "invalid");
  if (process.platform === "win32") {
    assert.equal((await inspectLocalAtlas("\\folder", "a".repeat(64))).status, "invalid");
    assert.equal((await inspectLocalAtlas("/folder", "a".repeat(64))).status, "invalid");
  }
  const dir = await mkdtemp(join(tmpdir(), "atlas-link-"));
  try {
    assert.equal((await inspectLocalAtlas(dir, "a".repeat(64))).status, "invalid");
    await writeFile(join(dir, "target"), example());
    const fileLinked = await symlink(join(dir, "target"), join(dir, "atlas-evidence.json"), "file").then(() => true, () => false);
    if (fileLinked) assert.equal((await inspectLocalAtlas(dir, digest(example()))).status, "invalid");
    else t.diagnostic("file symlink creation unavailable on this host");
    const link = join(dir, "root-link");
    const dirLinked = await symlink(dir, link, "junction").then(() => true, () => false);
    if (dirLinked) assert.equal((await inspectLocalAtlas(link, digest(example()))).status, "invalid");
    else t.diagnostic("directory link creation unavailable on this host");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
