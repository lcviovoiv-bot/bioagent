import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

const dbDir = mkdtempSync(join(tmpdir(), "biomni-workbench-tasks-"));
const dbFile = join(dbDir, "workbench-tasks.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
// Drafting a run needs the funding-epoch fixture authority, exactly like the
// direct-submission suite: production still rejects a missing policy.
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
process.env.BIOMNI_CHAT_LLM = "0";
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;

const U = "u-tasks";
let session = "";

/** Call a Next route handler with session headers, as the browser would. */
function call(
  handler: (req: Request) => Promise<Response>,
  url: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return handler(
    new Request(url, {
      method: init.method || "GET",
      headers: { "Content-Type": "application/json", "x-user-id": U, "x-auth-token": session },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function chat(query: string, conversationId?: string) {
  const { POST } = await import("../src/app/api/chat/route");
  const res = await call(POST, "http://localhost/api/chat", { method: "POST", body: { query, conversationId } });
  return (await res.json()) as { conversationId: string };
}

/** The project has to hold a funding epoch before anything can be drafted. */
async function seedFundingEpoch(userId: string, projectId: string) {
  const scopeJson = JSON.stringify({ projectId, userId, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${userId}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  const prisma = new PrismaClient();
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
  await prisma.$disconnect();
}

async function tasks() {
  const { GET } = await import("../src/app/api/conversations/route");
  const res = await call(GET, "http://localhost/api/conversations");
  assert.equal(res.status, 200);
  return ((await res.json()) as { tasks: Record<string, string>[] }).tasks;
}

/** Authorizes only the synthetic epochs this fixture database creates. */
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  // Prisma cannot express the guarded funding/provenance tables' CHECK
  // constraints, so they come from the SQL the runtime re-reads at startup.
  const migrated = new DatabaseSync(dbFile);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n), 0, `refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    for (const file of ["20261102_a1_execution_grant.sql", "20261102_a1_closing_seal.sql", "20261102_runtime_billing_close_intent.sql", "20261102_runtime_execution_provenance.sql", "20261102_runtime_never_started_cancel.sql", "20261102_runtime_funding_origin.sql"]) {
      migrated.exec(readFileSync(resolve("prisma/sql", file), "utf8"));
    }
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));

  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: U,
      nickname: U,
      orgName: "x",
      phone: "13900000731",
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  session = await auth.createUserSession(U);
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await rm(dbDir, { recursive: true, force: true });
});

describe("workbench task list keeps finished analyses", () => {
  it("still lists the previous task after a new analysis is started", async () => {
    const first = await chat("帮我分析肺癌空间单细胞数据");
    assert.ok(first.conversationId);

    // The shell's 「新建分析」 drops the local thread id and posts without one —
    // exactly the path that used to strand the previous task.
    const second = await chat("做 bulk RNA-seq 差异表达分析");
    assert.notEqual(second.conversationId, first.conversationId);

    const list = await tasks();
    const ids = list.map((t) => t.conversationId);
    assert.ok(ids.includes(first.conversationId), "previous task must stay listed");
    assert.ok(ids.includes(second.conversationId), "current task must be listed");
  });

  it("labels a task with its first question even before any plan exists", async () => {
    const created = await chat("规划 ChIP-seq 分析流程");
    const list = await tasks();
    const row = list.find((t) => t.conversationId === created.conversationId);
    assert.ok(row);
    assert.match(row.title, /ChIP-seq/);
    assert.equal(row.status, "chat");
  });

  it("shows the newest run a thread drafted, with the run's own state", async () => {
    const created = await chat("用 bulk RNA-seq 流程做个草案");
    const prisma = new PrismaClient();
    const project = await prisma.project.findFirst({ where: { userId: U } });
    assert.ok(project);
    await prisma.$disconnect();
    await seedFundingEpoch(U, project.id);

    // The rail only needs a real run row to point at, so this uses the fixture
    // that seals without dispatching: there is no plan row, and a card's id is
    // its run. Dispatch itself is covered by the submission suites.
    const { createParkedRun : POST} = await import("./support/park-run");
    const res = await call(POST, "http://localhost/api/runs", {
      method: "POST",
      body: {
        pipelineId: "biomni-v1",
        conversationId: created.conversationId,
        cpus: 1,
        memMb: 1280,
        timeSec: 600,
        params: { execution: "a1", goal: "draft", inputFileIds: [] },
      },
    });
    assert.equal(res.status, 201, await res.clone().text());
    const run = ((await res.json()) as { run: { id: string; status: string } }).run;

    const list = await tasks();
    const row = list.find((t) => t.conversationId === created.conversationId);
    assert.ok(row);
    assert.equal(row.runId, run.id, "the rail points at the run, not a plan");
    assert.equal(row.status, run.status);
  });

  it("does not list a swarm member session as a task of its own", async () => {
    const root = await chat("按基因分组跑一轮 swarm");
    const prisma = new PrismaClient();
    const child = await prisma.conversation.create({
      data: {
        userId: U,
        title: "screen · COL1A1",
        // S2.1 makes a member a real session hung under the run's root session.
        parentSessionId: root.conversationId,
        rootSessionId: root.conversationId,
      },
    });
    await prisma.$disconnect();

    const list = await tasks();
    const ids = list.map((t) => t.conversationId);
    assert.ok(ids.includes(root.conversationId), "the thread that owns the tree stays listed");
    assert.equal(ids.includes(child.id), false, "a 60-member run must not push 60 rows into the rail");
  });
});
