/**
 * `DELETE /api/queue/[sessionId]` — cancel a **queued** session.
 *
 * The contract is deliberately narrow: this endpoint only touches work that has not
 * started. A running job is *reported*, never killed, because "clear my queue slot"
 * and "kill this GPU job" are different intentions (INV-05 §4.4).
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { MemoryHpcStore, setHpcStore } from "../../src/lib/hpc/store";
import { cancelQueuedSession } from "../../src/lib/hpc/handlers/queue";
import { jobRecord, jsonBody, pipelineRecord, routeCtx } from "./helpers";

let store: MemoryHpcStore;

beforeEach(() => {
  store = new MemoryHpcStore();
  setHpcStore(store);
});

describe("DELETE /api/queue/[sessionId]", () => {
  it("cancels queued work and leaves running work alone", async () => {
    const queuedJob = jobRecord({ status: "queued" });
    const runningJob = jobRecord({ status: "running", externalId: "container-1", adapter: "docker-gpu" });
    const queuedPipeline = pipelineRecord({ status: "queued" });
    const runningPipeline = pipelineRecord({ status: "running", externalId: "nf-1", adapter: "k8s-gpu" });
    for (const record of [queuedJob, runningJob]) await store.createJob(record);
    for (const record of [queuedPipeline, runningPipeline]) await store.createPipeline(record);

    const body = await jsonBody(await cancelQueuedSession(routeCtx()));

    assert.deepEqual(
      body.cancelled_jobs.map((entry: any) => entry.job_id),
      [queuedJob.id],
    );
    assert.deepEqual(
      body.cancelled_pipelines.map((entry: any) => entry.pipeline_id),
      [queuedPipeline.id],
    );
    assert.equal(body.running_left, 2);
    assert.equal(body.hints.length, 2);
    assert.ok(body.hints.some((hint: string) => /hpc-jobs\/\{jobId\}\/cancel/.test(hint)));
    assert.ok(body.hints.some((hint: string) => /hpc-pipelines\/\{pid\}\/cancel/.test(hint)));
  });

  it("reports the five-counter payload after the sweep", async () => {
    await store.createJob(jobRecord({ status: "queued" }));
    await store.createJob(jobRecord({ status: "running" }));
    await store.createPipeline(pipelineRecord({ status: "running" }));

    const body = await jsonBody(await cancelQueuedSession(routeCtx()));
    assert.deepEqual(body.background_activity, {
      hpc_jobs: 1,
      hpc_pipelines: 1,
      processes: 0,
      subagents: 0,
      child_task_monitors: 0,
    });
  });

  it("is a successful no-op when the queue is already clear", async () => {
    const response = await cancelQueuedSession(routeCtx());
    assert.equal(response.status, 200);
    const body = await jsonBody(response);
    assert.deepEqual(body.cancelled_jobs, []);
    assert.deepEqual(body.cancelled_pipelines, []);
    assert.equal(body.running_left, 0);
    assert.deepEqual(body.hints, []);
  });

  it("does not reach into another session", async () => {
    const foreign = jobRecord({ status: "queued", sessionId: "sess_2" });
    await store.createJob(foreign);

    const body = await jsonBody(await cancelQueuedSession(routeCtx()));
    assert.deepEqual(body.cancelled_jobs, []);
    assert.equal((await store.getJob({ sessionId: "sess_2", jobId: foreign.id }))!.status, "queued");
  });

  it("stamps ended_at and cancel_requested_at on each cancelled row", async () => {
    const queued = jobRecord({ status: "queued" });
    await store.createJob(queued);
    await cancelQueuedSession(routeCtx());

    const after = (await store.getJob({ sessionId: "sess_1", jobId: queued.id }))!;
    assert.equal(after.status, "cancelled");
    assert.ok(after.cancelRequestedAt);
    assert.ok(after.endedAt);
  });
});
