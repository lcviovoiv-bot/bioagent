import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HPC_LIFECYCLE_OPERATIONS,
  HPC_JOB_STATES,
  isTerminalState,
  checkLifecycleOperation,
  dedupeStatusCallback,
  callbackSignature,
  admitGpuRequirement,
  decideResumeOrResubmit,
  lifecycleContractDigest,
} from "@/lib/hpc/lifecycle-contract";

test("六操作与五状态冻结", () => {
  assert.equal(HPC_LIFECYCLE_OPERATIONS.length, 6);
  assert.equal(HPC_JOB_STATES.length, 5);
  assert.deepEqual([...HPC_LIFECYCLE_OPERATIONS], ["run", "status", "logs", "cancel", "resume", "resubmit"]);
});

test("isTerminalState 只认 completed/failed/cancelled", () => {
  assert.equal(isTerminalState("completed"), true);
  assert.equal(isTerminalState("failed"), true);
  assert.equal(isTerminalState("cancelled"), true);
  assert.equal(isTerminalState("running"), false);
  assert.equal(isTerminalState("queued"), false);
});

test("cancel 只允许 queued/running，拒绝已终止态", () => {
  assert.equal(checkLifecycleOperation("cancel", "queued").allowed, true);
  assert.equal(checkLifecycleOperation("cancel", "running").allowed, true);
  assert.equal(checkLifecycleOperation("cancel", "completed").allowed, false);
  assert.equal(checkLifecycleOperation("cancel", "failed").allowed, false);
  assert.equal(checkLifecycleOperation("cancel", "cancelled").allowed, false);
});

test("run 无前置，任何现有状态上不允许重复 run", () => {
  assert.equal(checkLifecycleOperation("run", "queued").allowed, false);
  assert.equal(checkLifecycleOperation("run", "running").allowed, false);
  assert.equal(checkLifecycleOperation("run", "completed").allowed, false);
});

test("status/logs 对任意已存在状态可查", () => {
  for (const state of HPC_JOB_STATES) {
    assert.equal(checkLifecycleOperation("status", state).allowed, true);
    assert.equal(checkLifecycleOperation("logs", state).allowed, true);
  }
});

test("resume 只对 failed/cancelled，resubmit 对任意终止态", () => {
  assert.equal(checkLifecycleOperation("resume", "failed").allowed, true);
  assert.equal(checkLifecycleOperation("resume", "cancelled").allowed, true);
  assert.equal(checkLifecycleOperation("resume", "running").allowed, false);
  assert.equal(checkLifecycleOperation("resubmit", "completed").allowed, true);
  assert.equal(checkLifecycleOperation("resubmit", "queued").allowed, false);
});

test("回调缺少签名 → 拒绝", () => {
  const secret = "s3cret";
  const result = dedupeStatusCallback(
    { externalId: "yh-1001", state: "completed", seq: 1 },
    new Set(),
    (id, seq) => callbackSignature(secret, id, seq),
  );
  assert.equal(result.accepted, false);
  assert.match(result.reason, /签名/);
});

test("回调签名不匹配 → 拒绝", () => {
  const secret = "s3cret";
  const result = dedupeStatusCallback(
    { externalId: "yh-1001", state: "completed", seq: 1, signature: "bad" },
    new Set(),
    (id, seq) => callbackSignature(secret, id, seq),
  );
  assert.equal(result.accepted, false);
  assert.match(result.reason, /签名不匹配/);
});

test("回调去重：同一 externalId+seq 重复投递被忽略，不推进", () => {
  const secret = "s3cret";
  const sign = (id: string, seq: number) => callbackSignature(secret, id, seq);
  const key = "yh-1001#1";
  const processed = new Set([key]);
  const result = dedupeStatusCallback(
    { externalId: "yh-1001", state: "completed", seq: 1, signature: sign("yh-1001", 1) },
    processed,
    sign,
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, false);
  assert.match(result.reason, /重复/);
});

test("回调首次投递 → 推进", () => {
  const secret = "s3cret";
  const sign = (id: string, seq: number) => callbackSignature(secret, id, seq);
  const result = dedupeStatusCallback(
    { externalId: "yh-1001", state: "completed", seq: 1, signature: sign("yh-1001", 1) },
    new Set(),
    sign,
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, true);
});

test("GPU 权重任务在 GPU 队列不可用时拒绝，不伪成功", () => {
  const result = admitGpuRequirement({ requiresGpu: true, gpuQueueAvailable: false, gpuQueueError: "CUDA 不可用" });
  assert.equal(result.admitted, false);
  assert.match(result.reason, /CUDA|GPU/);
  assert.equal(result.queue, null); // 不回退到 CPU 测试队列
});

test("GPU 权重任务在 GPU 队列可用时准入", () => {
  const result = admitGpuRequirement({ requiresGpu: true, gpuQueueAvailable: true });
  assert.equal(result.admitted, true);
  assert.equal(result.queue, "gpu");
});

test("非 GPU 任务不受 GPU 队列影响", () => {
  const result = admitGpuRequirement({ requiresGpu: false, gpuQueueAvailable: false });
  assert.equal(result.admitted, true);
});

test("resume 需携带旧 externalId，否则降级为 resubmit", () => {
  const withId = decideResumeOrResubmit("failed", true);
  assert.equal(withId.operation, "resume");
  assert.equal(withId.carryExternalId, true);

  const noId = decideResumeOrResubmit("failed", false);
  assert.equal(noId.operation, "resubmit");
  assert.equal(noId.carryExternalId, false);
});

test("活跃状态不可续跑/重投", () => {
  const running = decideResumeOrResubmit("running", true);
  assert.equal(running.allowed, false);
});

test("completed 可重投以复现", () => {
  const completed = decideResumeOrResubmit("completed", true);
  assert.equal(completed.operation, "resubmit");
  assert.equal(completed.allowed, true);
});

test("合同摘要稳定", () => {
  assert.equal(lifecycleContractDigest(), lifecycleContractDigest());
  assert.match(lifecycleContractDigest(), /^[a-f0-9]{64}$/);
});
