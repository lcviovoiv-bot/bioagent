/**
 * `/api/agent/[id]/hpc-jobs*` and `/api/agent/[id]/hpc-limits` contracts.
 *
 * Handlers are called directly (no Next runtime): that is why they live in
 * `src/lib/hpc/handlers/*` and return a plain `Response`. What is being pinned here
 * is the wire contract, not the routing — the route files are covered separately by
 * `hpc-route-surface.test.ts`, which also proves they exist.
 */

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { MemoryHpcStore, setHpcStore, type HpcStore } from "../../src/lib/hpc/store";
import {
  admitHpcJob,
  cancelHpcJob,
  hpcJobLogs,
  hpcLimits,
  jobCountersForSession,
  listHpcJobs,
} from "../../src/lib/hpc/handlers/jobs";
import { jobRecord, jsonBody, routeCtx, routeCtxWithQuery } from "./helpers";

let store: MemoryHpcStore;

beforeEach(() => {
  store = new MemoryHpcStore();
  setHpcStore(store);
});

function useStore(custom: HpcStore): void {
  setHpcStore(custom);
}

describe("GET /hpc-jobs", () => {
  it("returns a bare array with the source header", async () => {
    const response = await listHpcJobs(routeCtx());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-hpc-source"), "ok");
    assert.deepEqual(await jsonBody(response), []);
  });

  it("sorts active work first, then newest first", async () => {
    const succeeded = jobRecord({ status: "succeeded", createdAt: "2026-12-01T00:00:03.000Z" });
    const running = jobRecord({ status: "running", createdAt: "2026-12-01T00:00:01.000Z" });
    const queued = jobRecord({ status: "queued", createdAt: "2026-12-01T00:00:02.000Z" });
    for (const record of [succeeded, running, queued]) await store.createJob(record);

    const rows = await jsonBody<{ job_id: string }[]>(await listHpcJobs(routeCtx()));
    assert.deepEqual(
      rows.map((row) => row.job_id),
      [queued.id, running.id, succeeded.id],
    );
  });

  it("filters by an exact status and by the `active` alias", async () => {
    await store.createJob(jobRecord({ status: "succeeded" }));
    await store.createJob(jobRecord({ status: "running" }));
    await store.createJob(jobRecord({ status: "queued" }));

    assert.equal((await jsonBody<any[]>(await listHpcJobs(routeCtxWithQuery("?status=running")))).length, 1);
    assert.equal((await jsonBody<any[]>(await listHpcJobs(routeCtxWithQuery("?status=active")))).length, 2);
    assert.equal((await jsonBody<any[]>(await listHpcJobs(routeCtxWithQuery("?status=succeeded")))).length, 1);
  });

  it("rejects an unknown status filter with a 400 rather than an empty list", async () => {
    const response = await listHpcJobs(routeCtxWithQuery("?status=finished"));
    assert.equal(response.status, 400);
    const body = await jsonBody(response);
    assert.equal(body.code, "unknown_status_filter");
    assert.match(body.hint, /active/);
  });

  it("degrades to [] with x-hpc-source: degraded when the store throws", async () => {
    const failing = Object.assign(new MemoryHpcStore(), {
      listJobs: async () => {
        throw new Error("db down");
      },
    });
    useStore(failing);
    const response = await listHpcJobs(routeCtx());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-hpc-source"), "degraded");
    assert.deepEqual(await jsonBody(response), []);
  });

  it("never leaks another session's or another user's jobs", async () => {
    await store.createJob(jobRecord({ sessionId: "sess_2" }));
    await store.createJob(jobRecord({ userId: "user_2" }));
    assert.deepEqual(await jsonBody<any[]>(await listHpcJobs(routeCtx())), []);
  });

  it("projects canonical ids and display names into the DTO", async () => {
    const record = jobRecord({ toolId: "boltz-2", memMb: 12 * 1024, status: "succeeded" });
    await store.createJob(record);
    const [row] = await jsonBody<any[]>(await listHpcJobs(routeCtx()));
    assert.equal(row.hpc_tool_id, "boltz-2");
    assert.equal(row.tool_name, "Boltz-2");
    assert.equal(row.memory_gb, 12);
    assert.equal(row.results_path, `/mnt/results/${record.id}/`);
  });
});

describe("POST /hpc-jobs/[jobId]/cancel", () => {
  it("cancels a mock-backed running job immediately", async () => {
    const record = jobRecord({ status: "running", adapter: "mock", externalId: "mock-1" });
    await store.createJob(record);

    const response = await cancelHpcJob(routeCtx(), record.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-hpc-cancel"), "applied");
    const body = await jsonBody(response);
    assert.equal(body.status, "cancelled");
    assert.equal(body.cancelled, true);
    assert.ok(body.cancel_requested_at);
    assert.equal((await store.getJob({ sessionId: record.sessionId, jobId: record.id }))!.status, "cancelled");
  });

  it("only *requests* cancellation for a real backend (202, status unchanged)", async () => {
    const record = jobRecord({ status: "running", adapter: "docker-gpu", externalId: "container-abc" });
    await store.createJob(record);

    const response = await cancelHpcJob(routeCtx(), record.id);
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("x-hpc-cancel"), "requested");
    const body = await jsonBody(response);
    assert.equal(body.status, "running");
    assert.equal(body.cancelled, false);
    assert.equal((await store.getJob({ sessionId: record.sessionId, jobId: record.id }))!.status, "running");
  });

  it("refuses to cancel queued work here and points at the queue endpoint", async () => {
    const record = jobRecord({ status: "queued" });
    await store.createJob(record);

    const response = await cancelHpcJob(routeCtx(), record.id);
    assert.equal(response.status, 409);
    const body = await jsonBody(response);
    assert.equal(body.code, "wrong_cancel_channel");
    assert.match(body.hint, /DELETE \/api\/queue/);
    assert.equal((await store.getJob({ sessionId: record.sessionId, jobId: record.id }))!.status, "queued");
  });

  it("refuses a terminal job", async () => {
    const record = jobRecord({ status: "succeeded" });
    await store.createJob(record);
    const response = await cancelHpcJob(routeCtx(), record.id);
    assert.equal(response.status, 409);
    assert.equal((await jsonBody(response)).code, "job_already_terminal");
  });

  it("404s an unknown job and a job of another session", async () => {
    const other = jobRecord({ sessionId: "sess_2" });
    await store.createJob(other);
    assert.equal((await cancelHpcJob(routeCtx(), "hpj_missing")).status, 404);
    assert.equal((await cancelHpcJob(routeCtx(), other.id)).status, 404);
  });

  it("is idempotent for the timestamp while the first cancel is in flight", async () => {
    const record = jobRecord({ status: "running", adapter: "docker-gpu", externalId: "c1" });
    await store.createJob(record);
    const first = await jsonBody(await cancelHpcJob(routeCtx(), record.id));
    const second = await jsonBody(await cancelHpcJob(routeCtx(), record.id));
    assert.equal(first.cancel_requested_at, second.cancel_requested_at);
  });
});

describe("GET /hpc-jobs/[jobId]/logs", () => {
  it("tails the log and reports results + results_path", async () => {
    const record = jobRecord({ status: "succeeded", startedAt: "2026-12-01T00:00:00.000Z" });
    await store.createJob(record);
    await store.appendJobLog(record.id, "l1\nl2\nl3\nl4\nwrote /mnt/results/x/out.cif\n");

    const body = await jsonBody(await hpcJobLogs(routeCtxWithQuery("?tail=2"), record.id));
    assert.equal(body.tail, 2);
    assert.equal(body.log, "l4\nwrote /mnt/results/x/out.cif");
    assert.deepEqual(body.results, ["/mnt/results/x/out.cif"]);
    assert.equal(body.results_path, `/mnt/results/${record.id}/`);
    assert.equal(body.status, "succeeded");
  });

  it("defaults to 200 lines and clamps a ridiculous tail", async () => {
    const record = jobRecord();
    await store.createJob(record);
    assert.equal((await jsonBody(await hpcJobLogs(routeCtx(), record.id))).tail, 200);
    assert.equal((await jsonBody(await hpcJobLogs(routeCtxWithQuery("?tail=999999"), record.id))).tail, 5000);
  });

  it("prefers the recorded result list over a re-harvest", async () => {
    const record = jobRecord({ results: ["/mnt/results/kept/one.bin"], logText: "wrote /mnt/results/other/two.bin" });
    await store.createJob(record);
    const body = await jsonBody(await hpcJobLogs(routeCtx(), record.id));
    assert.deepEqual(body.results, ["/mnt/results/kept/one.bin"]);
  });

  it("404s an unknown job", async () => {
    assert.equal((await hpcJobLogs(routeCtx(), "hpj_nope")).status, 404);
  });
});

describe("GET /hpc-limits", () => {
  it("reports the upstream defaults plus both account booleans", async () => {
    const body = await jsonBody(await hpcLimits(routeCtx()));
    assert.deepEqual(body.quota, {
      max_machines: 1,
      max_cpu_cores_per_machine: 1,
      max_memory_gb_per_machine: 16,
    });
    assert.equal(body.gpu_access, true);
    assert.equal(body.hpc_pipeline_access, true);
    assert.deepEqual(body.usage, { machines_used: 0, cores_used: 0, memory_gb_used: 0 });
  });

  it("counts only active work against the quota", async () => {
    await store.createJob(jobRecord({ status: "running", cpus: 1, memMb: 2 * 1024 }));
    await store.createJob(jobRecord({ status: "succeeded", cpus: 1, memMb: 4 * 1024 }));
    await store.createJob(jobRecord({ status: "queued", cpus: 0, memMb: 1024 }));

    const body = await jsonBody(await hpcLimits(routeCtx()));
    assert.deepEqual(body.usage, { machines_used: 2, cores_used: 1, memory_gb_used: 3 });
  });

  it("closes both switches in production when the allowlist is empty", async () => {
    const body = await jsonBody(await hpcLimits(routeCtx({ env: { NODE_ENV: "production" } as NodeJS.ProcessEnv })));
    assert.equal(body.gpu_access, false);
    assert.equal(body.hpc_pipeline_access, false);
  });
});

describe("admission (quota + gpu_access)", () => {
  it("admits a GPU job when the account holds gpu_access", async () => {
    const admission = await admitHpcJob(routeCtx(), { cpus: 1, memMb: 4 * 1024, accelerator: "gpu" });
    assert.equal(admission.ok, true);
  });

  it("refuses a GPU job with 403 when the account has no gpu_access", async () => {
    const admission = await admitHpcJob(routeCtx({ env: { NODE_ENV: "production" } as NodeJS.ProcessEnv }), {
      cpus: 1,
      memMb: 1024,
      accelerator: "gpu",
    });
    assert.equal(admission.ok, false);
    if (!admission.ok) {
      assert.equal(admission.response.status, 403);
      const body = await jsonBody(admission.response);
      assert.equal(body.code, "gpu_access_denied");
      assert.match(body.hint, /gpu_access/);
    }
  });

  it("refuses a CPU job that would exceed a core with 409 quota_cpu_cores", async () => {
    await store.createJob(jobRecord({ status: "running", cpus: 1, memMb: 1024, accelerator: "cpu" }));
    const admission = await admitHpcJob(routeCtx(), { cpus: 1, memMb: 1024, accelerator: "cpu" });
    assert.equal(admission.ok, false);
    if (!admission.ok) {
      assert.equal(admission.response.status, 409);
      assert.equal((await jsonBody(admission.response)).code, "quota_cpu_cores");
    }
  });
});

describe("session counters", () => {
  it("counts every status for the session, and nothing else", async () => {
    await store.createJob(jobRecord({ status: "running" }));
    await store.createJob(jobRecord({ status: "running" }));
    await store.createJob(jobRecord({ status: "succeeded" }));
    await store.createJob(jobRecord({ status: "running", sessionId: "sess_2" }));

    const counters = await jobCountersForSession(routeCtx());
    assert.deepEqual(counters, { queued: 0, running: 2, paused: 0, succeeded: 1, failed: 0, cancelled: 0 });
  });
});
