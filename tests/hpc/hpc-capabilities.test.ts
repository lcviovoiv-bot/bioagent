/**
 * `GET /api/capabilities` — capability must be *derived*, never a constant.
 *
 * The bug this replaces: a hard-coded fail-closed `false` told a deployment with a
 * working GPU that it had none, while a deployment without one still offered the
 * button. So every case below asserts the reason string as well as the boolean —
 * "false because nothing is configured" and "false because the probe saw zero
 * devices" are different answers for a user staring at a grey button.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  HPC_BACKENDS,
  probeCapabilities,
  selectedBackend,
} from "../../src/lib/capabilities/runtime";
import { BACKEND_IDS } from "../../services/hpc-scheduler/src/types";

const reach = { environment: "development" as const, gpuAccess: true };
const env = (values: Record<string, string>): NodeJS.ProcessEnv => ({ ...values }) as NodeJS.ProcessEnv;

describe("capabilities: backend selection", () => {
  it("knows exactly the backends the scheduler implements", () => {
    assert.deepEqual([...HPC_BACKENDS], [...BACKEND_IDS]);
  });

  it("selects nothing when nothing is configured", () => {
    assert.equal(selectedBackend(env({})), null);
    // An unknown explicit value is ignored rather than trusted.
    assert.equal(selectedBackend(env({ HPC_GPU_BACKEND: "not-a-backend" })), null);
  });

  it("prefers a real backend over mock, and honours an explicit choice", () => {
    assert.equal(selectedBackend(env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" })), "docker-gpu");
    assert.equal(selectedBackend(env({ KUBECONFIG: "/tmp/kube" })), "k8s-gpu");
    assert.equal(selectedBackend(env({ MODAL_TOKEN_ID: "tok" })), "modal");
    assert.equal(selectedBackend(env({ HPC_CLOUD_GPU_ENDPOINT: "https://gpu.example" })), "elastic-cloud-gpu");
    assert.equal(
      selectedBackend(env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376", HPC_GPU_BACKEND: "k8s-gpu" })),
      "k8s-gpu",
    );
  });
});

describe("capabilities: derived GPU availability", () => {
  it("reports no GPU, with the reason, when nothing is configured", () => {
    const caps = probeCapabilities({ env: env({}), reach, now: new Date("2026-12-01T00:00:00.000Z") });
    assert.equal(caps.backend.selected, null);
    assert.equal(caps.gpu.available, false);
    assert.equal(caps.gpu.devices, null);
    assert.match(caps.gpu.reason, /未配置任何 GPU 执行后端/);
    assert.equal(caps.hpc.pipelines_available, false);
    assert.match(caps.hpc.reason, /Nextflow/);
    assert.equal(caps.generated_at, "2026-12-01T00:00:00.000Z");
  });

  it("mock mode is an acceptance mode, never a GPU claim", () => {
    const caps = probeCapabilities({ env: env({ HPC_GPU_BACKEND: "mock" }), reach, probe: { gpuDevices: 4 } });
    assert.equal(caps.backend.selected, "mock");
    assert.equal(caps.gpu.available, false);
    assert.match(caps.gpu.reason, /mock/);
    assert.equal(caps.hpc.pipelines_available, false);
  });

  it("is true for a configured docker backend that has not been probed", () => {
    const caps = probeCapabilities({ env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }), reach });
    assert.equal(caps.backend.selected, "docker-gpu");
    assert.equal(caps.gpu.available, true);
    assert.equal(caps.gpu.devices, null);
  });

  it("is false when the probe saw zero devices, and says so", () => {
    const caps = probeCapabilities({
      env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }),
      reach,
      probe: { gpuDevices: 0 },
    });
    assert.equal(caps.gpu.available, false);
    assert.equal(caps.gpu.devices, 0);
    assert.match(caps.gpu.reason, /0 块 GPU/);
  });

  it("is false when the backend fails its health check", () => {
    const caps = probeCapabilities({
      env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }),
      reach,
      probe: { gpuDevices: 8, backendHealth: { "docker-gpu": false } },
    });
    assert.equal(caps.gpu.available, false);
    assert.match(caps.gpu.reason, /探活失败/);
  });

  it("counts devices on the selected backend only", () => {
    const caps = probeCapabilities({
      env: env({ MODAL_TOKEN_ID: "tok" }),
      reach,
      probe: { gpuDevices: 2 },
    });
    const selected = caps.backend.candidates.filter((candidate) => candidate.id === "modal")[0];
    const other = caps.backend.candidates.filter((candidate) => candidate.id === "docker-gpu")[0];
    assert.equal(selected.gpu_devices, 2);
    assert.equal(other.gpu_devices, null);
  });
});

describe("capabilities: derived pipeline availability", () => {
  it("needs both a real backend and a resolvable Nextflow", () => {
    const backendOnly = probeCapabilities({ env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }), reach });
    assert.equal(backendOnly.hpc.pipelines_available, false);

    const both = probeCapabilities({
      env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }),
      reach,
      probe: { nextflowVersion: "24.10.0", nfCoreResolvable: true },
    });
    assert.equal(both.hpc.pipelines_available, true);
    assert.equal(both.hpc.nextflow_version, "24.10.0");
    assert.match(both.hpc.reason, /24\.10\.0/);
  });

  it("falls back to `unknown` when only NEXTFLOW_BIN is set", () => {
    const caps = probeCapabilities({
      env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376", NEXTFLOW_BIN: "/usr/local/bin/nextflow" }),
      reach,
    });
    assert.equal(caps.hpc.nextflow_version, "unknown");
    assert.equal(caps.hpc.pipelines_available, true);
  });

  it("refuses to promise pipelines when the pinned revision does not resolve", () => {
    const caps = probeCapabilities({
      env: env({ HPC_DOCKER_HOST: "tcp://gpu-1:2376" }),
      reach,
      probe: { nextflowVersion: "24.10.0", nfCoreResolvable: false },
    });
    assert.equal(caps.hpc.pipelines_available, false);
    assert.match(caps.hpc.reason, /revision/);
  });
});

describe("capabilities: tool counts", () => {
  it("reports the whole catalog and the reachable subset", () => {
    const all = probeCapabilities({ env: env({}), reach });
    assert.equal(all.tools.total, 66);
    assert.equal(all.tools.reachable, 66);
    assert.equal(
      all.tools.by_accelerator.gpu + all.tools.by_accelerator.cpu + all.tools.by_accelerator.either,
      66,
    );
    assert.deepEqual(all.tools.by_availability, { ga: 59, dev: 2, dev_and_prod: 5 });

    const productionNoGpu = probeCapabilities({
      env: env({}),
      reach: { environment: "production", gpuAccess: false },
    });
    assert.equal(productionNoGpu.tools.total, 66);
    assert.ok(productionNoGpu.tools.reachable < 66);
    assert.equal(productionNoGpu.tools.by_accelerator.gpu, 0);
  });

  it("echoes the quota it will actually enforce", () => {
    const caps = probeCapabilities({ env: env({ HPC_QUOTA_CORES_PER_MACHINE: "4" }), reach });
    assert.deepEqual(caps.quota, { maxMachines: 1, maxCpuCoresPerMachine: 4, maxMemoryGbPerMachine: 16 });
  });
});
