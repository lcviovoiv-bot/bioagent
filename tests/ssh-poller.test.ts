import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isSshPathPollCandidate, sshPollerEnabled } from "../src/lib/hpc/ssh-poll-policy";
import { pollSshHpcJobs } from "../src/lib/hpc/ssh-poller";

describe("tianhe SSH poller", () => {
  it("only refreshes open tianhe-yh jobs", () => {
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "tianhe-yh", status: "running", externalId: "yh-1" }), true);
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "tianhe-yh", status: "queued", externalId: "yh-1" }), true);
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "tianhe-yh", status: "completed", externalId: "yh-1" }), false);
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "local", status: "running", externalId: "local-1" }), false);
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "hpc-agent", status: "running", externalId: "agent-1" }), false);
    assert.equal(isSshPathPollCandidate({ id: "a", adapter: "tianhe-yh", status: "running", externalId: null }), false);
  });

  it("turns on for production SSH deployments and stays off in tests", () => {
    assert.equal(sshPollerEnabled({ NODE_ENV: "production", HPC_ADAPTER: "tianhe-yh" }), true);
    // Unset HPC_ADAPTER defaults production to tianhe-yh, so the poller follows.
    assert.equal(sshPollerEnabled({ NODE_ENV: "production" }), true);
    assert.equal(sshPollerEnabled({ NODE_ENV: "production", HPC_ADAPTER: "" }), true);
    assert.equal(sshPollerEnabled({ NODE_ENV: "production", HPC_ADAPTER: "local" }), false);
    assert.equal(sshPollerEnabled({ NODE_ENV: "production", HPC_ADAPTER: "tianhe-yh", BIOGENIUS_HPC_POLLER: "0" }), false);
    assert.equal(sshPollerEnabled({ NODE_ENV: "test", HPC_ADAPTER: "tianhe-yh" }), false);
    assert.equal(sshPollerEnabled({ NODE_ENV: "development", BIOGENIUS_HPC_POLLER: "1" }), true);
  });

  it("syncs only the SSH candidates and records a per-job failure", async () => {
    const synced: string[] = [];
    const results = await pollSshHpcJobs({
      skipLock: true,
      list: async () => [
        { id: "job_ssh", adapter: "tianhe-yh", status: "running", externalId: "yh-9" },
        { id: "job_local", adapter: "local", status: "running", externalId: "local-1" },
        { id: "job_bad", adapter: "tianhe-yh", status: "queued", externalId: "yh-8" },
      ],
      sync: async (id) => {
        synced.push(id);
        if (id === "job_bad") throw new Error("yhqueue down");
        return { status: "completed" };
      },
    });
    assert.deepEqual(synced, ["job_ssh", "job_bad"]);
    assert.equal(results.find((row) => row.jobId === "job_ssh")?.status, "completed");
    assert.match(results.find((row) => row.jobId === "job_bad")?.error ?? "", /yhqueue down/);
  });
});
