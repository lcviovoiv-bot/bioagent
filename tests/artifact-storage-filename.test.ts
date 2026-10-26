import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";

const root = mkdtempSync(join(tmpdir(), "artifact-storage-filename-"));
const dbFile = join(root, "test.db");
const overrides = {
  DATABASE_URL: `file:${dbFile.replaceAll("\\", "/")}`,
  BIOGENIUS_ARTIFACT_ROOT: join(root, "artifacts"),
};
const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
Object.assign(process.env, overrides);
let prisma: typeof import("../src/lib/db").prisma;
let storage: typeof import("../src/lib/agent/runtime/artifact-storage");
let getOwnedArtifact: typeof import("../src/lib/agent/runtime/artifact").getOwnedArtifact;
let runId: string;
let projectId: string;
const ownerId = "artifact-storage-filename-owner";
const bytes = Buffer.from("artifact filename registration regression\n");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: overrides.DATABASE_URL }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  storage = await import("../src/lib/agent/runtime/artifact-storage");
  ({ getOwnedArtifact } = await import("../src/lib/agent/runtime/artifact"));
  await prisma.user.create({ data: { id: ownerId, nickname: "test", orgName: "test", phone: "13900000125" } });
  const project = await prisma.project.create({ data: { userId: ownerId, name: "test" } });
  projectId = project.id;
  const run = await prisma.agentRun.create({ data: {
    userId: ownerId, projectId, status: "completed", engineVersion: "v1",
    idempotencyKey: "artifact-storage-filename", inputHash: "a".repeat(64),
  } });
  runId = run.id;
});

after(async () => {
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function stage(name: string) {
  return storage.stageRunArtifact({
    runId, ownerUserId: ownerId, projectId, name, mediaType: "text/plain", bytes,
    origin: { kind: "worker", runId },
  });
}

async function roundtrip(name: string, expected: string, id?: string) {
  const manifest = await stage(name);
  // Register the staged manifest through the real Prisma UTF-8 boundary. The
  // old UTF-16 truncation produced a lone surrogate that cannot pass this call.
  const registered = await prisma.agentArtifact.create({ data: {
    ...(id ? { id } : {}),
    runId, ownerUserId: ownerId, projectId, name: manifest.name, uri: manifest.uri,
    mediaType: manifest.mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
  } });
  const owned = await getOwnedArtifact(ownerId, runId, registered.id);
  assert.ok(owned);
  assert.equal(manifest.name, expected);
  assert.equal(owned.name, expected);
  assert.ok(owned.name.isWellFormed());
  assert.ok(owned.name.length <= 180);
  assert.deepEqual(await storage.resolveRunArtifactBytes({
    runId, uri: owned.uri, sha256: owned.sha256, sizeBytes: owned.sizeBytes,
  }), bytes);
  return owned;
}

test("staged boundary emoji is omitted without splitting its surrogate pair", async () => {
  await roundtrip(`${"a".repeat(179)}🧬.txt`, "a".repeat(179));
});

test("staged original lone surrogates are repaired before real registration", async () => {
  await roundtrip("legacy-\uD800-\uDC00.txt", "legacy-\uFFFD-\uFFFD.txt");
});

test("staged filename retains the UTF-16 budget and exports through a real ZIP", async () => {
  // The long legal id leaves an odd UTF-16 budget for the ZIP entry basename,
  // exercising its truncation boundary separately from storage's name cap.
  const owned = await roundtrip(`${"🧬".repeat(181)}.txt`, "🧬".repeat(90), "a".repeat(127));
  const { buildArtifactArchive, ARCHIVE_MANIFEST_ENTRY } = await import("../src/lib/agent/runtime/artifact-archive");
  const archive = await buildArtifactArchive(ownerId, runId, [owned.id]);
  const zip = await JSZip.loadAsync(archive.zipBytes);
  const manifest = JSON.parse(await zip.file(ARCHIVE_MANIFEST_ENTRY)!.async("string")) as {
    entries: { artifactId: string; name: string; entry: string; bytes: number; sha256: string }[];
  };
  assert.equal(manifest.entries.length, 1);
  const entry = manifest.entries[0];
  assert.equal(entry.artifactId, owned.id);
  assert.equal(entry.name, owned.name);
  assert.equal(entry.entry, archive.entries[0].safeEntry);
  assert.ok(entry.entry.isWellFormed());
  assert.equal(entry.bytes, bytes.length);
  assert.equal(entry.sha256, owned.sha256);
  const payload = zip.file(entry.entry);
  assert.ok(payload);
  assert.deepEqual(await payload.async("nodebuffer"), bytes);
  assert.deepEqual(Object.keys(zip.files).sort(), [ARCHIVE_MANIFEST_ENTRY, entry.entry].sort());
});

test("filename sanitization retains basename, control-character and empty-name constraints", async () => {
  await roundtrip("nested/报告\r\n\u0000\u007f🧬.txt. ", "报告____🧬.txt");
  for (const name of ["", " ", ".", "..", "nested/..."]) {
    await assert.rejects(() => stage(name), { name: "ArtifactStorageError", code: "invalid_artifact" });
  }
});
