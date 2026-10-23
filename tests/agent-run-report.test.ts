import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { prisma as appPrisma } from "../src/lib/db";
import { createUserSession } from "../src/lib/auth";
import { buildReport, renderReportHtml, type RunReport } from "../src/lib/agent/runtime/run-report";
import { stageRunArtifact } from "../src/lib/agent/runtime/artifact-storage";
import { GET as getReport } from "../src/app/api/agent-runs/[id]/report/route";

const testRoot = mkdtempSync(join(tmpdir(), "biomni-run-report-"));
const dbFile = join(testRoot, "report.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
const artifactRoot = join(testRoot, "artifacts");
process.env.BIOGENIUS_ARTIFACT_ROOT = artifactRoot;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
});

const openClients: PrismaClient[] = [];
function trackedClient(): PrismaClient {
  const db = new PrismaClient();
  openClients.push(db);
  return db;
}

after(async () => {
  await appPrisma.$disconnect().catch(() => undefined);
  await Promise.all(openClients.map((db) => db.$disconnect().catch(() => undefined)));
  const fs = await import("node:fs/promises");
  await fs.rm(testRoot, { recursive: true, force: true });
});

let seedCounter = 0;
async function seedUser() {
  seedCounter += 1;
  const db = trackedClient();
  const userId = `report-user-${process.pid}-${seedCounter}`;
  const phone = `139${String(process.pid).padStart(8, "0").slice(-8)}${String(seedCounter).padStart(2, "0")}`.slice(0, 11);
  await db.user.create({ data: { id: userId, nickname: "report", orgName: "test", phone } });
  const project = await db.project.create({ data: { userId, name: "report test" } });
  const token = await createUserSession(userId);
  return { db, userId, projectId: project.id, token };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const headers = (token: string, extra?: Record<string, string>) => ({ "x-auth-token": token, ...extra });

/** Create an owned run and a verified artifact, returning the pieces for assertions. */
async function seedRun(db: PrismaClient, userId: string, projectId: string, opts: { status?: string } = {}) {
  const run = await db.agentRun.create({
    data: {
      userId,
      projectId,
      status: opts.status ?? "completed",
      engineVersion: "v1",
      idempotencyKey: `report-${seedCounter}-${Date.now()}`,
      inputHash: "a".repeat(64),
    },
  });
  const bytes = Buffer.from("real report bytes");
  const manifest = await stageRunArtifact({
    runId: run.id, ownerUserId: userId, projectId, name: "report.pdf", mediaType: "application/pdf", bytes,
    origin: { kind: "worker", runId: run.id },
  });
  const artifact = await db.agentArtifact.create({
    data: {
      runId: run.id, ownerUserId: userId, projectId, name: manifest.name, uri: manifest.uri,
      mediaType: manifest.mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
      metadataJson: JSON.stringify({ origin: { kind: "worker", runId: run.id } }),
    },
  });
  await db.agentRunEvent.create({ data: { id: `e1-${run.id}`, runId: run.id, seq: 1, type: "queued", payloadJson: JSON.stringify({ message: "queued" }) } });
  await db.agentRunEvent.create({ data: { id: `e2-${run.id}`, runId: run.id, seq: 2, type: "completed", payloadJson: JSON.stringify({ text: "done" }) } });
  return { run, artifact, manifest, bytes };
}

describe("run report buildReport", () => {
  it("builds a completed run report with status, evidence scope, snapshot cursor and no fabricated conclusion", async () => {
    const { db, userId, projectId } = await seedUser();
    const { run } = await seedRun(db, userId, projectId, { status: "completed" });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    assert.equal(report.status, "completed");
    assert.ok(report.capturedAt);
    assert.equal(report.snapshot.lastEventSeq, 2);
    assert.equal(report.snapshot.eventCount, 2);
    assert.equal(report.snapshot.limited, false);
    assert.deepEqual(report.evidenceScope, ["run", "events", "artifacts"]);
    assert.deepEqual(report.missing, ["approved_revision"]);
    assert.equal(report.artifacts.length, 1);
    assert.equal(report.artifacts[0].verification, "verified");
    assert.equal(report.artifacts[0].ref, `artifact:${(report.artifacts[0] as { id: string }).id}`);
    assert.equal("uri" in (report.artifacts[0] as unknown as Record<string, unknown>), false, "must not expose storage uri");
    assert.ok(report.scientificOutcome);
    assert.equal(report.scientificOutcome.state, "completed");
    assert.equal(report.scientificOutcome.verifiedArtifactCount, 1);
    await db.$disconnect();
  });

  it("returns null for a run owned by another user and for a missing run", async () => {
    const { db, userId, projectId } = await seedUser();
    const other = await seedUser();
    const { run } = await seedRun(db, userId, projectId, { status: "completed" });
    assert.equal(await buildReport(other.userId, run.id), null);
    assert.equal(await buildReport(userId, "nonexistent-run"), null);
    await db.$disconnect();
    await other.db.$disconnect();
  });

  it("does not emit a successful scientific conclusion for failed / cancelled / queued runs", async () => {
    const { db, userId, projectId } = await seedUser();
    for (const status of ["failed", "cancelled"]) {
      const { run } = await seedRun(db, userId, projectId, { status });
      const report = await buildReport(userId, run.id);
      assert.ok(report);
      assert.equal(report.status, status);
      assert.equal(report.scientificOutcome, null, `status ${status} must not produce a scientific outcome`);
      assert.equal(report.snapshot.limited, false, `terminal status ${status} with a stable event stream is a full snapshot`);
    }
    for (const status of ["queued", "running"]) {
      const { run } = await seedRun(db, userId, projectId, { status });
      const report = await buildReport(userId, run.id);
      assert.ok(report);
      assert.equal(report.scientificOutcome, null, `status ${status} must not produce a scientific outcome`);
      assert.equal(report.snapshot.limited, true, `non-terminal status ${status} must be a limited snapshot`);
    }
    await db.$disconnect();
  });

  it("strips credentials, paths, source URIs, private reasoning, raw args and accounting fields from event payloads", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `strip-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await db.agentRunEvent.create({
      data: {
        id: `strip-e-${run.id}`, runId: run.id, seq: 1, type: "probe",
        payloadJson: JSON.stringify({
          token: "super-secret", apiKey: "k", session: "s", password: "p",
          uri: "biogenius-artifact://sha256/abc", path: "/etc/passwd", source: "https://example.invalid/x",
          reasoning: "private monologue", chainOfThought: "hidden", private: true,
          args: { enzyme: "EcoRI" }, arguments: [1], parameters: { a: 1 }, input: "raw",
          budget: { fen: 999 }, consumed: 5, wallet: "x", amount: 100,
          text: "file:///etc/hosts and /var/log", sha256: "a".repeat(64), keep: "visible",
        }),
      },
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    const payload = report.events[0].payload as Record<string, unknown>;
    assert.equal("token" in payload, false);
    assert.equal("apiKey" in payload, false);
    assert.equal("uri" in payload, false);
    assert.equal("path" in payload, false);
    assert.equal("reasoning" in payload, false);
    assert.equal("args" in payload, false);
    assert.equal("budget" in payload, false);
    assert.equal(payload.keep, "visible");
    assert.equal(payload.sha256, "a".repeat(64));
    assert.equal(payload.text, "[redacted-uri]");
    await db.$disconnect();
  });

  it("survives bad event JSON and bad artifact metadata JSON", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `badjson-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await db.agentRunEvent.create({ data: { id: `bj-${run.id}`, runId: run.id, seq: 1, type: "broken", payloadJson: "{not-json" } });
    await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: userId, projectId, name: "bad.txt", uri: `biogenius-artifact://sha256/${"b".repeat(64)}`, mediaType: "text/plain", sizeBytes: BigInt(0), sha256: "b".repeat(64), metadataJson: "{broken" },
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    assert.equal(report.events[0].payloadParseError, true);
    assert.deepEqual(report.events[0].payload, {});
    assert.equal(report.artifacts[0].metadataParseError, true);
    assert.equal(report.artifacts[0].manifestValid, false);
    assert.equal(report.artifacts[0].verification, "unverified");
    await db.$disconnect();
  });

  it("keeps oversized sizeBytes exact and refuses to claim verification", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `big-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    const huge = "9007199254740993"; // 2^53 + 1: valid 64-bit integer, not a safe JS integer
    await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: userId, projectId, name: "big.bin", uri: `biogenius-artifact://sha256/${"c".repeat(64)}`, mediaType: "application/octet-stream", sizeBytes: BigInt(huge), sha256: "c".repeat(64) },
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    assert.equal(report.artifacts[0].sizeBytes, huge, "size must stay exact as a string");
    assert.equal(report.artifacts[0].manifestValid, false);
    assert.equal(report.artifacts[0].verification, "unverified");
    await db.$disconnect();
  });

  it("marks tampered or size-mismatched bytes as integrity-mismatch, never verified", async () => {
    const { db, userId, projectId } = await seedUser();
    const { run, manifest } = await seedRun(db, userId, projectId, { status: "completed" });

    // Tamper the staged bytes (file changed after recording).
    const filePath = join(artifactRoot, run.id, manifest.sha256);
    await chmod(filePath, 0o600);
    await writeFile(filePath, Buffer.from("changed payload"));
    const tampered = await buildReport(userId, run.id);
    assert.ok(tampered);
    assert.equal(tampered.artifacts[0].verification, "integrity-mismatch");

    // Read boundary: declared size larger than the actual bytes on disk.
    await rm(filePath, { force: true });
    const big = Buffer.from("x".repeat(manifest.sizeBytes + 10));
    const manifest2 = await stageRunArtifact({ runId: run.id, ownerUserId: userId, projectId, name: "boundary.bin", mediaType: "application/octet-stream", bytes: big, origin: { kind: "worker", runId: run.id } });
    await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: userId, projectId, name: manifest2.name, uri: manifest2.uri, mediaType: manifest2.mediaType, sizeBytes: BigInt(manifest2.sizeBytes + 5), sha256: manifest2.sha256, metadataJson: JSON.stringify({ origin: { kind: "worker", runId: run.id } }) },
    });
    const boundary = await buildReport(userId, run.id);
    assert.ok(boundary);
    const boundaryArtifact = boundary.artifacts.find((a) => a.name === "boundary.bin");
    assert.ok(boundaryArtifact);
    assert.equal(boundaryArtifact.verification, "integrity-mismatch");
    await db.$disconnect();
  });

  it("marks an artifact whose origin.runId does not match the run as unverified", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `origin-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    const manifest = await stageRunArtifact({ runId: run.id, ownerUserId: userId, projectId, name: "mismatch.txt", mediaType: "text/plain", bytes: Buffer.from("x"), origin: { kind: "worker", runId: run.id } });
    await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: userId, projectId, name: manifest.name, uri: manifest.uri, mediaType: manifest.mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256, metadataJson: JSON.stringify({ origin: { kind: "worker", runId: "some-other-run" } }) },
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    assert.equal(report.artifacts[0].manifestValid, true);
    assert.equal(report.artifacts[0].verification, "unverified");
    assert.equal(report.artifacts[0].verificationNote, "origin_run_mismatch");
    await db.$disconnect();
  });
});

describe("run report route", () => {
  it("serves JSON with no-store, nosniff and cross-owner 404 / anonymous 401", async () => {
    const { db, userId, projectId, token } = await seedUser();
    const other = await seedUser();
    const { run } = await seedRun(db, userId, projectId, { status: "completed" });

    const res = await getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report`, { headers: headers(token) }), ctx(run.id));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const json = await res.json() as RunReport;
    assert.equal(json.runId, run.id);

    const cross = await getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report`, { headers: headers(other.token) }), ctx(run.id));
    assert.equal(cross.status, 404);

    const anon = await getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report`), ctx(run.id));
    assert.equal(anon.status, 401);

    await db.$disconnect();
    await other.db.$disconnect();
  });

  it("serves self-contained HTML from the same structure with full escaping", async () => {
    const { db, userId, projectId, token } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `html-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await db.agentArtifact.create({
      data: { runId: run.id, ownerUserId: userId, projectId, name: '<script>alert("xss")</script>.pdf', uri: `biogenius-artifact://sha256/${"d".repeat(64)}`, mediaType: "text/html", sizeBytes: BigInt(0), sha256: "d".repeat(64) },
    });
    await db.agentRunEvent.create({ data: { id: `html-e-${run.id}`, runId: run.id, seq: 1, type: "completed", payloadJson: JSON.stringify({ text: '<img src=x onerror=alert(1)>' }) } });

    const res = await getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report?format=html`, { headers: headers(token) }), ctx(run.id));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const html = await res.text();
    assert.equal(html.includes('<script>alert("xss")</script>'), false, "raw script tag must not appear");
    assert.ok(html.includes("&lt;script&gt;"), "artifact name must be escaped");
    assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"), "event payload must be escaped");

    // Same source: one buildReport feeds both JSON serialization and HTML rendering.
    const direct = await buildReport(userId, run.id);
    assert.ok(direct);
    assert.equal(JSON.stringify(direct).includes(run.id), true, "JSON serializes the same structure without BigInt");
    assert.ok(renderReportHtml(direct).includes("&lt;script&gt;"));
    assert.ok(renderReportHtml(direct).includes("&lt;img src=x onerror=alert(1)&gt;"));

    await db.$disconnect();
  });
});
