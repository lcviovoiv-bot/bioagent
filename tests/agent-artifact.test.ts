// Must stay the first import: it pins DATABASE_URL before any module that
// evaluates `src/lib/db` (and caches the client on globalThis) is loaded, so the
// application layer and this suite's own PrismaClient share one database.
import { ownedDbFile } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync, symlinkSync } from "node:fs";
import { writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { prisma as appPrisma } from "../src/lib/db";
import {
  artifactRef,
  artifactToJson,
  getOwnedArtifact,
  listRunArtifacts,
  validateArtifactManifest,
  type ArtifactManifest,
} from "../src/lib/agent/runtime/artifact";
import { resolveRunArtifactBytes, stageRunArtifact } from "../src/lib/agent/runtime/artifact-storage";

const dbFile = ownedDbFile;
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const artifactRoot = join(tmpdir(), `biomni-artifact-store-${Date.now()}`);
process.env.BIOMNI_ARTIFACT_ROOT = artifactRoot;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
});

after(async () => {
  await appPrisma.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
  await fs.rm(artifactRoot, { recursive: true, force: true });
});

function validManifest(): ArtifactManifest {
  return {
    name: "report.pdf",
    uri: `biomni-artifact://sha256/${"a".repeat(64)}`,
    mediaType: "application/pdf",
    sizeBytes: 1024,
    sha256: "a".repeat(64),
    origin: { kind: "worker", runId: "run-1" },
  };
}

describe("artifact manifest contract", () => {
  it("accepts a complete manifest", () => {
    assert.deepEqual(validateArtifactManifest(validManifest()), { valid: true });
  });

  it("rejects a manifest missing name / uri / mediaType / sizeBytes / sha256", () => {
    const base = validManifest();
    const missing = { ...base, name: "", uri: "", mediaType: "", sizeBytes: -1, sha256: "x" };
    const verdict = validateArtifactManifest(missing);
    assert.equal(verdict.valid, false);
    if (!verdict.valid) {
      assert.ok(verdict.reasons.some((r) => r.includes("name")));
      assert.ok(verdict.reasons.some((r) => r.includes("uri")));
      assert.ok(verdict.reasons.some((r) => r.includes("mediaType")));
      assert.ok(verdict.reasons.some((r) => r.includes("sizeBytes")));
      assert.ok(verdict.reasons.some((r) => r.includes("sha256")));
    }
  });

  it("rejects a malformed sha256", () => {
    const m = { ...validManifest(), sha256: "not-hex" };
    const verdict = validateArtifactManifest(m);
    assert.equal(verdict.valid, false);
  });

  it("rejects a manifest without an origin", () => {
    const { origin: _origin, ...rest } = validManifest();
    const verdict = validateArtifactManifest(rest);
    assert.equal(verdict.valid, false);
  });

  it("rejects an unknown origin kind", () => {
    const m = { ...validManifest(), origin: { kind: "unknown", runId: "run-1" } };
    const verdict = validateArtifactManifest(m);
    assert.equal(verdict.valid, false);
  });

  it("requires toolName for native-tool origin", () => {
    const m = { ...validManifest(), origin: { kind: "native-tool", runId: "run-1" } };
    assert.equal(validateArtifactManifest(m).valid, false);
    const ok = { ...validManifest(), origin: { kind: "native-tool", runId: "run-1", toolName: "query_uniprot" } };
    assert.equal(validateArtifactManifest(ok).valid, true);
  });

  it("requires revision for a1-output origin", () => {
    const m = { ...validManifest(), origin: { kind: "a1-output", runId: "run-1" } };
    assert.equal(validateArtifactManifest(m).valid, false);
    const ok = { ...validManifest(), origin: { kind: "a1-output", runId: "run-1", revision: 2 } };
    assert.equal(validateArtifactManifest(ok).valid, true);
  });

  it("builds a stable ref that does not leak the uri", () => {
    assert.equal(artifactRef("abc123"), "artifact:abc123");
  });
});

describe("artifact scoped access", () => {
  it("lists and fetches an artifact only for its owner", async () => {
    const db = new PrismaClient();
    const owner = "artifact-owner-1";
    const other = "artifact-other-1";
    await db.user.create({ data: { id: owner, nickname: "o", orgName: "t", phone: "13900000001" } });
    await db.user.create({ data: { id: other, nickname: "x", orgName: "t", phone: "13900000002" } });
    const project = await db.project.create({ data: { userId: owner, name: "p" } });
    const secondProject = await db.project.create({ data: { userId: owner, name: "other project" } });
    const run = await db.agentRun.create({
      data: { userId: owner, projectId: project.id, status: "completed", engineVersion: "v1", idempotencyKey: "art-1", inputHash: "a".repeat(64) },
    });
    const bytes = Buffer.from("real report bytes");
    const manifest = await stageRunArtifact({
      runId: run.id, ownerUserId: owner, projectId: project.id, name: "report.pdf", mediaType: "application/pdf", bytes,
      origin: { kind: "worker", runId: run.id },
    });
    const artifact = await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: owner, projectId: project.id, name: manifest.name, uri: manifest.uri, mediaType: manifest.mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256 },
    });
    const crossProject = await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: owner, projectId: secondProject.id, name: "wrong-project.txt", uri: manifest.uri, mediaType: "text/plain", sizeBytes: BigInt(bytes.length), sha256: manifest.sha256 },
    });

    const owned = await listRunArtifacts(owner, run.id);
    assert.ok(owned);
    assert.equal(owned.length, 1);
    assert.equal(owned[0].id, artifact.id);

    const one = await getOwnedArtifact(owner, run.id, artifact.id);
    assert.ok(one);
    const json = artifactToJson(one);
    assert.equal(json.ref, `artifact:${artifact.id}`);
    assert.equal(json.sizeBytes, String(bytes.byteLength));
    assert.equal("uri" in json, false, "serialized API metadata must not expose storage URI");
    assert.deepEqual(await resolveRunArtifactBytes({ runId: run.id, uri: artifact.uri, sha256: artifact.sha256, sizeBytes: artifact.sizeBytes }), bytes);

    assert.equal(await listRunArtifacts(other, run.id), null);
    assert.equal(await getOwnedArtifact(other, run.id, artifact.id), null);
    assert.equal(await getOwnedArtifact(owner, "nonexistent-run", artifact.id), null);
    assert.equal(await getOwnedArtifact(owner, run.id, crossProject.id), null, "project scope must match the owned run");
    await db.$disconnect();
  });
});

describe("artifact local byte storage", () => {
  it("rejects tampered bytes by checking the real size and SHA-256", async () => {
    const runId = "tamper-run";
    const original = Buffer.from("immutable payload");
    const manifest = await stageRunArtifact({ runId, ownerUserId: "owner", projectId: "project", name: "payload.bin", mediaType: "application/octet-stream", bytes: original, origin: { kind: "worker", runId } });
    const filePath = join(artifactRoot, runId, manifest.sha256);
    await chmod(filePath, 0o600);
    await writeFile(filePath, Buffer.from("changed payload"));
    await assert.rejects(resolveRunArtifactBytes({ runId, uri: manifest.uri, sha256: manifest.sha256, sizeBytes: manifest.sizeBytes }), /integrity_mismatch/);
  });

  it("rejects remote URIs and symlink escapes", async () => {
    const runId = "link-run";
    const payload = Buffer.from("outside");
    const { sha256 } = await stageRunArtifact({ runId, ownerUserId: "owner", projectId: "project", name: "payload.bin", mediaType: "application/octet-stream", bytes: payload, origin: { kind: "worker", runId } });
    await assert.rejects(resolveRunArtifactBytes({ runId, uri: `https://example.invalid/${sha256}`, sha256, sizeBytes: payload.length }));

    const linkRun = "escape-run";
    const outside = join(tmpdir(), `biomni-outside-${Date.now()}`);
    await writeFile(outside, payload);
    await rm(join(artifactRoot, linkRun), { recursive: true, force: true });
    try {
      symlinkSync(outside, join(artifactRoot, linkRun), "file");
    } catch (error) {
      await rm(outside, { force: true });
      if (error && typeof error === "object" && "code" in error && ["EPERM", "EACCES", "ENOTSUP"].includes(String((error as NodeJS.ErrnoException).code))) {
        assert.ok(true, "symlink creation is unavailable on this host");
        return;
      }
      throw error;
    }
    try {
      await assert.rejects(resolveRunArtifactBytes({ runId: linkRun, uri: `biomni-artifact://sha256/${sha256}`, sha256, sizeBytes: payload.length }));
    } finally {
      await rm(join(artifactRoot, linkRun), { force: true });
      await rm(outside, { force: true });
    }
  });
});
