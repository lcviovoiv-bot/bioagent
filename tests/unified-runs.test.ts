import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeRuns,
  normalizeAgentRunStatus,
  normalizeJobStatus,
  summarizeRuns,
  toUnifiedAgentRun,
  toUnifiedJob,
} from "@/lib/runs/unified";

const t = (iso: string) => new Date(iso);

const job = {
  id: "job-1",
  userId: "u1",
  projectId: "p1",
  planId: "plan-1",
  pipelineId: "bulk-rnaseq-v1",
  adapter: "tianhe-yh",
  status: "running",
  createdAt: t("2026-11-03T10:00:00Z"),
  updatedAt: t("2026-11-03T10:05:00Z"),
};

const agentRun = {
  id: "run-1",
  userId: "u1",
  projectId: "p1",
  planId: "plan-2",
  status: "waiting_for_approval",
  engineVersion: "a1-v2",
  billingJobId: "job-1",
  createdAt: t("2026-11-03T11:00:00Z"),
  updatedAt: t("2026-11-03T11:01:00Z"),
};

test("状态归一：已知状态映射，未知状态不冒充", () => {
  assert.equal(normalizeJobStatus("queued"), "queued");
  assert.equal(normalizeJobStatus("paused_forfeit"), "paused_forfeit");
  assert.equal(normalizeJobStatus("planning"), "planning");
  assert.equal(normalizeJobStatus("exploded"), "unknown");

  assert.equal(normalizeAgentRunStatus("waiting_for_approval"), "waiting_approval");
  assert.equal(normalizeAgentRunStatus("canceled"), "cancelled");
  assert.equal(normalizeAgentRunStatus("something-new"), "unknown");
});

test("Job 映射保留 pipeline/adapter，不带 engineVersion", () => {
  const unified = toUnifiedJob(job);
  assert.equal(unified.kind, "job");
  assert.equal(unified.pipelineId, "bulk-rnaseq-v1");
  assert.equal(unified.adapter, "tianhe-yh");
  assert.equal(unified.engineVersion, null);
  assert.equal(unified.billingJobId, null);
  assert.equal(unified.rawStatus, "running");
});

test("AgentRun 映射保留 engineVersion 与 billingJobId 关联", () => {
  const unified = toUnifiedAgentRun(agentRun);
  assert.equal(unified.kind, "agent-run");
  assert.equal(unified.engineVersion, "a1-v2");
  assert.equal(unified.billingJobId, "job-1");
  assert.equal(unified.pipelineId, null);
  assert.equal(unified.status, "waiting_approval");
});

test("mergeRuns 按创建时间倒序，id 作稳定次键", () => {
  const older = { ...job, id: "job-0", createdAt: t("2026-11-03T09:00:00Z") };
  const newer = { ...job, id: "job-2", createdAt: t("2026-11-03T12:00:00Z") };
  const merged = mergeRuns([older, job, newer], [agentRun]);
  assert.deepEqual(merged.map((r) => r.id), ["job-2", "run-1", "job-1", "job-0"]);
});

test("mergeRuns 同一时间戳按 id 排序且去重", () => {
  const a = { ...job, id: "job-b", createdAt: t("2026-11-03T09:00:00Z") };
  const b = { ...job, id: "job-a", createdAt: t("2026-11-03T09:00:00Z") };
  const merged = mergeRuns([a, b, a], []);
  assert.deepEqual(merged.map((r) => r.id), ["job-a", "job-b"]);
});

test("summarizeRuns 统计状态/类型并选出最老的活跃项", () => {
  const running = { ...job, id: "job-run", status: "running", createdAt: t("2026-11-03T08:00:00Z") };
  const queued = { ...job, id: "job-queued", status: "queued", createdAt: t("2026-11-03T09:30:00Z") };
  const done = { ...job, id: "job-done", status: "completed", createdAt: t("2026-11-03T07:00:00Z") };
  const failed = { ...agentRun, id: "run-failed", status: "failed", createdAt: t("2026-11-03T07:30:00Z") };

  const summary = summarizeRuns(mergeRuns([running, queued, done], [agentRun, failed]));
  assert.equal(summary.total, 5);
  assert.equal(summary.byStatus.running, 1);
  assert.equal(summary.byStatus.queued, 1);
  assert.equal(summary.byStatus.waiting_approval, 1);
  assert.equal(summary.byStatus.completed, 1);
  assert.equal(summary.byStatus.failed, 1);
  assert.equal(summary.byKind.job, 3);
  assert.equal(summary.byKind["agent-run"], 2);
  assert.equal(summary.oldestActive?.id, "job-run");
});

test("空输入返回空汇总", () => {
  const summary = summarizeRuns([]);
  assert.equal(summary.total, 0);
  assert.equal(summary.oldestActive, null);
  assert.equal(summary.byStatus.unknown, 0);
});
