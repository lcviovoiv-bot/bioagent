/**
 * WB4B browser seed: throwaway SQLite + a synthetic COMPLETED run whose
 * artifacts go through the REAL storage path (stageRunArtifact → content-
 * addressed 0400 blobs), so every later download/hash/manifest check verifies
 * actual product behaviour. No models, no workers, no external sends.
 *
 *   set BIOGENIUS_TEST_FIXTURE_ROOT=<new-empty-absolute-temp-directory>
 *   node node_modules/tsx/dist/cli.mjs tests/browser/v35-wb4/seed.mjs
 *
 * Writes a fresh seed-output.json below the fixture root: ids, synthetic
 * phones/passwords, per-artifact sha256 + base64
 * bytes (for post-download comparison) and the blob paths (for the tamper /
 * missing negatives). A second user and a foreign run exist for cross-tenant
 * negatives only.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createFixtureRoot, validateFixtureTargets } from "./seed-safety.mjs";

// Establish and validate every write target before importing Prisma or any app
// module. The root must be newly created and all outputs are fixed children.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const fixtureRoot = createFixtureRoot();
const targets = validateFixtureTargets(fixtureRoot);
const seedProof = randomUUID();
const proofPath = join(targets.root, "seed-proof.json");
writeFileSync(proofPath, JSON.stringify({ proof: seedProof, fixtureRoot: targets.root, artifactRoot: targets.artifactRoot }), { flag: "wx", mode: 0o600 });
const artifactRootStat = (() => {
  try { return lstatSync(targets.artifactRoot); } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
})();
if (artifactRootStat) throw new Error("refusing to reuse an existing artifact root");

const dbUrl = `file:${targets.dbPath.replaceAll("\\", "/")}`;
const prismaCli = join(repoRoot, "node_modules", "prisma", "build", "index.js");
const prismaCliStat = lstatSync(prismaCli);
if (!prismaCliStat.isFile() || prismaCliStat.isSymbolicLink()) throw new Error("installed Prisma CLI entrypoint is unavailable");
// Reserve this new SQLite file exclusively. Prisma's Windows engine may fail
// on a missing file; never solve that by accepting an existing database.
writeFileSync(targets.dbPath, "", { flag: "wx", mode: 0o600 });
execFileSync(process.execPath, [prismaCli, "db", "push", "--skip-generate"], {
  cwd: repoRoot,
  env: { ...process.env, DATABASE_URL: dbUrl, BIOGENIUS_ARTIFACT_ROOT: targets.artifactRoot },
  stdio: "inherit",
});

const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const OWNER = { id: "u-wb4b-owner", phone: "13900009601", password: "wb4b-主密码-1" };
const OTHER = { id: "u-wb4b-other", phone: "13900009602", password: "wb4b-副密码-2" };
const RUN_ID = "wb4b-run-main";
const FOREIGN_RUN_ID = "wb4b-run-foreign";

process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_ARTIFACT_ROOT = targets.artifactRoot;
process.env.BIOGENIUS_WB4B_SEED_OUTPUT = targets.outputPath;
const prisma = new PrismaClient();
const auth = require("../../../src/lib/auth");
const storage = await import("../../../src/lib/agent/runtime/artifact-storage");

try {
await prisma.user.create({
  data: { id: OWNER.id, nickname: OWNER.id, orgName: "wb4b", phone: OWNER.phone, passwordHash: auth.hashPassword(OWNER.password), wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
});
await prisma.user.create({
  data: { id: OTHER.id, nickname: OTHER.id, orgName: "wb4b2", phone: OTHER.phone, passwordHash: auth.hashPassword(OTHER.password), wallet: { create: { availableFen: 50000, frozenFen: 0 } } },
});
const project = await prisma.project.create({ data: { userId: OWNER.id, name: "wb4b" } });
await prisma.agentRun.create({
  data: { id: RUN_ID, userId: OWNER.id, projectId: project.id, status: "completed", engineVersion: "wb4b", idempotencyKey: "wb4b-main", inputHash: "c".repeat(64) },
});
await prisma.agentRun.create({
  data: { id: FOREIGN_RUN_ID, userId: OTHER.id, projectId: (await prisma.project.create({ data: { userId: OTHER.id, name: "wb4b-foreign" } })).id, status: "completed", engineVersion: "wb4b", idempotencyKey: "wb4b-foreign", inputHash: "d".repeat(64) },
});
for (let seq = 1; seq <= 4; seq++) {
  await prisma.agentRunEvent.create({
    data: { runId: RUN_ID, seq, type: seq === 4 ? "completed" : "progress", payloadJson: JSON.stringify({ step: seq }) },
  });
}

const ARTIFACTS = [
  { key: "counts", name: "counts.tsv", mediaType: "text/tab-separated-values", text: "gene\tsample\nENSG1\t42\n" },
  // CJK + HTML metacharacters: exercises entry-name flattening, manifest bytes
  // accounting and the report's escapeHtml path end to end.
  { key: "tricky", name: "结果汇总<b>注入&'.txt", mediaType: "text/plain", text: "<script>alert(1)</script> & 数据行 1\n" },
  { key: "empty", name: "empty.txt", mediaType: "text/plain", text: "" },
];

const seeded = [];
for (const spec of ARTIFACTS) {
  const bytes = Buffer.from(spec.text, "utf8");
  const manifest = await storage.stageRunArtifact({
    runId: RUN_ID,
    ownerUserId: OWNER.id,
    projectId: project.id,
    name: spec.name,
    mediaType: spec.mediaType,
    bytes: new Uint8Array(bytes),
    origin: { runId: RUN_ID, kind: "run_output" },
  });
  const row = await prisma.agentArtifact.create({
    data: {
      runId: RUN_ID,
      ownerUserId: OWNER.id,
      projectId: project.id,
      name: manifest.name,
      uri: manifest.uri,
      mediaType: manifest.mediaType,
      sizeBytes: BigInt(manifest.sizeBytes),
      sha256: manifest.sha256,
      metadataJson: JSON.stringify({ seededBy: "wb4b" }),
    },
  });
  seeded.push({
    key: spec.key,
    artifactId: row.id,
    name: manifest.name,
    mediaType: manifest.mediaType,
    sizeBytes: manifest.sizeBytes,
    sha256: manifest.sha256,
    bytesB64: bytes.toString("base64"),
    blobPath: join(targets.artifactRoot, RUN_ID, manifest.sha256),
  });
}

// A foreign artifact owned by OTHER inside the foreign run — cross-run and
// cross-owner negatives fetch its id against the OWNER's run URL.
const foreignBytes = Buffer.from("foreign secret\n", "utf8");
const foreignManifest = await storage.stageRunArtifact({
  runId: FOREIGN_RUN_ID,
  ownerUserId: OTHER.id,
  projectId: (await prisma.project.findFirstOrThrow({ where: { userId: OTHER.id } })).id,
  name: "foreign-secret.txt",
  mediaType: "text/plain",
  bytes: new Uint8Array(foreignBytes),
  origin: { runId: FOREIGN_RUN_ID, kind: "run_output" },
});
const foreignRow = await prisma.agentArtifact.create({
  data: {
    runId: FOREIGN_RUN_ID, ownerUserId: OTHER.id,
    projectId: (await prisma.project.findFirstOrThrow({ where: { userId: OTHER.id } })).id,
    name: foreignManifest.name, uri: foreignManifest.uri, mediaType: foreignManifest.mediaType,
    sizeBytes: BigInt(foreignManifest.sizeBytes), sha256: foreignManifest.sha256,
  },
});

writeFileSync(
  targets.outputPath,
  JSON.stringify(
    {
      fixtureRoot: targets.root,
      artifactRoot: targets.artifactRoot,
      seedOutputPath: targets.outputPath,
      proof: seedProof,
      runId: RUN_ID,
      foreignRunId: FOREIGN_RUN_ID,
      foreignArtifactId: foreignRow.id,
      foreignArtifactName: foreignManifest.name,
      foreignArtifactSha256: foreignManifest.sha256,
      foreignArtifactBytesB64: foreignBytes.toString("base64"),
      owner: OWNER,
      other: OTHER,
      artifacts: seeded,
      integrity: seeded.map((entry) => ({ artifactId: entry.artifactId, sha256: createHash("sha256").update(Buffer.from(entry.bytesB64, "base64")).digest("hex") })),
    },
    null,
    2,
  ),
  { flag: "wx", mode: 0o600 },
);
console.log("seed: run", RUN_ID, "with", seeded.length, "artifacts; foreign artifact", foreignRow.id);
console.log("seed: output", targets.outputPath);
} finally {
  await prisma.$disconnect();
}
