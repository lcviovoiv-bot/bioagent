/**
 * Quota defaults, quota admission and the two account-level switches.
 *
 * The numbers are the acceptance red line: 1 machine / 1 core / 16 GB, and they are
 * upstream's own defaults (INV-05 §1.7). A test that only asserted "some quota is
 * returned" would pass with a 4×32 GB box silently handed out per job.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_HPC_QUOTA,
  checkQuota,
  hpcLimitsPayload,
  measureQuota,
  resolveHpcEntitlement,
  resolveHpcQuota,
  resolveSwitch,
  type HpcQuota,
} from "../../src/lib/hpc/quota";

const GB = 1024;

function envOf(values: Record<string, string>): NodeJS.ProcessEnv {
  return { ...values } as NodeJS.ProcessEnv;
}

describe("hpc quota: upstream defaults", () => {
  it("is exactly 1 machine / 1 core / 16 GB", () => {
    assert.deepEqual({ ...DEFAULT_HPC_QUOTA }, { maxMachines: 1, maxCpuCoresPerMachine: 1, maxMemoryGbPerMachine: 16 });
    assert.deepEqual(resolveHpcQuota(envOf({})), {
      maxMachines: 1,
      maxCpuCoresPerMachine: 1,
      maxMemoryGbPerMachine: 16,
    });
  });

  it("honours an explicit override", () => {
    const quota = resolveHpcQuota(
      envOf({ HPC_QUOTA_MAX_MACHINES: "2", HPC_QUOTA_CORES_PER_MACHINE: "8", HPC_QUOTA_MEMORY_GB: "64" }),
    );
    assert.deepEqual(quota, { maxMachines: 2, maxCpuCoresPerMachine: 8, maxMemoryGbPerMachine: 64 });
  });

  it("treats a nonsense override as unset rather than as unlimited", () => {
    for (const bad of ["0", "-4", "abc", "  "]) {
      const quota = resolveHpcQuota(
        envOf({ HPC_QUOTA_MAX_MACHINES: bad, HPC_QUOTA_CORES_PER_MACHINE: bad, HPC_QUOTA_MEMORY_GB: bad }),
      );
      assert.deepEqual(quota, { ...DEFAULT_HPC_QUOTA }, `值 ${JSON.stringify(bad)} 应回落到默认`);
    }
  });
});

describe("hpc quota: admission", () => {
  const quota: HpcQuota = { maxMachines: 1, maxCpuCoresPerMachine: 1, maxMemoryGbPerMachine: 16 };

  it("admits a job that exactly fills the quota", () => {
    const result = checkQuota({ demand: { cpus: 1, memMb: 16 * GB }, running: [], quota });
    assert.equal(result.ok, true);
    if (result.ok) assert.deepEqual(result.usage, { machinesUsed: 1, coresUsed: 1, memoryGbUsed: 16 });
  });

  it("refuses a second concurrent core", () => {
    const result = checkQuota({ demand: { cpus: 1, memMb: GB }, running: [], quota });
    assert.equal(result.ok, true);
    const second = checkQuota({ demand: { cpus: 1, memMb: GB }, running: [{ cpus: 1, memMb: GB }], quota });
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.refusal.code, "quota_cpu_cores");
      assert.equal(second.refusal.limit, 1);
      assert.equal(second.refusal.requested, 2);
      assert.match(second.refusal.message, /CPU 核数超限/);
    }
  });

  it("refuses memory one megabyte over the limit", () => {
    const result = checkQuota({ demand: { cpus: 1, memMb: 16 * GB + 1 }, running: [], quota });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.refusal.code, "quota_memory");
  });

  it("refuses a multi-node job on a single-machine quota", () => {
    const result = checkQuota({ demand: { machines: 2, cpus: 1, memMb: GB }, running: [], quota });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.refusal.code, "quota_machines");
      assert.equal(result.refusal.limit, 1);
      assert.equal(result.refusal.requested, 2);
    }
  });

  it("blames the core limit, not the machine count, for a second concurrent job", () => {
    // At 1 machine / 1 core the second job is refused either way; the message must be
    // the one a user can act on ("你已经用掉 1 核"), so cores are checked first.
    const result = checkQuota({ demand: { cpus: 1, memMb: GB }, running: [{ cpus: 1, memMb: GB }], quota });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.refusal.code, "quota_cpu_cores");
  });

  it("refuses a GPU tool on an account that holds no accelerator at all", () => {
    // The accelerator gate itself is the route layer's 403 (`gpu_access`); the quota
    // layer only sees resources. A zero-machine quota is the resource-side equivalent.
    const zeroMachines: HpcQuota = { maxMachines: 0, maxCpuCoresPerMachine: 1, maxMemoryGbPerMachine: 16 };
    const result = checkQuota({ demand: { cpus: 1, memMb: GB, accelerator: "gpu" }, running: [], quota: zeroMachines });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.refusal.code, "quota_machines");
  });

  it("measures usage from every running demand, rounded once", () => {
    const usage = measureQuota([
      { cpus: 1, memMb: 512 },
      { cpus: 2, memMb: 1024, machines: 2 },
    ]);
    assert.deepEqual(usage, { machinesUsed: 3, coresUsed: 3, memoryGbUsed: 1.5 });
  });

  it("builds the /hpc-limits payload with snake_case quota keys", () => {
    const payload = hpcLimitsPayload({
      entitlement: { gpuAccess: true, hpcPipelineAccess: false, quota },
      running: [{ cpus: 1, memMb: 2 * GB }],
    });
    assert.deepEqual(payload.quota, {
      max_machines: 1,
      max_cpu_cores_per_machine: 1,
      max_memory_gb_per_machine: 16,
    });
    assert.equal(payload.usage.cores_used, 1);
    assert.equal(payload.gpu_access, true);
    assert.equal(payload.hpc_pipeline_access, false);
  });
});

describe("hpc entitlement: the two account switches", () => {
  it("grants both switches outside production", () => {
    const ent = resolveHpcEntitlement({ userId: "user_1", env: envOf({ NODE_ENV: "test" }) });
    assert.equal(ent.gpuAccess, true);
    assert.equal(ent.hpcPipelineAccess, true);
  });

  it("denies both switches in production unless an allowlist names the user", () => {
    const closed = resolveHpcEntitlement({ userId: "user_1", env: envOf({ NODE_ENV: "production" }) });
    assert.equal(closed.gpuAccess, false);
    assert.equal(closed.hpcPipelineAccess, false);

    const listed = resolveHpcEntitlement({
      userId: "user_1",
      env: envOf({
        NODE_ENV: "production",
        HPC_GPU_ACCESS: "allowlist",
        HPC_GPU_ACCESS_USERS: "user_1, user_2",
      }),
    });
    assert.equal(listed.gpuAccess, true);
    // Resolved independently: GPU access alone must not unlock pipelines.
    assert.equal(listed.hpcPipelineAccess, false);
  });

  it("keeps the two switches independently overridable", () => {
    const ent = resolveHpcEntitlement({
      userId: "user_9",
      env: envOf({ NODE_ENV: "production", HPC_GPU_ACCESS: "off", HPC_PIPELINE_ACCESS: "all" }),
    });
    assert.equal(ent.gpuAccess, false);
    assert.equal(ent.hpcPipelineAccess, true);
  });

  it("prefers a database reader when one is supplied, including `false`", () => {
    const ent = resolveHpcEntitlement({
      userId: "user_1",
      env: envOf({ NODE_ENV: "test", HPC_GPU_ACCESS: "all" }),
      readSwitch: (userId, name) => (name === "gpuAccess" ? false : undefined),
    });
    assert.equal(ent.gpuAccess, false, "DB 明确的 false 必须压过 env 的 all");
    assert.equal(ent.hpcPipelineAccess, true);
  });

  it("falls back to env when the reader throws", () => {
    const ent = resolveHpcEntitlement({
      userId: "user_1",
      env: envOf({ NODE_ENV: "test" }),
      readSwitch: () => {
        throw new Error("db down");
      },
    });
    assert.equal(ent.gpuAccess, true);
  });

  it("an empty user id never matches an allowlist", () => {
    assert.equal(resolveSwitch({ mode: "allowlist", userId: "", allowlist: new Set([""]) }), false);
    assert.equal(resolveSwitch({ mode: "off", userId: "user_1", allowlist: new Set(["user_1"]) }), false);
    assert.equal(resolveSwitch({ mode: "all", userId: "user_1", allowlist: new Set() }), true);
  });
});
