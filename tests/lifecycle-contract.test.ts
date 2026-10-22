import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HPC_LIFECYCLE_OPERATIONS,
  HPC_JOB_STATES,
  isTerminalState,
  checkLifecycleOperation,
  dedupeStatusCallback,
  dedupeStatusCallbackAuthoritative,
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

test("非法 operation 不崩溃而是 fail-closed 拒绝（阻断回归）", () => {
  const r = checkLifecycleOperation("hacker" as unknown as "run", "queued");
  assert.equal(r.allowed, false);
  assert.match(r.reason, /未知操作/);
});

test("非法 fromState 不崩溃而是 fail-closed 拒绝（阻断回归）", () => {
  const r = checkLifecycleOperation("run", "hacker" as unknown as "queued");
  assert.equal(r.allowed, false);
  assert.match(r.reason, /未知状态/);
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

const EXEC = "run-42";

test("回调缺少签名 → 拒绝", () => {
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1 },
    new Set(),
    "s3cret",
  );
  assert.equal(result.accepted, false);
  assert.match(result.reason, /签名/);
});

test("回调签名不匹配 → 拒绝", () => {
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: "bad" },
    new Set(),
    "s3cret",
  );
  assert.equal(result.accepted, false);
  assert.match(result.reason, /签名不匹配/);
});

test("回调 state 非法 → 拒绝", () => {
  const secret = "s3cret";
  const state = "hacked" as unknown as typeof HPC_JOB_STATES[number];
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, state);
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state, seq: 1, signature: sig },
    new Set(),
    secret,
  );
  assert.equal(result.accepted, false);
  assert.match(result.reason, /state 非法/);
});

test("回调 seq 非法（NaN/负数/小数）→ 拒绝", () => {
  const secret = "s3cret";
  for (const bad of [NaN, -1, 1.5]) {
    const result = dedupeStatusCallback(
      { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: bad, signature: "x" },
      new Set(),
      secret,
    );
    assert.equal(result.accepted, false, `seq=${bad} 应被拒绝`);
    assert.match(result.reason, /seq 非法/);
  }
});

test("签名正确但状态被篡改 → 必须拒绝（阻断回归）", () => {
  const secret = "s3cret";
  // 用 running 状态签的名，投递时把 state 改成 completed —— 签名不再匹配，必须拒绝。
  const sigForRunning = callbackSignature(secret, EXEC, "yh-1001", 1, "running");
  const tampered = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: sigForRunning },
    new Set(),
    secret,
  );
  assert.equal(tampered.accepted, false);
  assert.match(tampered.reason, /签名不匹配/);
});

test("回调去重：同一 executionId+seq 重复投递被忽略，不推进", () => {
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, "completed");
  const processed = new Set([`${EXEC}#1`]);
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: sig },
    processed,
    secret,
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, false);
  assert.match(result.reason, /重复/);
});

test("回调首次投递 → 推进", () => {
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, "completed");
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: sig },
    new Set(),
    secret,
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, true);
});

test("旧序号回调（seq <= lastSeq）不得推进状态，即使签名正确", () => {
  // R181-1：先投 seq2，再投正确签名的 seq1，不得把状态回退到旧版本。
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, "running");
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "running", seq: 1, signature: sig },
    new Set([`${EXEC}#2`]),
    secret,
    undefined,
    2, // lastSeq 已到 2
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, false);
  assert.match(result.reason, /旧序号/);
});

test("新序号回调（seq > lastSeq）正常推进", () => {
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 3, "completed");
  const result = dedupeStatusCallback(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 3, signature: sig },
    new Set(),
    secret,
    undefined,
    2,
  );
  assert.equal(result.accepted, true);
  assert.equal(result.advanced, true);
});

test("HMAC 签名覆盖 state：不同 state 产生不同签名", () => {
  const secret = "s3cret";
  const a = callbackSignature(secret, EXEC, "yh-1001", 1, "running");
  const b = callbackSignature(secret, EXEC, "yh-1001", 1, "completed");
  assert.notEqual(a, b);
});

test("规范化正文无歧义：含换行的字段不产生碰撞（R181-2）", () => {
  // 旧实现用 \n 连接，(execId 含换行) 与 (externalId 含换行) 会碰撞。
  // JSON 数组编码后必须产生不同正文/签名。
  const secret = "s3cret";
  const bodyA = callbackSignature(secret, "runA\nyhB", "jobC", 1, "running");
  const bodyB = callbackSignature(secret, "runA", "yhB\njobC", 1, "running");
  assert.notEqual(bodyA, bodyB);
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


/* ------------------------------------------------------------------ *
 * 真实入口：lastSeq 必填（dedupeStatusCallbackAuthoritative）
 * ------------------------------------------------------------------ */

test("真实入口缺 lastSeq → fail-closed 拒绝", () => {
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, "completed");
  const r = dedupeStatusCallbackAuthoritative(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: sig },
    new Set(),
    secret,
    undefined as unknown as number, // 模拟真实 adapter 漏传
  );
  assert.equal(r.accepted, false);
  assert.equal(r.advanced, false);
});

test("真实入口 lastSeq 非法（NaN/负数）→ fail-closed 拒绝", () => {
  const secret = "s3cret";
  const sig = callbackSignature(secret, EXEC, "yh-1001", 1, "completed");
  const cb = { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 1, signature: sig };
  assert.equal(dedupeStatusCallbackAuthoritative(cb, new Set(), secret, NaN).accepted, false);
  assert.equal(dedupeStatusCallbackAuthoritative(cb, new Set(), secret, -1).accepted, false);
});

test("真实入口传入 lastSeq 后：新 seq 推进，旧 seq 不推进", () => {
  const secret = "s3cret";
  const newSig = callbackSignature(secret, EXEC, "yh-1001", 3, "completed");
  const r = dedupeStatusCallbackAuthoritative(
    { executionId: EXEC, externalId: "yh-1001", state: "completed", seq: 3, signature: newSig },
    new Set(),
    secret,
    2,
  );
  assert.equal(r.accepted, true);
  assert.equal(r.advanced, true);

  const oldSig = callbackSignature(secret, EXEC, "yh-1001", 1, "running");
  const r2 = dedupeStatusCallbackAuthoritative(
    { executionId: EXEC, externalId: "yh-1001", state: "running", seq: 1, signature: oldSig },
    new Set(),
    secret,
    2,
  );
  assert.equal(r2.accepted, true);
  assert.equal(r2.advanced, false); // 旧序号不推进
});
