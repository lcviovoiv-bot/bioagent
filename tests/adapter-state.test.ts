import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { mkdtemp } from "fs/promises";
import { liveAdapterRecs } from "../src/lib/hpc/state-store";
import { mockAdapter } from "../src/lib/hpc/mock";
import { localAdapter } from "../src/lib/hpc/local";

describe("adapter disk state", () => {
  it("mock survives in-memory cache drop using timestamps on disk", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "mock-adp-"));
    const submitted = await mockAdapter.submit({
      jobId: `persist-${Date.now()}`,
      pipelineId: "plot-agent-v1",
      cpus: 1,
      memMb: 512,
      timeSec: 60,
      workDir,
      params: {},
    });
    liveAdapterRecs.delete(submitted.externalId);
    await new Promise((r) => setTimeout(r, 1200));
    const st = await mockAdapter.status(submitted.externalId);
    assert.equal(st.status, "completed");
  });

  it("local running-on-disk without live process is failed, not unknown", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "local-adp-"));
    await mkdir(join(workDir, "out"), { recursive: true });
    const { saveAdapterRec } = await import("../src/lib/hpc/state-store");
    const externalId = `local-dead-${Date.now()}`;
    await saveAdapterRec({
      externalId,
      req: {
        jobId: "dead",
        pipelineId: "plot-agent-v1",
        cpus: 1,
        memMb: 512,
        timeSec: 60,
        workDir,
        params: {},
      },
      started: Date.now() - 5000,
      cancelled: false,
      status: "running",
      log: "running\n",
      elapsedSec: 5,
    });
    liveAdapterRecs.delete(externalId);
    const st = await localAdapter.status(externalId);
    assert.equal(st.status, "failed");
    // 文案是「local adapter 进程已重启且无落盘快照；请重提该作业。」
    assert.match(st.logTail, /进程已重启/);
    assert.match(st.logTail, /请重提该作业/);
  });
});
