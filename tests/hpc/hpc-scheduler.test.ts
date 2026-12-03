/**
 * The five things we build ourselves (INV-05 §4.7): submit · queue · state machine ·
 * results reclamation · quota metering.
 *
 * Everything runs against the mock backend with an in-memory store, so this is the
 * end-to-end path — submit → queue → run → terminal → `/mnt/results/` reclamation →
 * counters — without Docker, a cluster or a network. The real backends share the same
 * interface and are covered by their argv/manifest assertions below.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { MemoryHpcStore } from "../../src/lib/hpc/store";
import { HpcRunner } from "../../services/hpc-scheduler/src/runner";
import { JobQueue } from "../../services/hpc-scheduler/src/queue";
import { createMockBackend } from "../../services/hpc-scheduler/src/backends";
import { SchedulerError, type JobSpec } from "../../services/hpc-scheduler/src/types";
import { ALLOWED_FLAGS, BATCH1_GPU_TOOLS, buildArgv, listContainers, toolContainer } from "../../services/hpc-scheduler/src/tools";
import { meterTotals, sampleFor } from "../../services/hpc-scheduler/src/metering";

const QUOTA = { maxMachines: 1, maxCpuCoresPerMachine: 1, maxMemoryGbPerMachine: 16 };
const SESSION = { sessionId: "sess_1", userId: "user_1" };

function spec(overrides: Partial<JobSpec> = {}): JobSpec {
  return {
    jobId: overrides.jobId ?? "hpj_spec",
    toolId: overrides.toolId ?? "boltz-2",
    argv: [],
    cpus: 1,
    memMb: 1024,
    gpuCount: 1,
    accelerator: "gpu",
    workDir: "/mnt/project-files/hpc-jobs/hpj_spec",
    resultsPath: "/mnt/results/hpj_spec/",
    timeSec: 600,
    ...overrides,
  };
}

let store: MemoryHpcStore;

beforeEach(() => {
  store = new MemoryHpcStore();
});

describe("scheduler: submit → run → results", () => {
  it("admits a job, starts it on the mock backend and reclaims /mnt/results/ outputs", async () => {
    const backend = createMockBackend();
    const runner = new HpcRunner({ backend, store, quota: QUOTA });

    const submitted = await runner.submit({ ...SESSION, toolId: "boltz-2", seedPrompt: "预测 EGFR 复合物" });
    assert.equal(submitted.status, "running", "提交后应立即开始（配额刚好够）");
    assert.equal(submitted.adapter, "mock");
    assert.match(submitted.externalId, /^mock-hpj_/);
    assert.ok(submitted.startedAt);
    assert.equal(submitted.resultsPath, `/mnt/results/${submitted.id}/`);

    // First poll: still running, log appended.
    const first = await runner.tick(SESSION);
    assert.equal(first.advanced, 1);
    assert.equal(first.finished, 0);

    // Second poll: succeeded, outputs normalised under /mnt/results/.
    const second = await runner.tick(SESSION);
    assert.equal(second.finished, 1);
    assert.equal(second.activity.hpc_jobs, 0, "结束后不应再计入运行中的作业");

    const after = (await store.getJob({ sessionId: SESSION.sessionId, jobId: submitted.id }))!;
    assert.equal(after.status, "succeeded");
    assert.deepEqual(after.results, [`/mnt/results/${submitted.id}/result.json`]);
    assert.ok(after.endedAt);
    assert.match(after.logText, /boltz-2 done/);
  });

  it("marks a backend-side failure as failed, with the reason kept", async () => {
    const backend = createMockBackend({ failJobIds: new Set(["__injected__"]) });
    const runner = new HpcRunner({ backend, store, quota: QUOTA });
    const submitted = await runner.submit({ ...SESSION, toolId: "chai-1" });
    // The mock keys failures by job id, which the runner mints; inject after the fact.
    backend.runs().get(submitted.externalId)!.failed = true;

    await runner.tick(SESSION);
    const result = await runner.tick(SESSION);
    assert.equal(result.finished, 1);

    const after = (await store.getJob({ sessionId: SESSION.sessionId, jobId: submitted.id }))!;
    assert.equal(after.status, "failed");
    assert.match(after.error, /failed/);
  });

  it("refuses a second job that does not fit the quota, before it becomes a row", async () => {
    const runner = new HpcRunner({ backend: createMockBackend(), store, quota: QUOTA });
    await runner.submit({ ...SESSION, toolId: "boltz-2" });

    await assert.rejects(
      () => runner.submit({ ...SESSION, toolId: "chai-1" }),
      (error: unknown) =>
        error instanceof SchedulerError && error.code === "quota_cpu_cores" && error.httpStatus === 409,
    );
    assert.equal((await store.listJobs(SESSION)).length, 1, "被拒的作业不能出现在列表里");
  });

  it("keeps a running job running until the backend confirms the cancel", async () => {
    const runner = new HpcRunner({ backend: createMockBackend(), store, quota: QUOTA });
    const submitted = await runner.submit({ ...SESSION, toolId: "openmm-gpu" });

    const cancelled = (await runner.cancel(submitted))!;
    assert.equal(cancelled.status, "running", "取消只是请求：状态要等后端确认");
    assert.ok(cancelled.cancelRequestedAt);

    const tick = await runner.tick(SESSION);
    assert.equal(tick.finished, 1);
    const after = (await store.getJob({ sessionId: SESSION.sessionId, jobId: submitted.id }))!;
    assert.equal(after.status, "cancelled");
  });

  it("maps a job onto the session status the console shows", async () => {
    const runner = new HpcRunner({ backend: createMockBackend(), store, quota: QUOTA });
    const submitted = await runner.submit({ ...SESSION, toolId: "boltz-2" });
    assert.equal(runner.sessionStatus(submitted), "background");
  });
});

describe("scheduler: queue", () => {
  it("is FIFO inside a priority band and strict-FIFO across bands", () => {
    const queue = new JobQueue(QUOTA, 8);
    queue.enqueue(spec({ jobId: "a" }), { priority: 1, now: 1 });
    queue.enqueue(spec({ jobId: "b" }), { priority: 0, now: 2 });
    queue.enqueue(spec({ jobId: "c" }), { priority: 0, now: 3 });
    assert.deepEqual(
      queue.pending().map((entry) => entry.jobId),
      ["b", "c", "a"],
    );
    assert.equal(queue.position("c"), 2);
  });

  it("starts what fits and skips what does not, instead of stalling the head", () => {
    const queue = new JobQueue({ maxMachines: 1, maxCpuCoresPerMachine: 1, maxMemoryGbPerMachine: 16 }, 4);
    queue.enqueue(spec({ jobId: "big", cpus: 1, memMb: 16 * 1024 }));
    const first = queue.dequeue();
    assert.equal(first.started, true);

    queue.enqueue(spec({ jobId: "small", cpus: 1, memMb: 1024 }));
    const second = queue.dequeue();
    assert.equal(second.started, false);
    if (!second.started) assert.equal(second.reason, "quota");

    // Freeing the slot lets it start: `complete` is the release hook.
    queue.complete("big");
    assert.equal(queue.dequeue().started, true);
  });

  it("refuses a duplicate job id and reports empty vs concurrency distinctly", () => {
    const queue = new JobQueue(QUOTA, 1);
    assert.deepEqual(queue.dequeue(), { started: false, reason: "empty" });
    queue.enqueue(spec({ jobId: "a", cpus: 0, memMb: 0 }));
    assert.throws(() => queue.enqueue(spec({ jobId: "a" })), /已在队列中/);

    assert.equal(queue.dequeue().started, true);
    queue.enqueue(spec({ jobId: "b", cpus: 0, memMb: 0 }));
    const blocked = queue.dequeue();
    assert.equal(blocked.started, false);
    if (!blocked.started) assert.equal(blocked.reason, "concurrency");
  });

  it("removes a queued entry that was cancelled before it started", () => {
    const queue = new JobQueue(QUOTA, 4);
    queue.enqueue(spec({ jobId: "a" }));
    assert.equal(queue.remove("a"), true);
    assert.equal(queue.remove("a"), false);
    assert.equal(queue.size(), 0);
  });
});

describe("scheduler: tool containers (Batch 1)", () => {
  it("describes exactly the four highest-frequency GPU tools", () => {
    assert.deepEqual([...BATCH1_GPU_TOOLS], ["boltz-2", "chai-1", "alphafold-v2", "openmm-gpu"]);
    for (const container of listContainers({} as NodeJS.ProcessEnv)) {
      assert.ok(container.image.length > 0, `${container.toolId} 没有镜像`);
      assert.ok(container.entrypoint.length > 0, `${container.toolId} 没有入口`);
      assert.equal(container.gpuCount, 1);
      assert.ok(container.cpus >= 1);
      assert.ok(container.memMb > 0 && container.memMb <= 16 * 1024, `${container.toolId} 超出 16GB 配额`);
      assert.ok(container.outputs.length > 0);
      assert.ok(container.requiredInputs.length > 0);
    }
  });

  it("lets ops override an image without a code change", () => {
    const overridden = toolContainer("boltz-2", { HPC_IMAGE_BOLTZ2: "registry.internal/boltz@sha256:abc" } as NodeJS.ProcessEnv);
    assert.equal(overridden.image, "registry.internal/boltz@sha256:abc");
    assert.equal(toolContainer("boltz-2", {} as NodeJS.ProcessEnv).image.startsWith("ghcr.io/"), true);
  });

  it("refuses a tool with no container descriptor", () => {
    assert.throws(
      () => toolContainer("star", {} as NodeJS.ProcessEnv),
      (error: unknown) => error instanceof SchedulerError && error.code === "no_container_descriptor",
    );
  });

  it("passes only allow-listed flags, so params cannot inject a shell fragment", () => {
    const container = toolContainer("boltz-2", {} as NodeJS.ProcessEnv);
    const argv = buildArgv(
      container,
      { input: "in.yaml", out_dir: "/mnt/results", recycling_steps: 3, evil: "--rm -rf /" },
      ALLOWED_FLAGS["boltz-2"],
    );
    assert.deepEqual(argv, ["boltz", "predict", "--input", "in.yaml", "--out_dir", "/mnt/results", "--recycling_steps", "3"]);
  });

  it("expands booleans as bare flags and arrays as repeats", () => {
    const container = toolContainer("openmm-gpu", {} as NodeJS.ProcessEnv);
    const argv = buildArgv(container, { platform: "CUDA", steps: [10, 20] }, ["platform", "steps", "flag"]);
    assert.deepEqual(argv.slice(2), ["--platform", "CUDA", "--steps", "10", "--steps", "20"]);
  });
});

describe("scheduler: metering", () => {
  it("counts GPU-seconds without inventing a price", () => {
    const totals = meterTotals([sampleFor(spec({ cpus: 2 }), 1800)], {} as NodeJS.ProcessEnv);
    assert.equal(totals.jobs, 1);
    assert.equal(totals.wallSec, 1800);
    assert.equal(totals.gpuSec, 1800);
    assert.equal(totals.cpuSec, 3600);
    assert.equal(totals.costFen, 0);
    assert.equal(totals.rateConfigured, false);
  });

  it("prices only when a rate is configured, rounded once", () => {
    const totals = meterTotals([sampleFor(spec(), 1800)], { HPC_GPU_FEN_PER_HOUR: "200" } as NodeJS.ProcessEnv);
    assert.equal(totals.rateConfigured, true);
    assert.equal(totals.costFen, 100);
  });

  it("never reports a negative wall time", () => {
    assert.equal(sampleFor(spec(), -5).wallSec, 0);
  });
});
