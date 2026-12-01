import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import type { PrismaClient } from "@prisma/client";

const tmpBase = process.env.BIOMNI_TEST_TMP || (existsSync("E:/tmp") ? "E:/tmp" : tmpdir());
const testRoot = mkdtempSync(join(tmpBase, "bioagent-wave3e-"));
const dbFile = join(testRoot, "wave3e.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const blobDir = join(testRoot, "blobs");
const artifactDir = join(testRoot, "artifacts");
const knowHowDir = join(testRoot, "know-how");
const accountStateDir = join(testRoot, "account-state");

mkdirSync(blobDir, { recursive: true });
mkdirSync(artifactDir, { recursive: true });
mkdirSync(knowHowDir, { recursive: true });
mkdirSync(accountStateDir, { recursive: true });

process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_BLOB_ROOT = blobDir;
process.env.BIOMNI_ARTIFACT_ROOT = artifactDir;
process.env.BIOMNI_KNOWHOW_STORE_DIR = knowHowDir;
process.env.BIOMNI_STATE_DIR = accountStateDir;

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-w3e-owner-${suffix}`;
const COLLEAGUE = `u-w3e-colleague-${suffix}`;
const OUTSIDER = `u-w3e-outsider-${suffix}`;
const SOLO = `u-w3e-solo-${suffix}`;
const ORG_A = `org-w3e-a-${suffix}`;
const ORG_B = `org-w3e-b-${suffix}`;
const PROJECT = `p-w3e-${suffix}`;
const SESSION = `s-w3e-${suffix}`;

let prisma: PrismaClient;
let SESSION_COOKIE: string;
let createUserSession: typeof import("../../src/lib/auth").createUserSession;

let ownerToken = "";
let colleagueToken = "";
let outsiderToken = "";
let soloToken = "";

type RouteModule = Record<string, ((...args: any[]) => Promise<Response>) | unknown>;

const NEW_ROUTE_SPECS = [
  // Agent (13)
  { path: "src/app/api/agent/[id]/background-processes/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/[id]/background-processes/[processId]/logs/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/[id]/detached-runs/cancel/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/[id]/send_to_background/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/[id]/start-now/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/[id]/machines/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/[id]/machine-packages/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/[id]/members/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/[id]/review/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/[id]/share/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/[id]/share/invites/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/agent/files/recent/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/agent/files/uploads/search/route.ts", kind: "unauthorized" as const, writeMethod: null },
  // Files (8)
  { path: "src/app/api/files/[id]/download/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/files/[id]/rename/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/files/folders/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/files/folders/download/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/files/folders/rename/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/files/project-uploads/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/files/results/[id]/download/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/files/results/[id]/preview/route.ts", kind: "unauthorized" as const, writeMethod: null },
  // Know-how (4)
  { path: "src/app/api/know-how/skills/[id]/files/rename/route.ts", kind: "unauthorized" as const, writeMethod: "POST" as const },
  { path: "src/app/api/know-how/skills/[id]/share-org/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/know-how/skills/[id]/share-org-users/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/know-how/skills/[id]/share-org-users/[userId]/route.ts", kind: "write_only" as const, writeMethod: "DELETE" as const },
  // Users (6)
  { path: "src/app/api/users/me/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/users/me/preferences/route.ts", kind: "write_only" as const, writeMethod: "PATCH" as const },
  { path: "src/app/api/users/me/default-org/route.ts", kind: "write_only" as const, writeMethod: "POST" as const },
  { path: "src/app/api/users/me/external-api-keys/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/users/invitations/route.ts", kind: "unauthorized" as const, writeMethod: null },
  { path: "src/app/api/users/organizations/[organizationId]/users/route.ts", kind: "unauthorized" as const, writeMethod: null },
] as const;

function makeReq(url: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers = new Headers();
  if (opts.token) {
    headers.set("cookie", `${SESSION_COOKIE}=${opts.token}`);
    headers.set("authorization", `Bearer ${opts.token}`);
  }
  headers.set("origin", "http://localhost");
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(opts.body);
  }
  return new Request(`http://localhost${url}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
}

function ctxOf<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();

  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"],
    { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" },
  );
  const sqliteDb = new DatabaseSync(dbFile);
  sqliteDb.exec(readFileSync(resolve("prisma/sql/20261201_agent_session_state_create.sql"), "utf8"));
  sqliteDb.exec(readFileSync(resolve("prisma/sql/20261022_organization_audit.sql"), "utf8"));
  sqliteDb.close();

  prisma = (await import("../../src/lib/db")).prisma;
  ({ createUserSession, SESSION_COOKIE } = await import("../../src/lib/auth"));

  await prisma.user.createMany({
    data: [
      { id: OWNER, nickname: "Owner Bio", orgName: "Lab A", department: "Genomics", phone: "13900010001", email: "owner@example.test" },
      { id: COLLEAGUE, nickname: "Colleague Bio", orgName: "Lab A", department: "Proteomics", phone: "13900010002", email: "colleague@example.test" },
      { id: OUTSIDER, nickname: "Outsider Bio", orgName: "Lab B", department: "Chem", phone: "13900010003", email: "outsider@example.test" },
      { id: SOLO, nickname: "Solo Bio", orgName: "Personal", department: "", phone: "13900010004", email: "solo@example.test" },
    ],
  });

  await prisma.organization.createMany({
    data: [
      { id: ORG_A, name: "Org A", slug: `org-a-${suffix}`, ownerUserId: OWNER, type: "team", status: "active" },
      { id: ORG_B, name: "Org B", slug: `org-b-${suffix}`, ownerUserId: OUTSIDER, type: "team", status: "active" },
    ],
  });

  await prisma.organizationMember.createMany({
    data: [
      { organizationId: ORG_A, userId: OWNER, role: "owner", status: "active" },
      { organizationId: ORG_A, userId: COLLEAGUE, role: "member", status: "active" },
      { organizationId: ORG_B, userId: OUTSIDER, role: "owner", status: "active" },
    ],
  });

  await prisma.organizationInvitation.create({
    data: {
      organizationId: ORG_B,
      inviteePhone: "13900010001",
      role: "member",
      status: "pending",
      tokenHash: createHash("sha256").update(`inv-${suffix}`).digest("hex"),
      invitedByUserId: OUTSIDER,
      expiresAt: new Date(Date.now() + 86400_000),
    },
  });

  await prisma.project.create({
    data: { id: PROJECT, userId: OWNER, name: "Wave 3E Project" },
  });

  await prisma.conversation.create({
    data: { id: SESSION, userId: OWNER, projectId: PROJECT, title: "Wave 3E Session" },
  });

  ownerToken = await createUserSession(OWNER);
  colleagueToken = await createUserSession(COLLEAGUE);
  outsiderToken = await createUserSession(OUTSIDER);
  soloToken = await createUserSession(SOLO);
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  const { blobPath } = await import("../../src/lib/files");
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      rmSync(blobPath([OWNER]), { recursive: true, force: true });
      rmSync(testRoot, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
});

describe("Wave 3E route presence, HTTP methods, auth, and brand hygiene", () => {
  it("all 31 route files exist and contain zero retired brand strings", () => {
    assert.equal(NEW_ROUTE_SPECS.length, 31);
    for (const spec of NEW_ROUTE_SPECS) {
      const fullPath = resolve(spec.path);
      assert.equal(existsSync(fullPath), true, `Missing route file: ${spec.path}`);
      const content = readFileSync(fullPath, "utf8");
      assert.equal(/BioGenius|zhisheng-yun-suan/i.test(content), false, `Retired brand string found in ${spec.path}`);
    }
  });

  it("enforces 401 unauth on unauthorized routes and no GET export (405) + 401 unauth on write_only routes", async () => {
    for (const spec of NEW_ROUTE_SPECS) {
      const mod = (await import(`../../${spec.path}`)) as RouteModule;
      const dummyCtx = ctxOf({
        id: SESSION,
        processId: "proc-1",
        userId: COLLEAGUE,
        organizationId: ORG_A,
      });

      if (spec.kind === "write_only") {
        assert.equal(
          mod.GET,
          undefined,
          `write_only route must NOT export GET (Next returns 405): ${spec.path}`,
        );
        const handler = mod[spec.writeMethod!] as (req: Request, ctx: unknown) => Promise<Response>;
        assert.equal(typeof handler, "function", `${spec.path} missing ${spec.writeMethod}`);
        const res = await handler(makeReq("/api/test", { method: spec.writeMethod!, body: {} }), dummyCtx);
        assert.equal(res.status, 401, `${spec.path} ${spec.writeMethod} unauth must return 401, got ${res.status}`);
      } else {
        const getHandler = mod.GET as (req: Request, ctx: unknown) => Promise<Response>;
        assert.equal(typeof getHandler, "function", `${spec.path} missing GET`);
        const res = await getHandler(makeReq("/api/test", { method: "GET" }), dummyCtx);
        assert.equal(res.status, 401, `${spec.path} GET unauth must return 401, got ${res.status}`);
      }
    }
  });
});

describe("Wave 3E /api/agent/* handlers", () => {
  it("background-processes, logs, send_to_background, start-now, and detached-runs/cancel enforce ownership and real DB state", async () => {
    const runId = `run-w3e-${suffix}`;
    const subId = `sub-w3e-${suffix}`;
    const jobId = `job-w3e-${suffix}`;

    await prisma.job.create({
      data: {
        id: jobId,
        userId: OWNER,
        projectId: PROJECT,
        pipelineId: "rnaseq",
        status: "queued",
        cpus: 2,
        memMb: 4096,
        timeSec: 600,
        logTail: "line1\nline2\nline3",
      },
    });
    await prisma.agentRun.create({
      data: {
        id: runId,
        userId: OWNER,
        projectId: PROJECT,
        conversationId: SESSION,
        status: "queued",
        engineVersion: "v1",
        idempotencyKey: `idem-${suffix}`,
        inputHash: "abc123",
        billingJobId: jobId,
      },
    });
    await prisma.agentRunEvent.create({
      data: {
        runId,
        seq: 1,
        type: "step_started",
        payloadJson: JSON.stringify({ step: "qc" }),
      },
    });
    await prisma.subagentTask.create({
      data: {
        id: subId,
        userId: OWNER,
        parentRunId: runId,
        conversationId: SESSION,
        name: "qc-subagent",
        prompt: "run qc",
        status: "running",
        resultText: "sub-log-a\nsub-log-b",
      },
    });

    const bgMod = await import("../../src/app/api/agent/[id]/background-processes/route");
    const logsMod = await import("../../src/app/api/agent/[id]/background-processes/[processId]/logs/route");
    const sendBgMod = await import("../../src/app/api/agent/[id]/send_to_background/route");
    const startNowMod = await import("../../src/app/api/agent/[id]/start-now/route");
    const cancelMod = await import("../../src/app/api/agent/[id]/detached-runs/cancel/route");

    // Cross-tenant outsider -> 404
    const outsiderBg = await bgMod.GET(makeReq(`/api/agent/${SESSION}/background-processes`, { token: outsiderToken }), ctxOf({ id: SESSION }));
    assert.equal(outsiderBg.status, 404);

    // Owner sends to background
    const sendBgRes = await sendBgMod.POST(
      makeReq(`/api/agent/${SESSION}/send_to_background`, { method: "POST", token: ownerToken, body: { run_id: runId } }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(sendBgRes.status, 200);
    const sendBgJson = await sendBgRes.json();
    assert.equal(sendBgJson.background, true);
    assert.equal(sendBgJson.run_id, runId);

    // Owner lists background processes
    const bgRes = await bgMod.GET(makeReq(`/api/agent/${SESSION}/background-processes`, { token: ownerToken }), ctxOf({ id: SESSION }));
    assert.equal(bgRes.status, 200);
    const bgJson = await bgRes.json();
    assert.equal(bgJson.background, true);
    assert.equal(bgJson.active_count, 3);
    assert.ok(bgJson.processes.some((p: { id: string; kind: string }) => p.id === runId && p.kind === "agent_run"));
    assert.ok(bgJson.processes.some((p: { id: string; kind: string }) => p.id === jobId && p.kind === "job"));
    assert.ok(bgJson.processes.some((p: { id: string; kind: string }) => p.id === subId && p.kind === "subagent"));

    // Owner reads logs for run, job, and subagent
    const runLogRes = await logsMod.GET(
      makeReq(`/api/agent/${SESSION}/background-processes/${runId}/logs?tail=10`, { token: ownerToken }),
      ctxOf({ id: SESSION, processId: runId }),
    );
    assert.equal(runLogRes.status, 200);
    const runLogJson = await runLogRes.json();
    assert.match(runLogJson.log, /step_started/);

    const jobLogRes = await logsMod.GET(
      makeReq(`/api/agent/${SESSION}/background-processes/${jobId}/logs?tail=2`, { token: ownerToken }),
      ctxOf({ id: SESSION, processId: jobId }),
    );
    assert.equal(jobLogRes.status, 200);
    const jobLogJson = await jobLogRes.json();
    assert.equal(jobLogJson.log, "line2\nline3");

    // Start-now prioritizes queued run & job
    const startRes = await startNowMod.POST(
      makeReq(`/api/agent/${SESSION}/start-now`, { method: "POST", token: ownerToken, body: {} }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(startRes.status, 202);
    const startJson = await startRes.json();
    assert.deepEqual(startJson.queued_run_ids, [runId]);
    assert.deepEqual(startJson.prioritized_job_ids, [jobId]);

    // Cancel detached runs (force cancels queued run + subagent)
    const cancelRes = await cancelMod.POST(
      makeReq(`/api/agent/${SESSION}/detached-runs/cancel`, { method: "POST", token: ownerToken, body: { force: true } }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(cancelRes.status, 202);
    const cancelJson = await cancelRes.json();
    assert.deepEqual(cancelJson.forced, [runId]);
    assert.equal(cancelJson.cancelled_subagents, 1);

    // Start-now fails closed (409) when no queued runs/jobs remain
    await prisma.job.update({ where: { id: jobId }, data: { status: "completed" } });
    const startEmpty = await startNowMod.POST(
      makeReq(`/api/agent/${SESSION}/start-now`, { method: "POST", token: ownerToken, body: {} }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(startEmpty.status, 409);
  });

  it("machines, machine-packages, members, review, share, and share/invites enforce tenant isolation", async () => {
    const machinesMod = await import("../../src/app/api/agent/[id]/machines/route");
    const pkgsMod = await import("../../src/app/api/agent/[id]/machine-packages/route");
    const membersMod = await import("../../src/app/api/agent/[id]/members/route");
    const reviewMod = await import("../../src/app/api/agent/[id]/review/route");
    const shareMod = await import("../../src/app/api/agent/[id]/share/route");
    const invitesMod = await import("../../src/app/api/agent/[id]/share/invites/route");

    const mRes = await machinesMod.GET(makeReq(`/api/agent/${SESSION}/machines`, { token: ownerToken }), ctxOf({ id: SESSION }));
    assert.equal(mRes.status, 200);
    const mJson = await mRes.json();
    assert.equal(mJson.session_id, SESSION);
    assert.equal(typeof mJson.quota.max_machines, "number");
    assert.ok(Array.isArray(mJson.machines));

    const pkgRes = await pkgsMod.GET(
      makeReq(`/api/agent/${SESSION}/machine-packages?q=foldseek`, { token: ownerToken }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(pkgRes.status, 200);
    const pkgJson = await pkgRes.json();
    assert.ok(pkgJson.packages.some((p: { id: string }) => p.id === "foldseek"));

    // Share invite: colleague in same org allowed, outsider in Org B rejected
    const badInvite = await invitesMod.POST(
      makeReq(`/api/agent/${SESSION}/share/invites`, { method: "POST", token: ownerToken, body: { user_ids: [OUTSIDER] } }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(badInvite.status, 400);

    const okInvite = await invitesMod.POST(
      makeReq(`/api/agent/${SESSION}/share/invites`, { method: "POST", token: ownerToken, body: { user_ids: [COLLEAGUE] } }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(okInvite.status, 201);
    const okInviteJson = await okInvite.json();
    assert.deepEqual(okInviteJson.link.invitedUserIds, [COLLEAGUE]);

    // Members sees the invited colleague
    const memRes = await membersMod.GET(makeReq(`/api/agent/${SESSION}/members`, { token: ownerToken }), ctxOf({ id: SESSION }));
    assert.equal(memRes.status, 200);
    const memJson = await memRes.json();
    assert.deepEqual(memJson.invited_user_ids, [COLLEAGUE]);

    // Remove invite, then revoke share
    const rmInvite = await invitesMod.DELETE(
      makeReq(`/api/agent/${SESSION}/share/invites?userId=${COLLEAGUE}`, { method: "DELETE", token: ownerToken }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(rmInvite.status, 200);
    const rmJson = await rmInvite.json();
    assert.deepEqual(rmJson.link.invitedUserIds, []);

    const delShare = await shareMod.DELETE(
      makeReq(`/api/agent/${SESSION}/share`, { method: "DELETE", token: ownerToken }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(delShare.status, 200);
    const delShareJson = await delShare.json();
    assert.equal(delShareJson.revoked, true);

    // Review on outsider session -> 404; on empty owned session -> non-200 honest refusal
    const revOutsider = await reviewMod.POST(
      makeReq(`/api/agent/${SESSION}/review`, { method: "POST", token: outsiderToken, body: {} }),
      ctxOf({ id: SESSION }),
    );
    assert.equal(revOutsider.status, 404);
    const revEmpty = await reviewMod.POST(
      makeReq(`/api/agent/${SESSION}/review`, { method: "POST", token: ownerToken, body: {} }),
      ctxOf({ id: SESSION }),
    );
    assert.ok(revEmpty.status >= 400 && revEmpty.status < 600);
  });
});

describe("Wave 3E /api/files/* and /api/agent/files/* handlers", () => {
  it("download, rename, folders, project-uploads, recent, search, and result download/preview work with tenant isolation", async () => {
    const { writeBlob } = await import("../../src/lib/files");
    const { stageRunArtifact } = await import("../../src/lib/agent/runtime/artifact-storage");
    const fileId = `f-w3e-${suffix}`;
    const relPath = `${OWNER}/${PROJECT}/in/counts.tsv`;
    await writeBlob([OWNER, PROJECT, "in", "counts.tsv"], "gene\tcount\nTP53\t42\n");

    await prisma.projectFile.create({
      data: {
        id: fileId,
        projectId: PROJECT,
        kind: "counts",
        name: "counts.tsv",
        relPath,
        mime: "text/tab-separated-values",
        size: BigInt(19),
        uploadMethod: "direct",
        byteFidelity: "exact",
      },
    });

    const dlMod = await import("../../src/app/api/files/[id]/download/route");
    const renameMod = await import("../../src/app/api/files/[id]/rename/route");
    const foldersMod = await import("../../src/app/api/files/folders/route");
    const folderDlMod = await import("../../src/app/api/files/folders/download/route");
    const folderRenameMod = await import("../../src/app/api/files/folders/rename/route");
    const uploadsMod = await import("../../src/app/api/files/project-uploads/route");
    const recentMod = await import("../../src/app/api/agent/files/recent/route");
    const searchMod = await import("../../src/app/api/agent/files/uploads/search/route");

    // Download owned file
    const dlRes = await dlMod.GET(makeReq(`/api/files/${fileId}/download`, { token: ownerToken }), ctxOf({ id: fileId }));
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), "gene\tcount\nTP53\t42\n");

    // Cross-tenant download denied (404)
    const dlOutsider = await dlMod.GET(makeReq(`/api/files/${fileId}/download`, { token: outsiderToken }), ctxOf({ id: fileId }));
    assert.equal(dlOutsider.status, 404);

    // Recent & uploads/search & project-uploads see the file for owner, not outsider
    const recentRes = await recentMod.GET(makeReq("/api/agent/files/recent", { token: ownerToken }));
    assert.equal(recentRes.status, 200);
    const recentJson = await recentRes.json();
    assert.ok(recentJson.files.some((f: { file_id: string }) => f.file_id === fileId));

    const searchRes = await searchMod.GET(makeReq("/api/agent/files/uploads/search?q=counts", { token: ownerToken }));
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.ok(searchJson.results.some((r: { fileId: string }) => r.fileId === fileId));

    const upRes = await uploadsMod.GET(
      makeReq(`/api/files/project-uploads?project_id=${PROJECT}`, { token: ownerToken }),
    );
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.ok(upJson.files.some((f: { file_id: string }) => f.file_id === fileId));

    const upOutsider = await uploadsMod.GET(
      makeReq(`/api/files/project-uploads?project_id=${PROJECT}`, { token: outsiderToken }),
    );
    assert.equal(upOutsider.status, 404);

    // Rename file via POST /api/files/[id]/rename
    const renRes = await renameMod.POST(
      makeReq(`/api/files/${fileId}/rename`, { method: "POST", token: ownerToken, body: { new_name: "renamed-counts.tsv" } }),
      ctxOf({ id: fileId }),
    );
    assert.equal(renRes.status, 200);
    const renJson = await renRes.json();
    assert.equal(renJson.file.name, "renamed-counts.tsv");

    // Folder download (ZIP of `in` folder)
    const zipRes = await folderDlMod.GET(
      makeReq(`/api/files/folders/download?project_id=${PROJECT}&path=in`, { token: ownerToken }),
    );
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get("content-type"), "application/zip");

    // Create folder via POST /api/files/folders & rename via POST /api/files/folders/rename
    const mkFolder = await foldersMod.POST(
      makeReq("/api/files/folders", { method: "POST", token: ownerToken, body: { projectId: PROJECT, name: "RawReads" } }),
    );
    assert.equal(mkFolder.status, 201);
    const mkJson = await mkFolder.json();
    const relFolderPath = String(mkJson.file.relPath).split("/").slice(2).join("/");

    const renFolder = await folderRenameMod.POST(
      makeReq("/api/files/folders/rename", {
        method: "POST",
        token: ownerToken,
        body: { projectId: PROJECT, path: relFolderPath, new_name: "CleanReads" },
      }),
    );
    assert.equal(renFolder.status, 200);

    // Result preview & download
    const resRunId = `run-art-${suffix}`;
    const artId = `art-w3e-${suffix}`;
    const artBytes = Buffer.from("molecule-result-data", "utf8");
    const staged = await stageRunArtifact({
      runId: resRunId,
      ownerUserId: OWNER,
      projectId: PROJECT,
      name: "structure.pdb",
      mediaType: "chemical/x-pdb",
      bytes: artBytes,
      origin: { kind: "worker", runId: resRunId },
    });

    await prisma.agentRun.create({
      data: {
        id: resRunId,
        userId: OWNER,
        projectId: PROJECT,
        conversationId: SESSION,
        status: "completed",
        engineVersion: "v1",
        idempotencyKey: `idem-art-${suffix}`,
        inputHash: "hash-art",
      },
    });
    await prisma.agentArtifact.create({
      data: {
        id: artId,
        runId: resRunId,
        ownerUserId: OWNER,
        projectId: PROJECT,
        name: staged.name,
        uri: staged.uri,
        mediaType: staged.mediaType,
        sizeBytes: BigInt(staged.sizeBytes),
        sha256: staged.sha256,
      },
    });

    const resPrevMod = await import("../../src/app/api/files/results/[id]/preview/route");
    const resDlMod = await import("../../src/app/api/files/results/[id]/download/route");

    const prevRes = await resPrevMod.GET(makeReq(`/api/files/results/${artId}/preview`, { token: ownerToken }), ctxOf({ id: artId }));
    assert.equal(prevRes.status, 200);
    const prevJson = await prevRes.json();
    assert.equal(prevJson.result_id, artId);
    assert.equal(prevJson.format, "pdb");
    assert.match(prevJson.download_url, /\/api\/files\/results\/.*\/download/);

    const artDlRes = await resDlMod.GET(makeReq(`/api/files/results/${artId}/download`, { token: ownerToken }), ctxOf({ id: artId }));
    assert.equal(artDlRes.status, 200);
    assert.equal(await artDlRes.text(), "molecule-result-data");

    const artDlOutsider = await resDlMod.GET(makeReq(`/api/files/results/${artId}/download`, { token: outsiderToken }), ctxOf({ id: artId }));
    assert.equal(artDlOutsider.status, 404);
  });
});

describe("Wave 3E /api/know-how/skills/[id]/* handlers", () => {
  it("supports file rename, share-org, and share-org-users with strict owner and org checks", async () => {
    const { saveSkill } = await import("../../src/lib/skills/know-how-store");
    const skillId = `skill-w3e-${suffix}`;
    saveSkill({
      id: skillId,
      entrypoint: "scripts/main.py",
      status: "private",
      owner: OWNER,
      org_visibility: "private",
      files: {
        "SKILL.md": { chars: 12, text: "# Test Skill" },
        "scripts/main.py": { chars: 13, text: "print('main')" },
      },
      _meta: { skill: skillId, bytes: 25, files: 2, skipped: [] },
    });

    const renameMod = await import("../../src/app/api/know-how/skills/[id]/files/rename/route");
    const shareOrgMod = await import("../../src/app/api/know-how/skills/[id]/share-org/route");
    const shareUsersMod = await import("../../src/app/api/know-how/skills/[id]/share-org-users/route");
    const shareUserMod = await import("../../src/app/api/know-how/skills/[id]/share-org-users/[userId]/route");

    // Non-owner rename -> 403
    const outsiderRename = await renameMod.POST(
      makeReq(`/api/know-how/skills/${skillId}/files/rename`, {
        method: "POST",
        token: outsiderToken,
        body: { from: "scripts/main.py", to: "scripts/run.py" },
      }),
      ctxOf({ id: skillId }),
    );
    assert.equal(outsiderRename.status, 403);

    // Owner renames entrypoint file -> entrypoint updates automatically
    const okRename = await renameMod.POST(
      makeReq(`/api/know-how/skills/${skillId}/files/rename`, {
        method: "POST",
        token: ownerToken,
        body: { from: "scripts/main.py", to: "scripts/run.py" },
      }),
      ctxOf({ id: skillId }),
    );
    assert.equal(okRename.status, 200);
    const okRenameJson = await okRename.json();
    assert.equal(okRenameJson.entrypoint, "scripts/run.py");

    // Share with org
    const shareOrgRes = await shareOrgMod.POST(
      makeReq(`/api/know-how/skills/${skillId}/share-org`, {
        method: "POST",
        token: ownerToken,
        body: { organization_id: ORG_A },
      }),
      ctxOf({ id: skillId }),
    );
    assert.equal(shareOrgRes.status, 200);
    assert.equal((await shareOrgRes.json()).org_visibility, "org");

    // Share with cross-org outsider -> 403
    const badShareUser = await shareUsersMod.POST(
      makeReq(`/api/know-how/skills/${skillId}/share-org-users`, {
        method: "POST",
        token: ownerToken,
        body: { user_ids: [OUTSIDER] },
      }),
      ctxOf({ id: skillId }),
    );
    assert.equal(badShareUser.status, 403);

    // Share with same-org colleague -> 200, then PATCH role -> 200, then DELETE -> 200
    const okShareUser = await shareUsersMod.POST(
      makeReq(`/api/know-how/skills/${skillId}/share-org-users`, {
        method: "POST",
        token: ownerToken,
        body: { user_ids: [COLLEAGUE], role: "viewer" },
      }),
      ctxOf({ id: skillId }),
    );
    assert.equal(okShareUser.status, 200);
    assert.equal((await okShareUser.json()).shared_users[0].user_id, COLLEAGUE);

    const patchUser = await shareUserMod.PATCH(
      makeReq(`/api/know-how/skills/${skillId}/share-org-users/${COLLEAGUE}`, {
        method: "PATCH",
        token: ownerToken,
        body: { role: "editor" },
      }),
      ctxOf({ id: skillId, userId: COLLEAGUE }),
    );
    assert.equal(patchUser.status, 200);
    assert.equal((await patchUser.json()).shared_users[0].role, "editor");

    const delUser = await shareUserMod.DELETE(
      makeReq(`/api/know-how/skills/${skillId}/share-org-users/${COLLEAGUE}`, {
        method: "DELETE",
        token: ownerToken,
      }),
      ctxOf({ id: skillId, userId: COLLEAGUE }),
    );
    assert.equal(delUser.status, 200);
    assert.equal((await delUser.json()).removed, true);

    // Unshare org
    const unshareOrg = await shareOrgMod.DELETE(
      makeReq(`/api/know-how/skills/${skillId}/share-org`, { method: "DELETE", token: ownerToken }),
      ctxOf({ id: skillId }),
    );
    assert.equal(unshareOrg.status, 200);
    assert.equal((await unshareOrg.json()).org_visibility, "private");
  });
});

describe("Wave 3E /api/users/* handlers", () => {
  it("supports me, preferences, default-org, external-api-keys, invitations, and org users", async () => {
    const meMod = await import("../../src/app/api/users/me/route");
    const prefsMod = await import("../../src/app/api/users/me/preferences/route");
    const defaultOrgMod = await import("../../src/app/api/users/me/default-org/route");
    const apiKeysMod = await import("../../src/app/api/users/me/external-api-keys/route");
    const invMod = await import("../../src/app/api/users/invitations/route");
    const orgUsersMod = await import("../../src/app/api/users/organizations/[organizationId]/users/route");

    // GET & PATCH /api/users/me
    const meGet = await meMod.GET(makeReq("/api/users/me", { token: ownerToken }));
    assert.equal(meGet.status, 200);
    const meJson = await meGet.json();
    assert.equal(meJson.id, OWNER);
    assert.equal("passwordHash" in meJson.user, false);
    assert.equal(meJson.organizations.length, 1);

    const mePatch = await meMod.PATCH(
      makeReq("/api/users/me", { method: "PATCH", token: ownerToken, body: { first_name: "Alice", job_title: "PI" } }),
    );
    assert.equal(mePatch.status, 200);
    assert.equal((await mePatch.json()).profile.firstName, "Alice");

    // PATCH /api/users/me/preferences
    const prefRes = await prefsMod.PATCH(
      makeReq("/api/users/me/preferences", {
        method: "PATCH",
        token: ownerToken,
        body: { code_lang: "python", improve_experience: false, swarm_mode_tried: true, notifications_enabled: true },
      }),
    );
    assert.equal(prefRes.status, 200);
    const prefJson = await prefRes.json();
    assert.equal(prefJson.codeLang, "python");
    assert.equal(prefJson.improveExperience, false);
    assert.equal(prefJson.swarm_mode_tried, true);

    // POST /api/users/me/default-org
    const badOrg = await defaultOrgMod.POST(
      makeReq("/api/users/me/default-org", { method: "POST", token: soloToken, body: { organization_id: ORG_A } }),
    );
    assert.equal(badOrg.status, 403);

    const okOrg = await defaultOrgMod.POST(
      makeReq("/api/users/me/default-org", { method: "POST", token: ownerToken, body: { organization_id: ORG_A } }),
    );
    assert.equal(okOrg.status, 200);
    assert.equal((await okOrg.json()).default_org_id, ORG_A);

    // GET/POST/DELETE /api/users/me/external-api-keys
    const keyCreate = await apiKeysMod.POST(
      makeReq("/api/users/me/external-api-keys", { method: "POST", token: ownerToken, body: { name: "CI Runner" } }),
    );
    assert.equal(keyCreate.status, 201);
    const keyCreateJson = await keyCreate.json();
    assert.ok(typeof keyCreateJson.plaintext === "string" && keyCreateJson.plaintext.length > 10);
    const keyId = keyCreateJson.key.id;

    const keyList = await apiKeysMod.GET(makeReq("/api/users/me/external-api-keys", { token: ownerToken }));
    assert.equal(keyList.status, 200);
    const keyListJson = await keyList.json();
    assert.ok(keyListJson.keys.some((k: { id: string; plaintext?: unknown }) => k.id === keyId && k.plaintext === undefined));

    const keyDel = await apiKeysMod.DELETE(
      makeReq(`/api/users/me/external-api-keys?id=${keyId}`, { method: "DELETE", token: ownerToken }),
    );
    assert.equal(keyDel.status, 200);
    assert.equal((await keyDel.json()).revoked, true);

    // GET /api/users/invitations
    const invRes = await invMod.GET(makeReq("/api/users/invitations", { token: ownerToken }));
    assert.equal(invRes.status, 200);
    const invJson = await invRes.json();
    assert.equal(invJson.invitations.length, 1);
    assert.equal(invJson.invitations[0].organization_id, ORG_B);

    // GET /api/users/organizations/[organizationId]/users
    const orgUsersOwner = await orgUsersMod.GET(
      makeReq(`/api/users/organizations/${ORG_A}/users`, { token: ownerToken }),
      ctxOf({ organizationId: ORG_A }),
    );
    assert.equal(orgUsersOwner.status, 200);
    const orgUsersJson = await orgUsersOwner.json();
    assert.equal(orgUsersJson.total, 2);
    assert.equal(orgUsersJson.users.length, 2);
    assert.ok(orgUsersJson.users.some((u: { user_id: string }) => u.user_id === COLLEAGUE));

    // Non-admin member & outsider denied (403)
    const orgUsersMember = await orgUsersMod.GET(
      makeReq(`/api/users/organizations/${ORG_A}/users`, { token: colleagueToken }),
      ctxOf({ organizationId: ORG_A }),
    );
    assert.equal(orgUsersMember.status, 403);

    const orgUsersOutsider = await orgUsersMod.GET(
      makeReq(`/api/users/organizations/${ORG_A}/users`, { token: outsiderToken }),
      ctxOf({ organizationId: ORG_A }),
    );
    assert.equal(orgUsersOutsider.status, 403);
  });
});
