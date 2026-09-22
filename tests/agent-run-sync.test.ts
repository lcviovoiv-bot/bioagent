import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { mkdir, mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { attachPlanRun, createDraftPlan } from "../src/lib/hpc/jobs";
import { parseRun } from "../src/lib/agent/plan-steps";
import {
  artifactsFromWorkDir,
  loadPlanRun,
  syncRunAfterCheck,
  syncRunAfterExecute,
  syncRunFailed,
} from "../src/lib/agent/run-sync";
import { evaluateCriterion } from "../src/lib/agent/orchestrator";

const dbUrl = "file:./agent-run-sync.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  await rm("prisma/agent-run-sync.db", { force: true }).catch(() => undefined);
  await rm("prisma/agent-run-sync.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await rm("prisma/agent-run-sync.db", { force: true }).catch(() => undefined);
});

let tag = 0;
async function seedPlan(labels: string[]) {
  tag += 1;
  const uid = `u-run-sync-${tag}`;
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "run-sync",
      orgName: "x",
      phone: `1390001${String(tag).padStart(4, "0")}`,
      wallet: { create: { availableFen: 50000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  const plan = await createDraftPlan({ userId: uid, projectId: project.id, pipelineId: "plot-agent-v1" });
  await attachPlanRun(plan.id, labels);
  return { prisma, plan };
}

/** A throwaway job output tree. */
async function makeWorkDir(files: Record<string, string>): Promise<string> {
  const base = await mkdtemp(join(tmpdir(), "zs-run-sync-"));
  const out = join(base, "out");
  await mkdir(join(out, "results"), { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    await writeFile(join(out, name), body, "utf8");
  }
  return base;
}

describe("run-sync / artifactsFromWorkDir", () => {
  it("measures a table and leaves a binary unmeasured but sized", async () => {
    const dir = await makeWorkDir({ "deg.tsv": "gene\tlog2FC\tpadj\nA\t1.2\t0.01\nB\t-0.4\t0.9\n" });
    await writeFile(join(dir, "out", "volcano.svg"), "<svg/>", "utf8");

    const arts = await artifactsFromWorkDir(dir);
    const table = arts.find((a) => a.name === "deg.tsv")!;
    const fig = arts.find((a) => a.name === "volcano.svg")!;

    assert.equal(table.rows, 2, "header excluded");
    assert.deepEqual(table.columns, ["gene", "log2FC", "padj"]);
    assert.equal(table.cols, 3);

    // A figure has no row count — it must not be mistaken for an empty table.
    assert.equal(fig.rows, undefined);
    assert.ok((fig.bytes ?? 0) > 0);
  });

  it("returns empty for a missing or empty work dir", async () => {
    assert.deepEqual(await artifactsFromWorkDir(""), []);
    assert.deepEqual(await artifactsFromWorkDir(join(tmpdir(), "definitely-not-here-zs")), []);
  });

  it("does not call a figure-only step empty (the bytes rule)", async () => {
    const arts = await artifactsFromWorkDir(
      await makeWorkDir({ "figure.svg": "<svg></svg>" }),
    );
    assert.equal(evaluateCriterion("non_empty", arts).ok, true);
  });
});

describe("run-sync / the run is driven by execution", () => {
  it("moves intake → execute → check once a step's criteria hold", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验"]);
    const dir = await makeWorkDir({ "counts.tsv": "gene\tc1\tc2\nA\t1\t2\nB\t3\t4\n" });

    const before = await loadPlanRun(plan.id);
    assert.equal(before?.phase, "intake", "run starts in intake");

    const after1 = await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: dir });
    assert.equal(after1?.phase, "check", "criteria held, so it goes to check");
    assert.equal(after1?.attempts[0].attempts, 1);
    assert.ok((after1?.attempts[0].artifacts.length ?? 0) > 0, "artifacts were recorded");

    // And it is persisted, not just returned.
    assert.equal((await loadPlanRun(plan.id))?.phase, "check");
    await prisma.$disconnect();
  });

  it("diverts to debug when the step produced nothing", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验"]);
    const dir = await makeWorkDir({});

    const s = await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: dir });
    assert.equal(s?.phase, "debug");
    assert.match(s?.history.at(-1)?.reason ?? "", /non_empty/);
    await prisma.$disconnect();
  });

  it("completes a single-step run when check passes", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验"]);
    const dir = await makeWorkDir({ "counts.tsv": "gene\tc1\tc2\nA\t1\t2\n" });

    await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: dir });
    const done = await syncRunAfterCheck({ planId: plan.id, step: 1, passed: true });

    assert.equal(done?.phase, "done");
    assert.equal((await loadPlanRun(plan.id))?.phase, "done");
    await prisma.$disconnect();
  });

  it("advances to the next step and finishes a two-step run", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验", "绘图"]);

    const step1 = await makeWorkDir({ "counts.tsv": "gene\tc1\tc2\nA\t1\t2\n" });
    await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: step1 });
    const next = await syncRunAfterCheck({ planId: plan.id, step: 1, passed: true });
    assert.equal(next?.phase, "execute", "gate moved to the next step");
    assert.equal(next?.cursor, 1);

    // Step 2 only needs an artifact to exist — a figure counts.
    const step2 = await makeWorkDir({ "volcano.svg": "<svg></svg>" });
    await syncRunAfterExecute({ planId: plan.id, step: 2, workDir: step2 });
    const done = await syncRunAfterCheck({ planId: plan.id, step: 2, passed: true });

    assert.equal(done?.phase, "done");
    assert.equal(done?.attempts.every((a) => a.status === "done"), true);
    await prisma.$disconnect();
  });

  it("refuses to advance when the external check passes but the criteria do not", async () => {
    const { prisma, plan } = await seedPlan(["差异分析（DESeq2）"]);
    // No padj column — the step's contract demands one.
    const dir = await makeWorkDir({ "deg.tsv": "gene\tlog2FC\nA\t1.2\n" });

    await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: dir });
    const blocked = await syncRunAfterCheck({ planId: plan.id, step: 1, passed: true });

    assert.notEqual(blocked?.phase, "done", "an unverified step must not complete");
    assert.notEqual(blocked?.phase, "execute");
    assert.ok(blocked?.attempts[0].lastError, "the reason is recorded");
    await prisma.$disconnect();
  });

  it("ends the run on an external failure, keeping the reason", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验"]);
    const s = await syncRunFailed({ planId: plan.id, step: 1, error: "execute failed" });

    assert.equal(s?.phase, "failed");
    assert.equal(s?.attempts[0].status, "failed");
    assert.equal(s?.attempts[0].lastError, "execute failed");
    assert.match(s?.history.at(-1)?.reason ?? "", /execute failed/);
    assert.equal((await loadPlanRun(plan.id))?.phase, "failed");
    await prisma.$disconnect();
  });
});

describe("run-sync / safety", () => {
  it("is a no-op for a plan with no run attached", async () => {
    const prisma = new PrismaClient();
    const uid = "u-run-sync-norun";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "n",
        orgName: "x",
        phone: "13900020001",
        wallet: { create: { availableFen: 1000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    // Drafted without attachPlanRun — the pre-existing situation.
    const plan = await createDraftPlan({ userId: uid, projectId: project.id, pipelineId: "plot-agent-v1" });

    assert.equal(await loadPlanRun(plan.id), null);
    assert.equal(await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: "" }), null);
    assert.equal(await syncRunAfterCheck({ planId: plan.id, step: 1, passed: true }), null);
    assert.equal(await syncRunFailed({ planId: plan.id, step: 1, error: "x" }), null);
    await prisma.$disconnect();
  });

  it("never resurrects a finished run", async () => {
    const { prisma, plan } = await seedPlan(["上传与数据校验"]);
    await syncRunFailed({ planId: plan.id, step: 1, error: "boom" });

    const again = await syncRunFailed({ planId: plan.id, step: 1, error: "boom again" });
    assert.equal(again?.phase, "failed");
    const afterExecute = await syncRunAfterExecute({ planId: plan.id, step: 1, workDir: "" });
    assert.equal(afterExecute?.phase, "failed");
    await prisma.$disconnect();
  });
});
