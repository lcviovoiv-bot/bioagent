/**
 * Job state machine and the two cancel verbs.
 *
 * INV-05 §4.4 is the contract: queued work is cancelled on the *queue* surface,
 * running work on the *job* surface, pipelines on their own. The failure this test
 * exists to prevent is a "cancel" that answers 200 while the GPU keeps burning —
 * so the wrong channel must produce a 409 carrying the correct pointer.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BACKGROUND_ACTIVITY_KEYS,
  BACKGROUND_ACTIVITY_LABELS,
  HPC_JOB_ACTIVE_STATUSES,
  HPC_JOB_STATUSES,
  HPC_JOB_TERMINAL_STATUSES,
  IllegalTransitionError,
  SESSION_STATUSES,
  assertTransition,
  backgroundActivity,
  canTransition,
  cancelChannelFor,
  cancelRefusal,
  describeBackgroundActivity,
  emptyBackgroundActivity,
  isActiveStatus,
  isHpcJobStatus,
  isSessionTerminal,
  isTerminalStatus,
  sessionStatusForJob,
} from "../../src/lib/hpc/status";

describe("hpc status: enum and partitions", () => {
  it("has exactly the six job statuses, split into active and terminal", () => {
    assert.deepEqual([...HPC_JOB_STATUSES], ["queued", "running", "paused", "succeeded", "failed", "cancelled"]);
    assert.deepEqual([...HPC_JOB_ACTIVE_STATUSES], ["queued", "running", "paused"]);
    assert.deepEqual([...HPC_JOB_TERMINAL_STATUSES], ["succeeded", "failed", "cancelled"]);
    for (const status of HPC_JOB_STATUSES) {
      assert.equal(isTerminalStatus(status) !== isActiveStatus(status), true, `${status} 必须二选一`);
    }
  });

  it("does not accept a session-status word as a job status", () => {
    // `completed` is a session terminal (SSE), never a job state.
    assert.equal(isHpcJobStatus("completed"), false);
    assert.equal(isHpcJobStatus("done"), false);
    assert.equal(isHpcJobStatus("succeeded"), true);
    assert.equal(isHpcJobStatus(null), false);
  });

  it("keeps the session vocabulary from the SSE channel", () => {
    assert.deepEqual(
      [...SESSION_STATUSES],
      ["queued", "pending", "running", "awaiting", "reviewing", "background", "paused", "completed", "error"],
    );
    assert.equal(isSessionTerminal("completed"), true);
    assert.equal(isSessionTerminal("paused"), true);
    assert.equal(isSessionTerminal("error"), true);
    assert.equal(isSessionTerminal("running"), false);
  });
});

describe("hpc status: transitions", () => {
  it("walks queued → running → succeeded", () => {
    assert.equal(canTransition("queued", "running"), true);
    assert.equal(canTransition("running", "succeeded"), true);
  });

  it("allows cancelling before or during the run, but never from a terminal state", () => {
    assert.equal(canTransition("queued", "cancelled"), true);
    assert.equal(canTransition("running", "cancelled"), true);
    for (const terminal of HPC_JOB_TERMINAL_STATUSES) {
      for (const target of HPC_JOB_STATUSES) {
        assert.equal(canTransition(terminal, target), false, `${terminal} → ${target} 不应允许`);
      }
    }
  });

  it("throws a 409-shaped error for an illegal transition", () => {
    assert.throws(
      () => assertTransition("succeeded", "running"),
      (error: unknown) =>
        error instanceof IllegalTransitionError &&
        error.status === 409 &&
        error.code === "illegal_status_transition" &&
        error.from === "succeeded" &&
        error.to === "running",
    );
    assert.doesNotThrow(() => assertTransition("paused", "running", "pipeline"));
  });
});

describe("hpc status: dual cancel semantics", () => {
  it("routes queued work to the queue and everything else to the job surface", () => {
    assert.equal(cancelChannelFor("queued"), "queue");
    assert.equal(cancelChannelFor("running"), "job");
    assert.equal(cancelChannelFor("paused"), "job");
    assert.equal(cancelChannelFor("succeeded"), "job");
  });

  it("accepts each verb on its own surface", () => {
    assert.equal(cancelRefusal({ status: "queued", requestedVia: "queue" }), null);
    assert.equal(cancelRefusal({ status: "running", requestedVia: "job" }), null);
    assert.equal(cancelRefusal({ status: "paused", requestedVia: "job" }), null);
  });

  it("refuses a queue cancel for work that already started, and points at the job endpoint", () => {
    const refusal = cancelRefusal({ status: "running", requestedVia: "queue" });
    assert.ok(refusal);
    assert.equal(refusal.httpStatus, 409);
    assert.equal(refusal.code, "wrong_cancel_channel");
    assert.match(refusal.hint, /hpc-jobs\/\{jobId\}\/cancel/);
  });

  it("refuses a job cancel for work that has not started, and points at the queue endpoint", () => {
    const refusal = cancelRefusal({ status: "queued", requestedVia: "job" });
    assert.ok(refusal);
    assert.equal(refusal.code, "wrong_cancel_channel");
    assert.match(refusal.hint, /DELETE \/api\/queue\/\{sessionId\}/);
  });

  it("refuses a queue cancel for a paused run (it is not in the queue)", () => {
    const refusal = cancelRefusal({ status: "paused", requestedVia: "queue" });
    assert.ok(refusal);
    assert.equal(refusal.code, "wrong_cancel_channel");
    assert.match(refusal.hint, /hpc-jobs/);
  });

  it("refuses every channel once the work is terminal", () => {
    for (const status of HPC_JOB_TERMINAL_STATUSES) {
      for (const via of ["queue", "job"] as const) {
        const refusal = cancelRefusal({ status, requestedVia: via });
        assert.ok(refusal, `${status} via ${via} 必须被拒`);
        assert.equal(refusal.code, "job_already_terminal");
      }
    }
  });
});

describe("hpc status: background activity counters", () => {
  it("is the five-key payload the SSE channel carries", () => {
    assert.equal(BACKGROUND_ACTIVITY_KEYS.length, 5);
    assert.deepEqual([...BACKGROUND_ACTIVITY_KEYS], [
      "hpc_jobs",
      "hpc_pipelines",
      "processes",
      "subagents",
      "child_task_monitors",
    ]);
    assert.deepEqual(emptyBackgroundActivity(), {
      hpc_jobs: 0,
      hpc_pipelines: 0,
      processes: 0,
      subagents: 0,
      child_task_monitors: 0,
    });
  });

  it("sanitises counts instead of trusting a caller", () => {
    const activity = backgroundActivity({ hpc_jobs: 2.9, hpc_pipelines: -3, processes: Number.NaN });
    assert.equal(activity.hpc_jobs, 2);
    assert.equal(activity.hpc_pipelines, 0);
    assert.equal(activity.processes, 0);
    assert.equal(activity.subagents, 0);
  });

  it("pluralises the badge text", () => {
    assert.deepEqual(describeBackgroundActivity(backgroundActivity({ hpc_jobs: 1, hpc_pipelines: 3 })), [
      `1 ${BACKGROUND_ACTIVITY_LABELS.hpc_jobs[0]} running`,
      `3 ${BACKGROUND_ACTIVITY_LABELS.hpc_pipelines[1]} running`,
    ]);
    assert.deepEqual(describeBackgroundActivity(emptyBackgroundActivity()), []);
  });
});

describe("hpc status: job → session bridge", () => {
  it("maps every job status onto a session status the SSE channel knows", () => {
    const expected = {
      queued: "queued",
      running: "background",
      paused: "paused",
      succeeded: "completed",
      failed: "error",
      cancelled: "completed",
    } as const;
    for (const status of HPC_JOB_STATUSES) {
      const mapped = sessionStatusForJob(status);
      assert.equal(mapped, expected[status], `${status} 映射错误`);
      assert.ok((SESSION_STATUSES as readonly string[]).includes(mapped));
    }
  });
});
