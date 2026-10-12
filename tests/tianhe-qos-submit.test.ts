import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { HisGatewayNotConnectedError, SchedulerBusyError } from "../src/lib/hpc/his";
import { isQosSubmitRejection, setTianheGatewayFactory, type TianheGatewayClient } from "../src/lib/hpc/gateway";
import { setTianheQosSleep, tianheAdapter } from "../src/lib/hpc/tianhe";

// Text printed by the real cluster when the 21st job was submitted (load test).
const REAL_QOS_STDERR =
  "yhbatch: error: QOSMaxSubmitJobPerUserLimit\n" +
  "yhbatch: error: Batch job submission failed: Job violates accounting/QOS policy (job submit limit, user's size and/or time limits)\n";

function setHisEnv() {
  process.env.HPC_GATEWAY_HOST = "25.8.100.22";
  process.env.HPC_SSH_KEY = "/tmp/dummy-tianhe-key";
  process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
  process.env.HPC_GATEWAY_USER = "hnyy_lc";
}

const req = {
  jobId: "job_qos",
  pipelineId: "bulk-rnaseq-fastq-v1",
  cpus: 4,
  memMb: 8192,
  timeSec: 600,
  workDir: "/tmp/x",
  params: { queue: "ft_test" },
  userId: "u1",
  queue: "ft_test",
};

function client(onYhbatch: (n: number) => { stdout: string; stderr: string; code: number }) {
  let submits = 0;
  const c: TianheGatewayClient = {
    probe: async () => true,
    exec: async (cmd) => {
      if (/(^|\s)yhbatch(\s|$)/.test(cmd)) return onYhbatch(++submits);
      return { stdout: "", stderr: "", code: 0 };
    },
  };
  return { c, submits: () => submits };
}

afterEach(() => {
  setTianheGatewayFactory(null);
  setTianheQosSleep(null);
  delete process.env.TIANHE_QOS_RETRY_BUDGET_MS;
  delete process.env.HPC_GATEWAY_HOST;
  delete process.env.HPC_SSH_KEY;
  delete process.env.HPC_HIS_ACCOUNT;
  delete process.env.HPC_GATEWAY_USER;
});

describe("QOS refusal at submit", () => {
  it("recognises the real cluster message and nothing else", () => {
    assert.equal(isQosSubmitRejection({ stdout: "", stderr: REAL_QOS_STDERR, code: 1 }), true);
    assert.equal(isQosSubmitRejection({ stdout: "", stderr: "permission denied", code: 1 }), false);
    assert.equal(isQosSubmitRejection({ stdout: "", stderr: "Connection timed out", code: 255 }), false);
    // An accepted job is never a refusal, even if the warning text is also present.
    assert.equal(
      isQosSubmitRejection({ stdout: "Submitted batch job 77\n", stderr: "QOSMaxSubmitJobPerUserLimit", code: 1 }),
      false,
    );
    assert.equal(isQosSubmitRejection({ stdout: "", stderr: REAL_QOS_STDERR, code: 0 }), false);
  });

  it("waits and resubmits when a slot frees up, and returns the real id", async () => {
    setHisEnv();
    process.env.TIANHE_QOS_RETRY_BUDGET_MS = "600000";
    const waits: number[] = [];
    setTianheQosSleep(async (ms) => {
      waits.push(ms);
    });
    const { c, submits } = client((n) =>
      n < 3
        ? { stdout: "", stderr: REAL_QOS_STDERR, code: 1 }
        : { stdout: "Submitted batch job 555001\n", stderr: "", code: 0 },
    );
    setTianheGatewayFactory(() => c);
    const out = await tianheAdapter.submit(req);
    assert.equal(out.externalId, "yh-555001");
    assert.equal(submits(), 3);
    assert.deepEqual(waits, [5_000, 10_000]);
  });

  it("gives up inside the budget with a retryable SchedulerBusyError and no job id", async () => {
    setHisEnv();
    process.env.TIANHE_QOS_RETRY_BUDGET_MS = "20000";
    const waits: number[] = [];
    setTianheQosSleep(async (ms) => {
      waits.push(ms);
    });
    const { c, submits } = client(() => ({ stdout: "", stderr: REAL_QOS_STDERR, code: 1 }));
    setTianheGatewayFactory(() => c);
    await assert.rejects(
      () => tianheAdapter.submit(req),
      (e: unknown) => {
        assert.ok(e instanceof SchedulerBusyError);
        assert.ok(e instanceof HisGatewayNotConnectedError, "existing handlers still match");
        assert.equal((e as SchedulerBusyError).retryAfterSec, 60);
        assert.match((e as Error).message, /未被接收/);
        return true;
      },
    );
    // 5 s + 10 s fit in 20 s; the next 20 s wait does not, so it stops after 3 submits.
    assert.deepEqual(waits, [5_000, 10_000]);
    assert.equal(submits(), 3);
  });

  it("does not retry other failures", async () => {
    setHisEnv();
    setTianheQosSleep(async () => {
      throw new Error("must not wait");
    });
    const { c, submits } = client(() => ({ stdout: "permission denied\n", stderr: "", code: 1 }));
    setTianheGatewayFactory(() => c);
    await assert.rejects(
      () => tianheAdapter.submit(req),
      (e: unknown) => e instanceof HisGatewayNotConnectedError && !(e instanceof SchedulerBusyError),
    );
    assert.equal(submits(), 1);
  });
});
