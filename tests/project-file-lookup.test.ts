// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, so
// a URL assigned below the imports is not necessarily the one the routes use. A
// per-process temp file also removes the residue that used to break this suite:
// `before()` deleted a repo-relative `prisma/project-file-lookup.db`, which the
// previous run's engine could still hold, so the delete silently failed and the
// second run collided on the fixed `u-filewin` primary key.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { isDegLikeName, isIntermediateTableName, fileMentions } from "../src/lib/uploads/file-identity.ts";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";

const UID = "u-filewin";
const DEG_JOB = "job_526d6fb53629";
const CRISPR_JOB = "job_crisprnote01";
const VOLCANO_JOB = "job_volcanonote1";
const FILLER = 600;

before(async () => {
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

describe("file identity", () => {
  it("treats DEG-like names as tables and analysis_steps as intermediate", () => {
    assert.equal(isDegLikeName("results/deg.tsv"), true);
    assert.equal(isDegLikeName("results/de_results.tsv"), true);
    assert.equal(isDegLikeName("results/volcano_data.csv"), true);
    assert.equal(isDegLikeName("diffexp.tsv"), true);
    assert.equal(isDegLikeName("results/analysis_steps.tsv"), false);
    assert.equal(isDegLikeName("results/normalized_counts.tsv"), false);
    assert.equal(isIntermediateTableName("results/analysis_steps.tsv"), true);
    const mentions = fileMentions("请用 job_526d6fb53629 的 deg.tsv 画火山图");
    assert.deepEqual(mentions.jobIds, ["job_526d6fb53629"]);
    assert.deepEqual(mentions.paths, ["deg.tsv"]);
  });
});

describe("old DEG table stays visible in a large project", () => {
  it("lists, searches, auto-binds, and re-picks the oldest DEG among 600 newer rows", async () => {
    const prisma = new PrismaClient();
    await prisma.user.create({
      data: {
        id: UID,
        nickname: UID,
        orgName: "x",
        phone: "13900004111",
        wallet: { create: { availableFen: 20000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: UID, name: "busy" } });
    const other = await prisma.project.create({ data: { userId: UID, name: "other" } });

    const deg = await prisma.projectFile.create({
      data: {
        id: "pf_deg",
        projectId: project.id,
        kind: "output",
        name: "results/deg.tsv",
        relPath: `${UID}/${project.id}/${DEG_JOB}/out/results/deg.tsv`,
        size: 48n,
        createdAt: new Date("2020-01-01T00:00:00Z"),
      },
    });
    const foreign = await prisma.projectFile.create({
      data: {
        id: "pf_foreign_deg",
        projectId: other.id,
        kind: "output",
        name: "results/deg.tsv",
        relPath: `${UID}/${other.id}/job_foreign999/out/results/deg.tsv`,
        size: 48n,
        createdAt: new Date("2026-10-02T00:00:00Z"),
      },
    });
    const normalized = await prisma.projectFile.create({
      data: {
        id: "pf_norm",
        projectId: project.id,
        kind: "output",
        name: "results/normalized_counts.tsv",
        relPath: `${UID}/${project.id}/job_normtable01/out/results/normalized_counts.tsv`,
        size: 32n,
        createdAt: new Date("2026-08-01T00:00:00Z"),
      },
    });
    await prisma.projectFile.create({
      data: {
        id: "pf_note_crispr",
        projectId: project.id,
        kind: "output",
        name: "results/demo-note.txt",
        relPath: `${UID}/${project.id}/${CRISPR_JOB}/out/results/demo-note.txt`,
        size: 16n,
        createdAt: new Date("2026-09-01T00:00:00Z"),
      },
    });
    await prisma.projectFile.create({
      data: {
        id: "pf_note_volcano",
        projectId: project.id,
        kind: "output",
        name: "results/demo-note.txt",
        relPath: `${UID}/${project.id}/${VOLCANO_JOB}/out/results/demo-note.txt`,
        size: 16n,
        createdAt: new Date("2026-09-02T00:00:00Z"),
      },
    });

    const filler: {
      id: string;
      projectId: string;
      kind: string;
      name: string;
      relPath: string;
      size: bigint;
      createdAt: Date;
    }[] = [];
    for (let i = 0; i < FILLER; i++) {
      const job = `job_fill${String(i).padStart(4, "0")}`;
      filler.push({
        id: `pf_fill_${i}`,
        projectId: project.id,
        kind: "output",
        name: "results/analysis_steps.tsv",
        relPath: `${UID}/${project.id}/${job}/out/results/analysis_steps.tsv`,
        size: 24n,
        createdAt: new Date(Date.UTC(2024, 0, 1) + i * 60_000),
      });
    }
    for (let i = 0; i < filler.length; i += 100) {
      await prisma.projectFile.createMany({ data: filler.slice(i, i + 100) });
    }
    const total = await prisma.projectFile.count({ where: { projectId: project.id } });
    assert.ok(total > 600, `expected >600 file rows, got ${total}`);
    assert.equal(total, FILLER + 4);

    const { runDataTool } = await import("../src/lib/agent/data-tools");
    const listed = await runDataTool("list_uploaded_files", "{}", { projectId: project.id });
    assert.match(listed, new RegExp(`项目共 ${total} 个文件`));
    assert.match(listed, /results\/deg\.tsv/);
    assert.match(listed, new RegExp(DEG_JOB));
    assert.match(listed, new RegExp(CRISPR_JOB));
    assert.match(listed, new RegExp(VOLCANO_JOB));
    assert.ok((listed.match(/demo-note\.txt/g) || []).length >= 2);

    const byName = await runDataTool("list_uploaded_files", JSON.stringify({ query: "deg.tsv" }), {
      projectId: project.id,
    });
    assert.match(byName, /results\/deg\.tsv/);
    assert.match(byName, new RegExp(DEG_JOB));
    assert.doesNotMatch(byName, /job_foreign999/);

    const byJob = await runDataTool("list_uploaded_files", JSON.stringify({ query: DEG_JOB }), {
      projectId: project.id,
    });
    assert.match(byJob, /results\/deg\.tsv/);
    assert.doesNotMatch(byJob, /demo-note\.txt/);

    const notes = await runDataTool("list_uploaded_files", JSON.stringify({ query: "demo-note.txt" }), {
      projectId: project.id,
    });
    assert.match(notes, new RegExp(CRISPR_JOB));
    assert.match(notes, new RegExp(VOLCANO_JOB));
    const volcanoOnly = await runDataTool("list_uploaded_files", JSON.stringify({ query: VOLCANO_JOB }), {
      projectId: project.id,
    });
    assert.match(volcanoOnly, /demo-note\.txt/);
    assert.match(volcanoOnly, new RegExp(VOLCANO_JOB));
    assert.doesNotMatch(volcanoOnly, new RegExp(CRISPR_JOB));

    // The run spec resolver owns the binding now: a plan row used to be the
    // place inputs lived, so `resolvePlanSpec` is the surface under test.
    const { resolvePlanSpec } = await import("../src/lib/hpc/jobs");
    const plan = await resolvePlanSpec({
      userId: UID,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const bound = plan.params as { inputFileIds?: string[] };
    assert.deepEqual(bound.inputFileIds, [deg.id]);
    assert.equal(bound.inputFileIds?.includes(foreign.id), false);
    assert.equal(bound.inputFileIds?.includes(normalized.id), false);

    // An explicit pick wins over the auto-bind and still cannot reach into
    // another project's files.
    const explicit = await resolvePlanSpec({
      userId: UID,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      params: { inputFileIds: [normalized.id] },
    });
    assert.deepEqual((explicit.params as { inputFileIds?: string[] }).inputFileIds, [normalized.id]);

    const foreignAttempt = await resolvePlanSpec({
      userId: UID,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      params: { inputFileIds: [foreign.id] },
    });
    assert.equal(
      (foreignAttempt.params as { inputFileIds?: string[] }).inputFileIds?.includes(foreign.id) ?? false,
      false,
      "a file from another project is never bound",
    );

    // The picker list behind the old plan card: intermediate tables stay out.
    const { selectAutoBoundFiles } = await import("../src/lib/uploads/project-files");
    const bindable = await selectAutoBoundFiles({ projectId: project.id, pipelineId: "plot-agent-v1" });
    assert.ok(bindable.some((file) => file.id === deg.id));
    assert.equal(
      bindable.some((file) => file.name.includes("analysis_steps")),
      false,
    );

    await prisma.projectFile.create({
      data: {
        id: "pf_de_results",
        projectId: project.id,
        kind: "output",
        name: "results/de_results.tsv",
        relPath: `${UID}/${project.id}/job_newdeg00001/out/results/de_results.tsv`,
        size: 40n,
        createdAt: new Date("2026-10-01T00:00:00Z"),
      },
    });
    const newestDeg = await resolvePlanSpec({
      userId: UID,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const newestBound = newestDeg.params as { inputFileIds?: string[] };
    assert.deepEqual(newestBound.inputFileIds, ["pf_de_results"]);

    const named = await resolvePlanSpec({
      userId: UID,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      message: "请用 job_526d6fb53629 的 deg.tsv 画火山图",
    });
    const namedBound = named.params as { inputFileIds?: string[] };
    assert.deepEqual(namedBound.inputFileIds, [deg.id]);

    await prisma.$disconnect();
  });
});
