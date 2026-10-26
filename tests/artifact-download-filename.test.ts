import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "artifact-download-filename-"));
const dbFile = join(root, "test.db");
const overrides = {
  DATABASE_URL: `file:${dbFile.replaceAll("\\", "/")}`,
  BIOGENIUS_ARTIFACT_ROOT: join(root, "artifacts"),
  BIOGENIUS_CONTROL_PROXY: "0",
  SESSION_SECRET: "artifact-download-filename-test-secret",
};
const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
Object.assign(process.env, overrides);
let prisma: typeof import("../src/lib/db").prisma;
let GET: typeof import("../src/app/api/agent-runs/[id]/artifacts/[artifactId]/route").GET;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
let cookie: string;
let runId: string;
let projectId: string;
const ownerId = "artifact-download-filename-owner";
const bytes = Buffer.from("verified artifact bytes\n");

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
  await prisma.user.create({ data: { id: ownerId, nickname: "test", orgName: "test", phone: "13900000124" } });
  const project = await prisma.project.create({ data: { userId: ownerId, name: "test" } });
  projectId = project.id;
  const run = await prisma.agentRun.create({ data: {
    userId: ownerId, projectId, status: "completed", engineVersion: "v1",
    idempotencyKey: "artifact-download-filename", inputHash: "a".repeat(64),
  } });
  runId = run.id;
  cookie = `${SESSION_COOKIE}=${encodeURIComponent(await createUserSession(ownerId))}`;
});

after(async () => {
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function artifact(name: string) {
  const staged = await stageRunArtifact({
    runId, ownerUserId: ownerId, projectId, name: "staging-name.txt", mediaType: "text/plain", bytes,
    origin: { kind: "worker", runId },
  });
  return prisma.agentArtifact.create({ data: {
    runId, ownerUserId: ownerId, projectId, name, uri: staged.uri,
    mediaType: staged.mediaType, sizeBytes: BigInt(bytes.length), sha256: staged.sha256,
  } });
}

async function download(artifactId: string) {
  const response = await GET(new Request("http://localhost/artifact", { headers: { cookie } }), {
    params: Promise.resolve({ id: runId, artifactId }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.equal(response.headers.get("content-length"), String(bytes.length));
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const header = response.headers.get("content-disposition")!;
  assert.match(header, /^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''/);
  return header;
}

function decodedFilename(header: string) {
  return decodeURIComponent(header.split("filename*=UTF-8''")[1]);
}

test("download truncates at a Unicode code point boundary and returns verified bytes", async () => {
  const row = await artifact(`${"a".repeat(179)}🧬.txt`);
  const header = await download(row.id);
  assert.equal(decodedFilename(header), `${"a".repeat(179)}🧬`);
  assert.equal(Array.from(decodedFilename(header)).length, 180);
});

test("download preserves ordinary Unicode and encodes RFC 5987 punctuation", async () => {
  const row = await artifact("测序🧬!()'*结果.txt");
  const header = await download(row.id);
  assert.equal(decodedFilename(header), row.name);
  assert.match(header, /%21%28%29%27%2A/);
});

test("download neutralizes header injection and path characters", async () => {
  const row = await artifact('report\r\nX-Injected: yes/\\"\u0000\u007f.txt. ');
  const header = await download(row.id);
  assert.equal(decodedFilename(header), "report__X-Injected: yes_____.txt");
  assert.ok(!/[\r\n\u0000\u007f]/.test(header));
});

test("download replaces original lone surrogates before header encoding", async (t) => {
  const row = await artifact("legacy-name.txt");
  // Prisma's UTF-8 boundary cannot represent malformed UTF-16 metadata; inject
  // only that legacy metadata value while retaining real auth and verified bytes.
  const original = prisma.agentArtifact.findFirst;
  prisma.agentArtifact.findFirst = (async () => ({ ...row, name: "legacy-\uD800-\uDC00.txt" })) as typeof original;
  t.after(() => { prisma.agentArtifact.findFirst = original; });
  const header = await download(row.id);
  assert.equal(decodedFilename(header), "legacy-\uFFFD-\uFFFD.txt");
});
