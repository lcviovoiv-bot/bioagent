import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type { RunReport } from "../src/lib/agent/runtime/run-report";

const testRoot = mkdtempSync(join(tmpdir(), "biomni-run-report-"));
const dbFile = join(testRoot, "report.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
const artifactRoot = join(testRoot, "artifacts");
process.env.BIOGENIUS_ARTIFACT_ROOT = artifactRoot;

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let buildReport: typeof import("../src/lib/agent/runtime/run-report").buildReport;
let renderReportHtml: typeof import("../src/lib/agent/runtime/run-report").renderReportHtml;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
let getReport: typeof import("../src/app/api/agent-runs/[id]/report/route").GET;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession } = await import("../src/lib/auth"));
  ({ buildReport, renderReportHtml } = await import("../src/lib/agent/runtime/run-report"));
  ({ stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));
  ({ GET: getReport } = await import("../src/app/api/agent-runs/[id]/report/route"));
});

const openClients: PrismaClient[] = [];
function trackedClient(): PrismaClient {
  const db = new PrismaClient();
  openClients.push(db);
  return db;
}

after(async () => {
  try {
    if (appPrisma) await appPrisma.$disconnect().catch(() => undefined);
    await Promise.all(openClients.map((db) => db.$disconnect().catch(() => undefined)));
  } finally {
    const fs = await import("node:fs/promises");
    await fs.rm(testRoot, { recursive: true, force: true });
  }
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
  it("returns an empty report for owned runs regardless of status", async () => {
    const { db, userId, projectId, token } = await seedUser();
    for (const status of ["completed", "failed"]) {
      const run = await db.agentRun.create({ data: {
        userId, projectId, status, engineVersion: "v1", idempotencyKey: `empty-${seedCounter}-${status}`, inputHash: "a".repeat(64),
      } });
      const res = await getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report`, { headers: headers(token) }), ctx(run.id));
      assert.equal(res.status, 200);
      const report = await res.json() as RunReport;
      assert.deepEqual(report.artifacts, []);
      assert.deepEqual(report.events, []);
      assert.ok(report.missing.includes("artifacts"));
    }
  });

  it("distinguishes a backend failure from an empty report or a missing run", async () => {
    const { db, userId, projectId, token } = await seedUser();
    const run = await db.agentRun.create({ data: {
      userId, projectId, status: "failed", engineVersion: "v1", idempotencyKey: `failure-${seedCounter}`, inputHash: "a".repeat(64),
    } });
    const read = () => getReport(new Request(`http://localhost/api/agent-runs/${run.id}/report`, { headers: headers(token) }), ctx(run.id));
    assert.equal((await read()).status, 200);
    await db.$executeRawUnsafe('ALTER TABLE "AgentRun" RENAME TO "AgentRun_report_failure_test"');
    try {
      const res = await read();
      assert.equal(res.status, 500);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(await res.json(), { error: "report_unavailable" });
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "AgentRun_report_failure_test" RENAME TO "AgentRun"');
    }
    assert.equal((await read()).status, 200);
  });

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

describe("run report origin projection and resource budgets", () => {
  async function seedArtifact(
    db: PrismaClient,
    runId: string,
    userId: string,
    projectId: string,
    name: string,
    bytes: Buffer,
    metadata: Record<string, unknown> = { origin: { kind: "worker", runId } },
  ) {
    const manifest = await stageRunArtifact({ runId, ownerUserId: userId, projectId, name, mediaType: "text/plain", bytes, origin: { kind: "worker", runId } });
    return db.agentArtifact.create({
      data: {
        runId, ownerUserId: userId, projectId, name: manifest.name, uri: manifest.uri,
        mediaType: manifest.mediaType, sizeBytes: BigInt(manifest.sizeBytes), sha256: manifest.sha256,
        metadataJson: JSON.stringify(metadata),
      },
    });
  }

  it("re-projects artifact origin to a whitelist and drops extra sensitive fields from JSON and HTML", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `originproj-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await seedArtifact(db, run.id, userId, projectId, "proj.txt", Buffer.from("ok"), {
      origin: { kind: "worker", runId: run.id, sourceUri: "s3://secret-bucket/x", debugSecret: "super-secret", rawArgs: { enzyme: "EcoRI" }, token: "tk" },
      extraTop: "should-not-leak",
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    const origin = report.artifacts[0].origin as Record<string, unknown>;
    assert.ok(origin);
    assert.deepEqual(Object.keys(origin).sort(), ["kind", "runId"], "worker origin must only expose kind/runId");
    assert.equal(origin.kind, "worker");
    assert.equal(origin.runId, run.id);
    assert.equal("sourceUri" in origin, false);
    assert.equal("debugSecret" in origin, false);
    assert.equal("rawArgs" in origin, false);
    assert.equal("token" in origin, false);
    assert.equal(report.artifacts[0].verification, "verified", "valid projected origin still verifies bytes");

    const json = JSON.stringify(report);
    assert.equal(json.includes("secret-bucket"), false);
    assert.equal(json.includes("super-secret"), false);
    assert.equal(json.includes("should-not-leak"), false);
    const html = renderReportHtml(report);
    assert.equal(html.includes("secret-bucket"), false);
    assert.equal(html.includes("super-secret"), false);
    assert.equal(html.includes("should-not-leak"), false);
    await db.$disconnect();
  });

  it("projects native-tool and a1-output origins to their exact whitelisted shapes", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `originshape-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await db.agentArtifact.create({
      data: {
        runId: run.id, ownerUserId: userId, projectId, name: "tool.bin", uri: `biogenius-artifact://sha256/${"1".repeat(64)}`,
        mediaType: "text/plain", sizeBytes: BigInt(0), sha256: "1".repeat(64),
        metadataJson: JSON.stringify({ origin: { kind: "native-tool", runId: run.id, toolName: "aligner", revision: 7, token: "x" } }),
      },
    });
    await db.agentArtifact.create({
      data: {
        runId: run.id, ownerUserId: userId, projectId, name: "a1.bin", uri: `biogenius-artifact://sha256/${"2".repeat(64)}`,
        mediaType: "text/plain", sizeBytes: BigInt(0), sha256: "2".repeat(64),
        metadataJson: JSON.stringify({ origin: { kind: "a1-output", runId: run.id, revision: 3, toolName: "drop-me", sourceUri: "gs://x" } }),
      },
    });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    const tool = report.artifacts.find((a) => a.name === "tool.bin");
    const a1 = report.artifacts.find((a) => a.name === "a1.bin");
    assert.ok(tool && a1);
    assert.deepEqual(Object.keys(tool.origin as Record<string, unknown>).sort(), ["kind", "runId", "toolName"]);
    assert.deepEqual(Object.keys(a1.origin as Record<string, unknown>).sort(), ["kind", "revision", "runId"]);
    await db.$disconnect();
  });

  it("caps the event stream, exposes the real cutoff cursor and marks the snapshot limited", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `manyevents-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: `me-${run.id}-${i}`, runId: run.id, seq: i + 1, type: i === 11 ? "completed" : "tick", payloadJson: JSON.stringify({ n: i }),
    }));
    await db.agentRunEvent.createMany({ data: rows });
    const report = await buildReport(userId, run.id, { maxEvents: 5 });
    assert.ok(report);
    assert.equal(report.snapshot.lastEventSeq, 12);
    assert.equal(report.snapshot.eventCount, 5);
    assert.equal(report.snapshot.eventsTruncated, true);
    assert.equal(report.snapshot.omittedEventCount, 7);
    assert.equal(report.snapshot.includedEventSeq, 5);
    assert.equal(report.snapshot.limited, true);
    assert.equal(report.events.length, 5);
    assert.equal(report.events[4].seq, 5);
    await db.$disconnect();
  });

  it("caps the artifact list and reports the exact omitted count", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `manyart-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    for (let i = 0; i < 5; i += 1) {
      await seedArtifact(db, run.id, userId, projectId, `a${i}.txt`, Buffer.from(`b${i}`));
    }
    const report = await buildReport(userId, run.id, { maxArtifacts: 2 });
    assert.ok(report);
    assert.equal(report.artifacts.length, 2);
    assert.equal(report.snapshot.artifactsTruncated, true);
    assert.equal(report.snapshot.omittedArtifactCount, 3);
    assert.equal(report.snapshot.limited, true);
    await db.$disconnect();
  });

  it("enforces the aggregate byte budget before reading, leaving over-budget artifacts unverified", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `budget-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    const bytes = Buffer.from("x".repeat(10));
    for (let i = 0; i < 4; i += 1) {
      await seedArtifact(db, run.id, userId, projectId, `b${i}.txt`, bytes);
    }
    const report = await buildReport(userId, run.id, { maxTotalVerifyBytes: 25, maxInlineVerifyBytes: 100 });
    assert.ok(report);
    const verified = report.artifacts.filter((a) => a.verification === "verified");
    const budgeted = report.artifacts.filter((a) => a.verificationNote === "aggregate_budget_exceeded");
    assert.equal(verified.length, 2, "two 10-byte artifacts fit within the 25-byte budget");
    assert.equal(budgeted.length, 2, "the remaining two exceed the aggregate budget");
    for (const a of budgeted) assert.equal(a.verification, "unverified");
    await db.$disconnect();
  });

  it("refuses oversized event payload and artifact metadata before parsing them", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `oversize-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await db.agentRunEvent.create({
      data: { id: `bigp-${run.id}`, runId: run.id, seq: 1, type: "probe", payloadJson: JSON.stringify({ blob: "y".repeat(5000) }) },
    });
    await db.agentArtifact.create({
      data: {
        runId: run.id, ownerUserId: userId, projectId, name: "meta.txt", uri: `biogenius-artifact://sha256/${"e".repeat(64)}`,
        mediaType: "text/plain", sizeBytes: BigInt(0), sha256: "e".repeat(64),
        metadataJson: JSON.stringify({ origin: { kind: "worker", runId: run.id }, blob: "z".repeat(5000) }),
      },
    });
    const report = await buildReport(userId, run.id, { maxEventPayloadChars: 100, maxMetadataChars: 100 });
    assert.ok(report);
    assert.equal(report.events[0].payloadOversize, true);
    assert.equal(report.events[0].payloadParseError, false);
    assert.deepEqual(report.events[0].payload, {});
    assert.equal(report.artifacts[0].metadataOversize, true);
    assert.equal(report.artifacts[0].metadataParseError, false);
    assert.equal(report.artifacts[0].origin, null);
    assert.equal(report.artifacts[0].verification, "unverified");
    assert.equal(report.artifacts[0].verificationNote, "metadata_oversize");
    await db.$disconnect();
  });

  it("enforces the length budget at the DB layer, not after loading a multi-MB payload into memory", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `db-budget-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    // A genuinely large payload (5MiB) that must be clipped inside the SQL query:
    // the DB reports length() and returns NULL instead of shipping the bytes.
    const hugePayload = JSON.stringify({ blob: "x".repeat(5 * 1024 * 1024) });
    await db.agentRunEvent.create({
      data: { id: `hugep-${run.id}`, runId: run.id, seq: 1, type: "probe", payloadJson: hugePayload },
    });
    await db.agentArtifact.create({
      data: {
        runId: run.id, ownerUserId: userId, projectId, name: "bigmeta.txt", uri: `biogenius-artifact://sha256/${"f".repeat(64)}`,
        mediaType: "text/plain", sizeBytes: BigInt(0), sha256: "f".repeat(64),
        metadataJson: JSON.stringify({ origin: { kind: "worker", runId: run.id }, blob: "w".repeat(3 * 1024 * 1024) }),
      },
    });

    // Tiny budgets: the DB must refuse/omit the large columns before returning rows.
    const report = await buildReport(userId, run.id, { maxEventPayloadChars: 1024, maxMetadataChars: 1024 });
    assert.ok(report);
    assert.equal(report.events[0].payloadOversize, true, "a 5MiB payload must be refused at the DB layer, marked oversize");
    assert.equal(report.events[0].payloadParseError, false);
    assert.deepEqual(report.events[0].payload, {}, "no bytes of the oversize payload may leak into the report");
    assert.equal(report.artifacts[0].metadataOversize, true, "a 3MiB metadata blob must be refused at the DB layer");
    assert.equal(report.artifacts[0].metadataParseError, false);
    assert.equal(report.artifacts[0].origin, null);
    await db.$disconnect();
  });

  it("never marks an artifact verified when its bytes are unavailable on read", async () => {
    const { db, userId, projectId } = await seedUser();
    const run = await db.agentRun.create({
      data: { userId, projectId, status: "completed", engineVersion: "v1", idempotencyKey: `missing-${seedCounter}`, inputHash: "a".repeat(64) },
    });
    await seedArtifact(db, run.id, userId, projectId, "gone.txt", Buffer.from("gone"));
    await rm(join(artifactRoot, run.id), { recursive: true, force: true });
    const report = await buildReport(userId, run.id);
    assert.ok(report);
    assert.equal(report.artifacts[0].verification, "unverified");
    assert.equal(report.artifacts[0].verificationNote, "artifact_missing");
    await db.$disconnect();
  });
});
