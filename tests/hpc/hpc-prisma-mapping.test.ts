/**
 * The Prisma adapter's pure half: row ⇄ record mapping.
 *
 * No database is opened here (there is none in CI). What is covered is the part that
 * breaks silently in production: the manifest round-trip and the session id that
 * rides on `workflowStage`. A field dropped from the manifest does not throw — it
 * comes back as `null` on the next read, which is why every field is asserted.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  jobRowToRecord,
  jobStage,
  pipelineRowToRecord,
  pipelineStage,
  recordToJobCreate,
  recordToJobUpdate,
  recordToPipelineMeta,
  LOG_TAIL_LIMIT,
  sessionIdFromStage,
  type JobRowLike,
} from "../../src/lib/hpc/prisma-store";
import { jobRecord, pipelineRecord, pipelineTask } from "./helpers";

const LOG_TAIL = LOG_TAIL_LIMIT;

function row(overrides: Partial<JobRowLike> = {}): JobRowLike {
  return {
    id: "hpj_row",
    userId: "user_1",
    pipelineId: "boltz-2",
    adapter: "docker-gpu",
    status: "running",
    cpus: 1,
    memMb: 4096,
    timeSec: 600,
    logTail: "tail of the log",
    error: "",
    workflowStage: jobStage("sess_1"),
    workflowMetaJson: "{}",
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    startedAt: new Date("2026-12-01T00:01:00.000Z"),
    endedAt: null,
    ...overrides,
  };
}

describe("prisma mapping: session id on workflowStage", () => {
  it("round-trips a session id for both resource kinds", () => {
    assert.equal(jobStage("sess_1"), "hpc_job:sess_1");
    assert.equal(pipelineStage("sess_1"), "hpc_pipeline:sess_1");
    assert.equal(sessionIdFromStage(jobStage("sess_1")), "sess_1");
    assert.equal(sessionIdFromStage(pipelineStage("sess_1")), "sess_1");
  });

  it("does not claim a foreign stage", () => {
    assert.equal(sessionIdFromStage("claim:agent-1"), null);
    assert.equal(sessionIdFromStage(""), null);
    assert.equal(sessionIdFromStage(null), null);
  });
});

describe("prisma mapping: job record", () => {
  it("restores every field it wrote", () => {
    const record = jobRecord({
      id: "hpj_round",
      status: "running",
      adapter: "docker-gpu",
      externalId: "container-9",
      startedAt: "2026-12-01T00:01:00.000Z",
      cpus: 2,
      memMb: 8192,
      timeSec: 900,
      accelerator: "gpu",
      resultsPath: "/mnt/results/hpj_round/",
      results: ["/mnt/results/hpj_round/a.cif"],
      seedPrompt: "用 Boltz-2 预测",
      params: { recycling_steps: 3 },
      cancelRequestedAt: "2026-12-01T00:05:00.000Z",
    });
    const create = recordToJobCreate(record, "proj_1");
    const back = jobRowToRecord({
      ...row(),
      id: create.id,
      userId: create.userId,
      pipelineId: create.pipelineId,
      adapter: create.adapter,
      status: create.status,
      cpus: create.cpus,
      memMb: create.memMb,
      timeSec: create.timeSec,
      logTail: create.logTail,
      error: create.error,
      workflowStage: create.workflowStage,
      workflowMetaJson: create.workflowMetaJson,
      startedAt: create.startedAt,
      endedAt: create.endedAt,
    });

    assert.equal(back.id, record.id);
    assert.equal(back.sessionId, record.sessionId);
    assert.equal(back.userId, record.userId);
    assert.equal(back.toolId, "boltz-2");
    assert.equal(back.status, "running");
    assert.equal(back.externalId, "container-9");
    assert.equal(back.cpus, 2);
    assert.equal(back.memMb, 8192);
    assert.equal(back.timeSec, 900);
    assert.equal(back.accelerator, "gpu");
    assert.equal(back.resultsPath, "/mnt/results/hpj_round/");
    assert.deepEqual(back.results, ["/mnt/results/hpj_round/a.cif"]);
    assert.equal(back.seedPrompt, "用 Boltz-2 预测");
    assert.deepEqual(back.params, { recycling_steps: 3 });
    assert.equal(back.cancelRequestedAt, "2026-12-01T00:05:00.000Z");
    assert.equal(back.createdAt, "2026-12-01T00:00:00.000Z");
    assert.equal(back.startedAt, "2026-12-01T00:01:00.000Z");
    assert.equal(back.endedAt, null);
  });

  it("puts the tool id in `pipelineId` and never confuses it with an agent", () => {
    const create = recordToJobCreate(jobRecord({ toolId: "alphafold-v2" }), "proj_1");
    assert.equal(create.pipelineId, "alphafold-v2");
  });

  it("truncates the log tail instead of writing an unbounded blob", () => {
    const long = "x".repeat(LOG_TAIL + 5000);
    const create = recordToJobCreate(jobRecord({ logText: long }), "proj_1");
    assert.equal(create.logTail.length, LOG_TAIL);
    assert.equal(recordToJobUpdate(jobRecord({ logText: long })).logTail.length, LOG_TAIL);
  });

  it("survives a corrupt manifest by falling back to defaults", () => {
    const back = jobRowToRecord(row({ workflowMetaJson: "{not json" }));
    assert.equal(back.externalId, "");
    assert.equal(back.accelerator, "either");
    assert.deepEqual(back.results, []);
    assert.deepEqual(back.params, {});
    assert.equal(back.cancelRequestedAt, null);
  });
});

describe("prisma mapping: pipeline record", () => {
  it("round-trips tasks, dag, reports and the cancel timestamp", () => {
    const record = pipelineRecord({
      id: "hpl_round",
      status: "cancelled",
      externalId: "nf-42",
      workDir: "/mnt/project-files/hpc-pipelines/hpl_round",
      resultsPath: "/mnt/results/hpl_round/",
      dag: { nodes: [{ name: "STAR_ALIGN", label: "STAR" }], edges: [] },
      tasks: [pipelineTask({ id: "t1", outputs: ["/mnt/results/hpl_round/star/quant.sf"] })],
      reports: ["/mnt/results/hpl_round/multiqc/multiqc_report.html"],
      cancelRequestedAt: "2026-12-01T00:09:00.000Z",
    });

    const metaJson = recordToPipelineMeta(record);
    const back = pipelineRowToRecord({
      ...row({ id: "hpl_round", pipelineId: "rnaseq" }),
      workflowStage: pipelineStage("sess_1"),
      workflowMetaJson: metaJson,
      status: "cancelled",
      startedAt: null,
      endedAt: null,
    });

    assert.equal(back.id, "hpl_round");
    assert.equal(back.sessionId, "sess_1");
    assert.equal(back.name, "rnaseq", "pipeline 名来自 pipelineId 列");
    assert.equal(back.pipelineUrl, record.pipelineUrl);
    assert.equal(back.revision, record.revision);
    assert.equal(back.externalId, "nf-42");
    assert.equal(back.workDir, record.workDir);
    assert.equal(back.resultsPath, record.resultsPath);
    assert.deepEqual(back.dag, record.dag);
    assert.equal(back.tasks.length, 1);
    assert.equal(back.tasks[0].id, "t1");
    assert.deepEqual(back.tasks[0].outputs, ["/mnt/results/hpl_round/star/quant.sf"]);
    assert.deepEqual(back.reports, record.reports);
    assert.equal(back.cancelRequestedAt, "2026-12-01T00:09:00.000Z");
  });
});
