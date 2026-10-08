import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { InputBindingError, MissingInputError } from "../src/lib/hpc/limits";

const dbUrl = "file:./plan-input-binding.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOGENIUS_AGENT_PIPELINES = "";
process.env.BIOGENIUS_HPC_DEFAULT_QUEUE = "";

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/plan-input-binding.db", { force: true }).catch(() => undefined);
  await rm("prisma/plan-input-binding.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/plan-input-binding.db").catch(() => undefined);
});

async function seed(uid: string, phone: string) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  const other = await prisma.project.create({ data: { userId: uid, name: "other" } });
  return { prisma, project, other };
}

async function putFile(
  prisma: PrismaClient,
  input: { projectId: string; name: string; kind: string; relPath: string; body: string; createdAt?: Date },
) {
  const buf = Buffer.from(input.body);
  await mkdir(join(process.cwd(), "blobs", input.relPath, ".."), { recursive: true });
  await writeFile(join(process.cwd(), "blobs", input.relPath), buf);
  return prisma.projectFile.create({
    data: {
      projectId: input.projectId,
      kind: input.kind,
      name: input.name,
      relPath: input.relPath,
      size: BigInt(buf.length),
      sha256: createHash("sha256").update(buf).digest("hex"),
      createdAt: input.createdAt,
    },
  });
}

describe("plan input bindings", () => {
  it("keeps output file ids across re-index, and re-resolves a churned id by relPath", async () => {
    const { indexJobOutputs, createDraftPlan, confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { healAnalysisPlan } = await import("../src/lib/plan/input-binding");
    const { jobWorkDir } = await import("../src/lib/files");
    const uid = "u-reindex";
    const { prisma, project } = await seed(uid, "13900003001");
    const jobId = "job_reindex";
    const outDir = join(jobWorkDir(uid, project.id, jobId), "out");
    await mkdir(outDir, { recursive: true });
    const body = "gene\tlog2FoldChange\tpadj\nTp53\t1.2\t0.01\n";
    await writeFile(join(outDir, "deg.tsv"), body);

    await indexJobOutputs(uid, project.id, jobId);
    const first = await prisma.projectFile.findFirstOrThrow({
      where: { projectId: project.id, name: "deg.tsv" },
    });
    await indexJobOutputs(uid, project.id, jobId);
    const second = await prisma.projectFile.findFirstOrThrow({
      where: { projectId: project.id, name: "deg.tsv" },
    });
    assert.equal(second.id, first.id, "re-index must keep the ProjectFile id");
    assert.equal(await prisma.projectFile.count({ where: { projectId: project.id, relPath: first.relPath } }), 1);

    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      params: { inputFileIds: [first.id] },
    });
    const bound = JSON.parse(plan.paramsJson) as { inputFileIds: string[]; inputBindings: { relPath: string }[] };
    assert.deepEqual(bound.inputFileIds, [first.id]);
    assert.equal(bound.inputBindings[0]?.relPath, first.relPath);

    await indexJobOutputs(uid, project.id, jobId);
    const still = await prisma.projectFile.findFirstOrThrow({ where: { id: first.id } });
    assert.equal(still.relPath, first.relPath);

    // Legacy churn: the old indexer deleted the row and inserted a new id for the same path.
    await prisma.projectFile.delete({ where: { id: first.id } });
    const churned = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: first.kind,
        name: first.name,
        relPath: first.relPath,
        mime: first.mime,
        size: first.size,
        sha256: first.sha256,
      },
    });
    assert.notEqual(churned.id, first.id);

    const healed = await healAnalysisPlan(plan);
    assert.equal(healed.rebound, 1);
    assert.ok(healed.notice.includes("重新绑定"));
    const healedParams = JSON.parse(healed.plan.paramsJson) as { inputFileIds: string[] };
    assert.deepEqual(healedParams.inputFileIds, [churned.id]);

    const again = await healAnalysisPlan(healed.plan);
    assert.equal(again.changed, false);

    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: false });
    const staged = await readFile(join(jobWorkDir(uid, project.id, job.id), "in", "table.tsv"), "utf8");
    assert.equal(staged, body);
    await prisma.$disconnect();
  });

  it("auto-binds at most one plot table, never a file from another project", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const { stageFileName } = await import("../src/lib/files");
    const uid = "u-collide";
    const { prisma, project, other } = await seed(uid, "13900003002");
    const foreign = await putFile(prisma, {
      projectId: other.id,
      name: "deg.tsv",
      kind: "table",
      relPath: `${uid}/other/deg.tsv`,
      body: "gene\tlog2FoldChange\tpadj\nForeign\t9\t0.1\n",
      createdAt: new Date("2026-09-29T00:00:30Z"),
    });
    await putFile(prisma, {
      projectId: project.id,
      name: "airway_metadata.csv",
      kind: "metadata",
      relPath: `${uid}/p/airway_metadata.csv`,
      body: "sample\tgroup\nA\tctrl\n",
      createdAt: new Date("2026-09-29T00:00:01Z"),
    });
    await putFile(prisma, {
      projectId: project.id,
      name: "airway_rawcounts.csv",
      kind: "counts",
      relPath: `${uid}/p/airway_rawcounts.csv`,
      body: "gene\tA\nTp53\t10\n",
      createdAt: new Date("2026-09-29T00:00:20Z"),
    });
    await putFile(prisma, {
      projectId: project.id,
      name: "deg.tsv",
      kind: "output",
      relPath: `${uid}/p/deg.tsv`,
      body: "gene\tlog2FoldChange\tpadj\nTp53\t1.2\t0.01\n",
      createdAt: new Date("2026-09-29T00:00:02Z"),
    });

    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const params = JSON.parse(plan.paramsJson) as { inputFileIds?: string[] };
    const ids = params.inputFileIds || [];
    assert.equal(ids.includes(foreign.id), false);
    const bound = await prisma.projectFile.findMany({ where: { id: { in: ids } } });
    assert.ok(bound.every((file) => file.projectId === project.id));
    const tables = bound.filter((file) => stageFileName(file.kind, file.name, "plot-agent-v1") === "table.tsv");
    assert.equal(tables.length, 1);
    assert.equal(tables[0]?.name, "deg.tsv");

    // An already-saved plan that bound both tables (the production shape) confirms
    // on the DEG table instead of dying with "selected inputs collide at table.tsv".
    const raw = await prisma.projectFile.findFirstOrThrow({ where: { projectId: project.id, name: "airway_rawcounts.csv" } });
    const deg = await prisma.projectFile.findFirstOrThrow({ where: { projectId: project.id, name: "deg.tsv" } });
    const meta = await prisma.projectFile.findFirstOrThrow({ where: { projectId: project.id, name: "airway_metadata.csv" } });
    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: {
        paramsJson: JSON.stringify({
          inputFileIds: [meta.id, raw.id, deg.id, "file_deleted_16s_before_plan"],
          selectedRouteId: "plot-agent-v1",
          selectedRouteSource: "catalog",
        }),
      },
    });
    const { confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { jobWorkDir } = await import("../src/lib/files");
    const job = await confirmAndSubmit(plan.id, uid);
    const staged = await readFile(join(jobWorkDir(uid, project.id, job.id), "in", "table.tsv"), "utf8");
    assert.match(staged, /log2FoldChange/);
    assert.doesNotMatch(staged, /Foreign/);
    const saved = JSON.parse((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).paramsJson) as {
      inputFileIds?: string[];
    };
    assert.equal(saved.inputFileIds?.includes("file_deleted_16s_before_plan"), false);
    assert.equal(saved.inputFileIds?.includes(raw.id), false);
    assert.equal(saved.inputFileIds?.includes(deg.id), true);
    await prisma.$disconnect();
  });

  it("uses built-in demo DEG data when demo is selected, even with stale and cross-project ids", async () => {
    const { confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { jobWorkDir } = await import("../src/lib/files");
    const uid = "u-demo-stale";
    const { prisma, project, other } = await seed(uid, "13900003003");
    const foreign = await putFile(prisma, {
      projectId: other.id,
      name: "deg.tsv",
      kind: "table",
      relPath: `${uid}/foreign-demo/deg.tsv`,
      body: "gene\tlog2FoldChange\tpadj\nForeign\t9\t0.1\n",
    });
    const plan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        status: "draft",
        paramsJson: JSON.stringify({
          inputFileIds: [foreign.id, "file_gone"],
          selectedRouteId: "plot-agent-v1",
          selectedRouteSource: "catalog",
        }),
        cpus: 1,
        memMb: 2048,
        timeSec: 120,
        sampleCount: 1,
        estimateFen: 57,
      },
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    const staged = await readFile(join(jobWorkDir(uid, project.id, job.id), "in", "table.tsv"), "utf8");
    const demo = await readFile(join(process.cwd(), "data/demo/deg.tsv"), "utf8");
    assert.equal(staged, demo);
    assert.doesNotMatch(staged, /Foreign/);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.ok(wallet.frozenFen > 0);
    await prisma.$disconnect();
  });

  it("clears a fully dead binding and tells the user how to continue without re-drafting", async () => {
    const { confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const uid = "u-dead";
    const { prisma, project } = await seed(uid, "13900003004");
    const plan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        status: "locked",
        paramsJson: JSON.stringify({
          inputFileIds: ["file_deleted"],
          planLocked: true,
          selectedRouteId: "plot-agent-v1",
          selectedRouteSource: "catalog",
        }),
        cpus: 1,
        memMb: 2048,
        timeSec: 120,
        sampleCount: 1,
        estimateFen: 57,
        workflowStage: "plan",
      },
    });
    await assert.rejects(
      () => confirmAndSubmit(plan.id, uid, { useDemoData: false }),
      (error: unknown) => {
        assert.ok(error instanceof InputBindingError);
        assert.match(error.message, /内置演示数据/);
        assert.match(error.message, /无需重新起草/);
        assert.equal(error.code, "stale_input_binding");
        return true;
      },
    );
    const fresh = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(fresh.status, "locked");
    const params = JSON.parse(fresh.paramsJson) as { inputFileIds?: string[] };
    assert.equal(params.inputFileIds, undefined);
    assert.equal(await prisma.job.count({ where: { userId: uid } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.frozenFen, 0);

    // The cleaned plan can then be approved on demo data without re-drafting.
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.ok(job.id);
    await prisma.$disconnect();
  });

  it("still refuses a plot plan that never had inputs when demo data is not selected", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-nodemo";
    const { prisma, project } = await seed(uid, "13900003005");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    await assert.rejects(() => confirmAndSubmit(plan.id, uid), (error: unknown) => error instanceof MissingInputError);
    await prisma.$disconnect();
  });

  it("repair script dry-run does not write, and apply is idempotent", async () => {
    const { repairStalePlanInputs } = await import("../src/lib/plan/input-binding");
    const uid = "u-repair";
    const { prisma, project } = await seed(uid, "13900003006");
    const deg = await putFile(prisma, {
      projectId: project.id,
      name: "deg.tsv",
      kind: "table",
      relPath: `${uid}/repair/deg.tsv`,
      body: "gene\tlog2FoldChange\tpadj\nTp53\t1\t0.01\n",
    });
    const counts = await putFile(prisma, {
      projectId: project.id,
      name: "airway_rawcounts.csv",
      kind: "counts",
      relPath: `${uid}/repair/airway_rawcounts.csv`,
      body: "gene\tA\nTp53\t3\n",
      createdAt: new Date("2026-09-29T00:00:20Z"),
    });
    const plan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        pipelineId: "plot-agent-v1",
        status: "locked",
        paramsJson: JSON.stringify({
          inputFileIds: [deg.id, counts.id, "missing-id"],
          selectedRouteId: "plot-agent-v1",
          selectedRouteSource: "catalog",
        }),
        cpus: 1,
        memMb: 512,
        timeSec: 60,
        sampleCount: 1,
        estimateFen: 10,
      },
    });
    const beforeJson = plan.paramsJson;
    const preview = await repairStalePlanInputs({ apply: false });
    const previewRow = preview.find((row) => row.id === plan.id);
    assert.equal(previewRow?.action, "update");
    assert.ok((previewRow?.dropped ?? 0) >= 1);
    assert.equal((previewRow?.collapsed ?? 0) >= 1, true);
    assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).paramsJson, beforeJson);

    const applied = await repairStalePlanInputs({ apply: true });
    const appliedRow = applied.find((row) => row.id === plan.id);
    assert.equal(appliedRow?.action, "update");
    const after = JSON.parse((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).paramsJson) as {
      inputFileIds: string[];
    };
    assert.deepEqual(after.inputFileIds, [deg.id]);

    const second = await repairStalePlanInputs({ apply: true });
    assert.equal(second.find((row) => row.id === plan.id)?.action, "unchanged");

    execSync("npx tsx scripts/repair-stale-plan-inputs.ts --dry-run", {
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: "pipe",
    });
    await prisma.$disconnect();
  });
});
