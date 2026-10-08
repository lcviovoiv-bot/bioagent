import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HPC_STATUS_POLL_ADAPTERS, runPollPass, stopHpcStatusPoller } from "../src/lib/hpc/status-poller";

describe("tianhe ssh status poller", () => {
  it("only polls the yhbatch SSH adapter", () => {
    assert.deepEqual([...HPC_STATUS_POLL_ADAPTERS], ["tianhe-yh"]);
  });

  it("syncs each active job once per pass and keeps going after one failure", async () => {
    const calls: string[] = [];
    const n = await runPollPass({
      list: async () => ["job_a", "job_b", "job_c"],
      sync: async (id) => {
        calls.push(id);
        if (id === "job_b") throw new Error("ssh blip");
      },
    });
    assert.equal(n, 3);
    assert.deepEqual(calls, ["job_a", "job_b", "job_c"]);
    stopHpcStatusPoller();
  });
});
