import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { buildApprovedReferenceMounts } from "../src/lib/agent/runtime/reference-mounts";
import { preflightReferenceBindings } from "../src/lib/references/registry";
import { appendResourceDecisionEvent } from "../src/lib/agent/runtime/resource-decision-events";

// Isolated, fresh SQLite and reference registry. No production resources.
const root = mkdtempSync(join(tmpdir(), "resource-decisions-test-"));
const registryRoot = join(root, "registry");
const dbPath = join(root, "fixture.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
const db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
const inputHash = "a".repeat(64);
const bytes = Buffer.from("synthetic reference");
let binding: { resourceId: string; version: string; manifestSha256: string };
let valid: Record<string, unknown>;

before(async () => {
  writeFileSync(dbPath, "", { flag: "wx" });
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--schema", "prisma/schema.prisma"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  const dir = join(registryRoot, "star", "test-v1");
  mkdirSync(join(dir, "index"), { recursive: true });
  writeFileSync(join(dir, "index", "part.bin"), bytes);
  const manifest = {
    schemaVersion: 1, resourceId: "star", version: "test-v1", source: { name: "fixture", version: "1", uri: null, license: "test" },
    species: "human", assembly: "GRCh38", annotationRelease: null, index: { name: "STAR", version: "1", builder: "STAR", parameters: {} }, compatibleTools: [],
    files: [{ path: "index/part.bin", bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }],
    runtime: { accelerator: "cpu", minimumMemoryBytes: 1, minimumDiskBytes: 1 }, license: { status: "approved", terms: "fixture" },
    ownerScope: { kind: "project", projectId: "p", ownerId: "u" },
    validation: { state: "available", checksumsVerifiedAt: "2026-10-24T00:00:00.000Z", toolValidatedAt: "2026-10-24T00:00:01.000Z", gpuValidatedAt: null, evidence: "fixture" },
  };
  const raw = JSON.stringify(manifest);
  writeFileSync(join(dir, "manifest.json"), raw);
  binding = { resourceId: "star", version: "test-v1", manifestSha256: createHash("sha256").update(raw).digest("hex") };
  const { bindings } = await preflightReferenceBindings({ registryRoot, ownerScope: { ownerId: "u", projectId: "p" }, bindings: [binding] });
  const snapshot = buildApprovedReferenceMounts({ runId: "run", ownerId: "u", projectId: "p", inputHash, revision: 1, bindings });
  await db.user.create({ data: { id: "u", phone: "13800001111", nickname: "fixture", orgName: "fixture", passwordHash: "fixture" } });
  await db.project.create({ data: { id: "p", userId: "u", name: "fixture" } });
  await db.agentRun.create({ data: { id: "run", userId: "u", projectId: "p", status: "running", engineVersion: "fixture", idempotencyKey: "fixture", inputHash, approvedPlanRevisionId: "rev" } });
  await db.agentPlanRevision.create({ data: { id: "rev", runId: "run", revision: 1, status: "approved", inputHash, approvedByUserId: "u", approvedAt: new Date(), planJson: JSON.stringify({ params: { referenceBindings: [binding] } }) } });
  await db.agentRunEvent.create({ data: { runId: "run", seq: 1, type: "approval_evidence", payloadJson: JSON.stringify({ revision: 1, inputHash, approvedByUserId: "u", referenceMounts: snapshot }) } });
  valid = { schema: 1, runId: "run", revision: 1, inputHash, decisions: [{ source: "reference_registry", ...binding, decision: "selected" }] };
});
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); });

test("selected and rejected decisions persist as run-bound events", async () => {
  const first = await appendResourceDecisionEvent(db, valid, registryRoot);
  const secondInput = { ...valid, decisions: [{ source: "reference_registry", ...binding, decision: "rejected" }] };
  const second = await appendResourceDecisionEvent(db, secondInput, registryRoot);
  assert.equal(first.seq, 2); assert.equal(second.seq, 3);
  assert.equal(first.type, "resource_decision_v1");
  assert.deepEqual(JSON.parse(first.payloadJson), valid);
  assert.deepEqual(JSON.parse(second.payloadJson), secondInput);
});

test("untrusted observations and approval mismatches never append events", async () => {
  const beforeCount = await db.agentRunEvent.count();
  const d = { source: "reference_registry", ...binding, decision: "selected" };
  for (const candidate of [
    { ...valid, runId: "other" }, { ...valid, revision: 2 }, { ...valid, inputHash: "b".repeat(64) },
    { ...valid, decisions: [{ ...d, resourceId: "unknown" }] }, { ...valid, decisions: [{ ...d, version: "other" }] },
    { ...valid, decisions: [{ ...d, manifestSha256: "c".repeat(64) }] }, { ...valid, decisions: [{ ...d, source: "other" }] },
    { ...valid, decisions: [{ ...d, decision: "maybe" }] }, { ...valid, decisions: [d, d] }, { ...valid, extra: true },
  ]) await assert.rejects(appendResourceDecisionEvent(db, candidate, registryRoot));
  await db.agentPlanRevision.update({ where: { id: "rev" }, data: { status: "draft" } });
  await assert.rejects(appendResourceDecisionEvent(db, valid, registryRoot));
  await db.agentPlanRevision.update({ where: { id: "rev" }, data: { status: "approved" } });
  writeFileSync(join(registryRoot, "star", "test-v1", "index", "part.bin"), "tampered");
  await assert.rejects(appendResourceDecisionEvent(db, valid, registryRoot));
  assert.equal(await db.agentRunEvent.count(), beforeCount);
});
