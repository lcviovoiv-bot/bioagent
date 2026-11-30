/**
 * Runtime capability resolution — what this deployment can actually do.
 *
 * The problem this replaces: capability reporting was a hard-coded fail-closed
 * constant, so a deployment with a working GPU backend still advertised "no GPU"
 * and a deployment with none still offered the button. INV-05 §4.6 wants the two
 * upstream account booleans (`gpu_access`, `hpc_pipeline_access`) to gate the UI,
 * but a boolean that no backend can honour is a lie in the other direction.
 *
 * So there are two independent axes and this module keeps them apart:
 *
 *   entitlement (per account)   — `quota.ts`, resolved from the account switches.
 *   capability  (per deployment) — this module, resolved from what is configured
 *                                  and, when a probe is supplied, from what answered.
 *
 * The answer is *derived*: a GPU is available only when a backend is configured
 * AND (if a probe is given) that backend reported at least one device. Nothing here
 * reads a constant `false`.
 */

import {
  hpcCatalogCounts,
  reachableHpcTools,
  type HpcToolReachability,
} from "@/lib/hpc/tool-catalog";
import { resolveHpcQuota, type HpcQuota } from "@/lib/hpc/quota";

/**
 * Execution backends the scheduler can target. Kept in lockstep with
 * `services/hpc-scheduler/src/backends/index.ts` — a backend that exists there and
 * not here is invisible to the capability endpoint, which is why the test asserts
 * the two lists are equal.
 */
export const HPC_BACKENDS = [
  "mock",
  "docker-gpu",
  "k8s-gpu",
  "modal",
  "elastic-cloud-gpu",
] as const;

export type HpcBackendId = (typeof HPC_BACKENDS)[number];

export type BackendCapability = {
  id: HpcBackendId;
  /** Credentials/endpoint present in this environment. */
  configured: boolean;
  /** Probe said it answers. `null` = not probed. */
  healthy: boolean | null;
  /** GPU devices the probe saw; `null` = not probed. */
  gpu_devices: number | null;
};

/**
 * Optional live probe. Injected so this module stays pure and so the route can pass
 * cheap, already-known facts (device count from the container runtime, nextflow
 * version from a cached health check) instead of shelling out per request.
 */
export type CapabilityProbe = {
  gpuDevices?: number | null;
  backendHealth?: Partial<Record<HpcBackendId, boolean>>;
  nextflowVersion?: string | null;
  /** Revision the pipeline catalog is pinned to actually resolves on disk. */
  nfCoreResolvable?: boolean | null;
};

export type HpcCapabilities = {
  generated_at: string;
  backend: {
    /** Selected backend id, or null when none is configured. */
    selected: HpcBackendId | null;
    candidates: BackendCapability[];
  };
  gpu: {
    available: boolean;
    devices: number | null;
    reason: string;
  };
  hpc: {
    /** Whether the pipeline surface can actually run (backend + nextflow resolved). */
    pipelines_available: boolean;
    nextflow_version: string | null;
    reason: string;
  };
  tools: {
    total: number;
    reachable: number;
    by_availability: Record<"ga" | "dev" | "dev_and_prod", number>;
    by_accelerator: Record<"gpu" | "cpu" | "either", number>;
  };
  quota: HpcQuota;
};

const BACKEND_ENV_HINTS: Record<HpcBackendId, string[]> = {
  mock: [],
  "docker-gpu": ["HPC_DOCKER_HOST"],
  "k8s-gpu": ["HPC_K8S_CONTEXT", "KUBECONFIG"],
  modal: ["MODAL_TOKEN_ID"],
  "elastic-cloud-gpu": ["HPC_CLOUD_GPU_ENDPOINT"],
};

function backendConfigured(id: HpcBackendId, env: NodeJS.ProcessEnv): boolean {
  // `mock` is always available: it is the acceptance mode, never a production default.
  if (id === "mock") return true;
  return BACKEND_ENV_HINTS[id].some((key) => Boolean((env[key] || "").trim()));
}

/** Backend the scheduler will use: explicit env wins, else the first configured one. */
export function selectedBackend(
  env: NodeJS.ProcessEnv = process.env,
): HpcBackendId | null {
  const explicit = (env.HPC_GPU_BACKEND || "").trim() as HpcBackendId;
  if (explicit && (HPC_BACKENDS as readonly string[]).includes(explicit)) {
    return explicit;
  }
  // Deterministic order: prefer real GPU backends over mock, so a deployment that
  // configured docker never silently lands on mock.
  for (const id of HPC_BACKENDS) {
    if (id === "mock") continue;
    if (backendConfigured(id, env)) return id;
  }
  return null;
}

export function probeCapabilities(input: {
  env?: NodeJS.ProcessEnv;
  probe?: CapabilityProbe;
  reach: HpcToolReachability;
  now?: Date;
}): HpcCapabilities {
  const env = input.env ?? process.env;
  const probe = input.probe ?? {};
  const selected = selectedBackend(env);

  const candidates: BackendCapability[] = HPC_BACKENDS.map((id) => ({
    id,
    configured: backendConfigured(id, env),
    healthy: probe.backendHealth?.[id] ?? null,
    gpu_devices: id === selected ? (probe.gpuDevices ?? null) : null,
  }));

  const devices = selected === "mock" ? (probe.gpuDevices ?? 0) : (probe.gpuDevices ?? null);
  const gpuAvailable =
    selected !== null &&
    selected !== "mock" &&
    (typeof devices === "number" ? devices > 0 : true) &&
    probe.backendHealth?.[selected] !== false;

  const gpuReason = (() => {
    if (selected === null) return "未配置任何 GPU 执行后端（HPC_GPU_BACKEND / HPC_DOCKER_HOST / KUBECONFIG / MODAL_TOKEN_ID）";
    if (selected === "mock") return "当前是 mock 验收模式，没有真实 GPU";
    if (probe.backendHealth?.[selected] === false) return `后端 ${selected} 探活失败`;
    if (typeof devices === "number" && devices <= 0) return `后端 ${selected} 报告 0 块 GPU`;
    return `后端 ${selected}${typeof devices === "number" ? `，${devices} 块 GPU` : ""}`;
  })();

  const nextflowVersion = probe.nextflowVersion ?? (env.NEXTFLOW_BIN ? "unknown" : null);
  // nf-core runs on CPU too, so a pipeline does not need a *GPU* — it needs an
  // execution backend that is not the mock and a resolvable Nextflow. Mock mode is
  // an acceptance mode, never a promise that pipelines can run.
  const pipelinesAvailable =
    selected !== null &&
    selected !== "mock" &&
    nextflowVersion !== null &&
    probe.nfCoreResolvable !== false;
  const pipelineReason = pipelinesAvailable
    ? `Nextflow ${nextflowVersion ?? "已配置"}，pipeline catalog 可解析`
    : nextflowVersion === null
      ? "未找到 Nextflow（NEXTFLOW_BIN 未设置）"
      : selected === "mock" || selected === null
        ? "没有可用的执行后端"
        : "pipeline catalog 无法解析到锁定 revision";

  const counts = hpcCatalogCounts();
  const reachable = reachableHpcTools(input.reach);
  const acceleratorCounts: Record<"gpu" | "cpu" | "either", number> = { gpu: 0, cpu: 0, either: 0 };
  for (const tool of reachable) acceleratorCounts[tool.accelerator] += 1;

  return {
    generated_at: (input.now ?? new Date()).toISOString(),
    backend: { selected, candidates },
    gpu: { available: gpuAvailable, devices, reason: gpuReason },
    hpc: { pipelines_available: pipelinesAvailable, nextflow_version: nextflowVersion, reason: pipelineReason },
    tools: {
      total: counts.total,
      reachable: reachable.length,
      by_availability: counts.byAvailability,
      by_accelerator: acceleratorCounts,
    },
    quota: resolveHpcQuota(env),
  };
}
