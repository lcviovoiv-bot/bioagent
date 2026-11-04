/**
 * T16 — authorized inline artifact preview (`?disposition=inline`).
 *
 * Covers the positive policy (inert media type under the cap), the refusals that
 * must stay downloads (SVG/HTML/octet-stream, over-cap, unknown/typo disposition)
 * and the authorization boundary (cross-owner, cross-project) at the route.
 *
 * Uses an isolated temp SQLite DB and artifact store, bound before the app
 * singleton chain is imported (same harness shape as
 * `tests/artifact-download-filename.test.ts`).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { INLINE_PREVIEW_MAX_BYTES, decideArtifactPreview } from "../src/lib/agent/runtime/artifact-preview";

const root = mkdtempSync(join(tmpdir(), "artifact-preview-"));
const dbFile = join(root, "test.db");
const overrides = {
  DATABASE_URL: `file:${dbFile.replaceAll("\\", "/")}`,
  BIOGENIUS_ARTIFACT_ROOT: join(root, "artifacts"),
  BIOGENIUS_CONTROL_PROXY: "0",
  SESSION_SECRET: "artifact-preview-test-secret",
};
const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
Object.assign(process.env, overrides);

let prisma: typeof import("../src/lib/db").prisma;
let GET: typeof import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route").GET;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
let cookie: string;
let otherCookie: string;
let runId: string;
let projectId: string;
const ownerId = "artifact-preview-owner";
const otherId = "artifact-preview-other";

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: overrides.DATABASE_URL }, stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ GET } = await import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route"));
  ({ stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));
  const { createUserSession, SESSION_COOKIE } = await import("../src/lib/auth");
  await prisma.user.create({ data: { id: ownerId, nickname: "owner", orgName: "test", phone: "13900000140" } });
  await prisma.user.create({ data: { id: otherId, nickname: "other", orgName: "test", phone: "13900000141" } });
  const project = await prisma.project.create({ data: { userId: ownerId, name: "preview" } });
  projectId = project.id;
  const run = await prisma.agentRun.create({ data: {
    userId: ownerId, projectId, status: "completed", engineVersion: "v1",
    idempotencyKey: "artifact-preview", inputHash: "a".repeat(64),
  } });
  runId = run.id;
  cookie = `${SESSION_COOKIE}=${encodeURIComponent(await createUserSession(ownerId))}`;
  otherCookie = `${SESSION_COOKIE}=${encodeURIComponent(await createUserSession(otherId))}`;
});

after(async () => {
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function stage(mediaType: string, bytes: Buffer, target = { runId, projectId }) {
  const staged = await stageRunArtifact({
    runId: target.runId, ownerUserId: ownerId, projectId: target.projectId,
    name: "staged.bin", mediaType, bytes, origin: { kind: "worker", runId: target.runId },
  });
  return prisma.agentArtifact.create({ data: {
    runId: target.runId, ownerUserId: ownerId, projectId: target.projectId, name: "preview.bin",
    uri: staged.uri, mediaType: staged.mediaType, sizeBytes: BigInt(bytes.length), sha256: staged.sha256,
  } });
}

async function get(artifactId: string, query: string, session = cookie) {
  return GET(new Request(`http://localhost/artifact${query}`, { headers: { cookie: session } }), {
    params: Promise.resolve({ id: runId, artifactId }),
  });
}

test("inert media type under the cap is served inline with a sandbox CSP", async () => {
  const row = await stage("image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const res = await get(row.id, "?disposition=inline");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.match(res.headers.get("content-disposition") ?? "", /^inline; filename="[\x20-\x7e]*"; filename\*=UTF-8''/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
});

test("text preview is inline and text/plain cannot execute script in this origin", async () => {
  const body = Buffer.from("<script>alert(1)</script>\n", "utf8");
  const row = await stage("text/plain", body);
  const res = await get(row.id, "?disposition=inline");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/plain");
  assert.match(res.headers.get("content-disposition") ?? "", /^inline;/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
});

test("no disposition query keeps the download default", async () => {
  const row = await stage("image/png", Buffer.from("png"));
  for (const query of ["", "?disposition=attachment", "?disposition=INLINE", "?disposition=Inline"]) {
    const res = await get(row.id, query);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition") ?? "", /^attachment;/);
    assert.equal(res.headers.get("content-security-policy"), null);
  }
});

test("script-capable and unknown media types are never inlined", async () => {
  for (const mediaType of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/octet-stream"]) {
    const row = await stage(mediaType, Buffer.from("<svg/>"));
    const res = await get(row.id, "?disposition=inline");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-disposition") ?? "", /^attachment;/, mediaType);
    assert.equal(res.headers.get("content-security-policy"), null);
  }
});

test("an over-cap artifact falls back to attachment even when inline is requested", async () => {
  const row = await stage("text/plain", Buffer.alloc(INLINE_PREVIEW_MAX_BYTES + 1, 0x61));
  const res = await get(row.id, "?disposition=inline");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /^attachment;/);
  assert.equal(res.headers.get("content-length"), String(INLINE_PREVIEW_MAX_BYTES + 1));
});

test("another owner cannot preview the artifact", async () => {
  const row = await stage("text/plain", Buffer.from("owner only"));
  const res = await get(row.id, "?disposition=inline", otherCookie);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "artifact_not_found" });
});

test("a cross-project artifact cannot be previewed through another run", async () => {
  const second = await prisma.project.create({ data: { userId: ownerId, name: "other-project" } });
  const otherRun = await prisma.agentRun.create({ data: {
    userId: ownerId, projectId: second.id, status: "completed", engineVersion: "v1",
    idempotencyKey: "artifact-preview-p2", inputHash: "c".repeat(64),
  } });
  const row = await stage("text/plain", Buffer.from("other project"), { runId: otherRun.id, projectId: second.id });
  const res = await get(row.id, "?disposition=inline");
  assert.equal(res.status, 404);
});

test("unauthenticated preview is refused", async () => {
  const row = await stage("text/plain", Buffer.from("needs a session"));
  const res = await GET(new Request(`http://localhost/artifact?disposition=inline`), {
    params: Promise.resolve({ id: runId, artifactId: row.id }),
  });
  assert.ok(res.status === 401 || res.status === 403 || res.status === 404, `unexpected ${res.status}`);
});

test("the policy itself never inlines script-capable types or rows that lie about size", () => {
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "image/png", sizeBytes: 10 }), { inline: true, mediaType: "image/png" });
  assert.deepEqual(decideArtifactPreview({ requested: false, mediaType: "image/png", sizeBytes: 10 }), { inline: false, reason: "not-requested" });
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "text/html", sizeBytes: 10 }), { inline: false, reason: "media-type" });
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "image/svg+xml", sizeBytes: 10 }), { inline: false, reason: "media-type" });
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "text/plain", sizeBytes: INLINE_PREVIEW_MAX_BYTES + 1 }), { inline: false, reason: "too-large" });
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "text/plain", sizeBytes: -1 }), { inline: false, reason: "too-large" });
  assert.deepEqual(decideArtifactPreview({ requested: true, mediaType: "TEXT/CSV; charset=utf-8", sizeBytes: 10 }), { inline: true, mediaType: "text/csv" });
});
