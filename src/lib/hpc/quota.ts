/**
 * HPC quota + account-level access switches.
 *
 * Evidence: INV-05 §1.7 — `chunks__7008` @76617 defines
 *   `{max_machines:1, max_cpu_cores_per_machine:1, max_memory_gb_per_machine:16}`
 * and the user object carries two booleans: `gpu_access` (drives the "GPU
 * available" badge) and `hpc_pipeline_access` (ANDed with the build flag
 * `useHpcPipelines` to unlock the pipeline surface). INV-05 §4.6 notes both are
 * account-level, not organisation-level — so the resolution below is per user.
 *
 * Where the booleans live here: `User` has no `gpuAccess` / `hpcPipelineAccess`
 * column in `prisma/schema.prisma` (that file is owned by another workstream and
 * is read-only for this one). The additive columns are drafted in
 * `prisma/migrations-draft/A10.prisma.snippet`; until that migration lands the
 * switches resolve from the environment, which is also what makes this module
 * unit-testable without a database. `resolveHpcEntitlement()` takes the switches
 * as an injectable seam (`readSwitch`) so the DB-backed reader can be dropped in
 * without touching any caller.
 */

/** Exactly the upstream defaults. Changing these silently re-prices every job. */
export const DEFAULT_HPC_QUOTA = Object.freeze({
  maxMachines: 1,
  maxCpuCoresPerMachine: 1,
  maxMemoryGbPerMachine: 16,
});

export type HpcQuota = {
  maxMachines: number;
  maxCpuCoresPerMachine: number;
  maxMemoryGbPerMachine: number;
};

export type HpcEntitlement = {
  /** `user.gpu_access` — gates GPU-class tools and the "GPU available" badge. */
  gpuAccess: boolean;
  /** `user.hpc_pipeline_access` — gates the `/hpc-pipelines` surface. */
  hpcPipelineAccess: boolean;
  quota: HpcQuota;
};

/**
 * Switch resolution modes.
 *
 * `all`     — every linked user has the switch (self-hosted / internal tenant).
 * `allowlist` — only ids listed in `HPC_GPU_ACCESS_USERS` /
 *               `HPC_PIPELINE_ACCESS_USERS`.
 * `off`     — nobody; the historical fail-closed behaviour.
 *
 * Production defaults to `allowlist` with an empty list (i.e. closed) so a
 * mis-deployed env cannot hand out GPU time; dev/test defaults to `all`.
 */
export type SwitchMode = "all" | "allowlist" | "off";

function parseMode(raw: string | undefined, fallback: SwitchMode): SwitchMode {
  const value = (raw || "").trim().toLowerCase();
  if (value === "all" || value === "allowlist" || value === "off") return value;
  return fallback;
}

function parseIdSet(raw: string | undefined): Set<string> {
  return new Set(
    (raw || "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function resolveSwitch(input: {
  mode: SwitchMode;
  userId: string;
  allowlist: Set<string>;
}): boolean {
  if (input.mode === "all") return true;
  if (input.mode === "off") return false;
  return input.userId ? input.allowlist.has(input.userId) : false;
}

/**
 * Account-level switches for one user.
 *
 * `gpuAccess` and `hpcPipelineAccess` are resolved independently: upstream uses
 * two separate booleans, and a tenant that runs CPU-only tools for everyone but
 * only lets paying accounts launch Nextflow DAGs needs them asymmetric.
 */
export function resolveHpcEntitlement(input: {
  userId: string;
  env?: NodeJS.ProcessEnv;
  /** Injected reader for the eventual DB columns. Return undefined to fall back. */
  readSwitch?: (userId: string, switchName: "gpuAccess" | "hpcPipelineAccess") => boolean | undefined;
}): HpcEntitlement {
  const env = input.env ?? process.env;
  const isProduction = (env.NODE_ENV || "").trim() === "production";
  const fallbackMode: SwitchMode = isProduction ? "allowlist" : "all";
  const gpuMode = parseMode(env.HPC_GPU_ACCESS, fallbackMode);
  const pipelineMode = parseMode(env.HPC_PIPELINE_ACCESS, fallbackMode);
  const gpuList = parseIdSet(env.HPC_GPU_ACCESS_USERS);
  const pipelineList = parseIdSet(env.HPC_PIPELINE_ACCESS_USERS);

  const fromDb = (name: "gpuAccess" | "hpcPipelineAccess"): boolean | undefined => {
    try {
      return input.readSwitch?.(input.userId, name);
    } catch {
      return undefined;
    }
  };

  const gpuFromDb = fromDb("gpuAccess");
  const pipelineFromDb = fromDb("hpcPipelineAccess");

  return {
    gpuAccess:
      typeof gpuFromDb === "boolean"
        ? gpuFromDb
        : resolveSwitch({ mode: gpuMode, userId: input.userId, allowlist: gpuList }),
    hpcPipelineAccess:
      typeof pipelineFromDb === "boolean"
        ? pipelineFromDb
        : resolveSwitch({ mode: pipelineMode, userId: input.userId, allowlist: pipelineList }),
    quota: resolveHpcQuota(env),
  };
}

/**
 * Quota override. `HPC_QUOTA_MAX_MACHINES` / `_CORES_PER_MACHINE` / `_MEMORY_GB`
 * exist so a paying tenant can be raised without a deploy-wide constant change;
 * unset (or invalid) means the upstream default, never "unlimited".
 */
export function resolveHpcQuota(env: NodeJS.ProcessEnv = process.env): HpcQuota {
  const num = (raw: string | undefined, fallback: number): number => {
    const n = Number((raw || "").trim());
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    maxMachines: num(env.HPC_QUOTA_MAX_MACHINES, DEFAULT_HPC_QUOTA.maxMachines),
    maxCpuCoresPerMachine: num(
      env.HPC_QUOTA_CORES_PER_MACHINE,
      DEFAULT_HPC_QUOTA.maxCpuCoresPerMachine,
    ),
    maxMemoryGbPerMachine: num(env.HPC_QUOTA_MEMORY_GB, DEFAULT_HPC_QUOTA.maxMemoryGbPerMachine),
  };
}

/** One admitted unit of work, as the metering sees it. */
export type QuotaDemand = {
  /** Logical machines the job needs. Cluster jobs are 1. */
  machines?: number;
  cpus: number;
  /** Memory in MiB — the unit `Job.memMb` uses. */
  memMb: number;
  /** GPU-class tools need an accelerator slot on an accelerator machine. */
  accelerator?: "gpu" | "cpu" | "either";
};

export type QuotaRefusal = {
  code: "quota_machines" | "quota_cpu_cores" | "quota_memory";
  message: string;
  limit: number;
  requested: number;
};

export type QuotaUsage = {
  machinesUsed: number;
  coresUsed: number;
  memoryGbUsed: number;
};

const MB_PER_GB = 1024;

/**
 * Admission check against a quota.
 *
 * `running` is the set of demands already holding quota. A demand that is itself
 * already counted (a re-check of the same job) should be passed in `exclude`
 * instead of being subtracted by the caller — callers get that wrong.
 */
export function checkQuota(input: {
  demand: QuotaDemand;
  running: QuotaDemand[];
  quota: HpcQuota;
}): { ok: true; usage: QuotaUsage } | { ok: false; refusal: QuotaRefusal; usage: QuotaUsage } {
  const machines = input.demand.machines ?? 1;
  const usage = measureQuota(input.running);
  const nextMachines = usage.machinesUsed + machines;
  const nextCores = usage.coresUsed + input.demand.cpus;
  const nextMemGb = usage.memoryGbUsed + input.demand.memMb / MB_PER_GB;

  // `quota_machines` is a bound on what *this job* asks for (a multi-node job on a
  // single-machine quota), not on the account total: at the upstream defaults
  // (1 machine / 1 core) a second concurrent job must be refused with the actionable
  // reason — "你已经用掉 1 核" — instead of "机器数超限", which the user cannot act on.
  if (machines > input.quota.maxMachines) {
    return {
      ok: false,
      usage,
      refusal: {
        code: "quota_machines",
        message: `本作业申请 ${machines} 台机器，超过上限 ${input.quota.maxMachines}`,
        limit: input.quota.maxMachines,
        requested: machines,
      },
    };
  }
  if (nextCores > input.quota.maxCpuCoresPerMachine) {
    return {
      ok: false,
      usage,
      refusal: {
        code: "quota_cpu_cores",
        message: `CPU 核数超限：已用 ${usage.coresUsed}，本作业再申请 ${input.demand.cpus}，每机上限 ${input.quota.maxCpuCoresPerMachine}`,
        limit: input.quota.maxCpuCoresPerMachine,
        requested: nextCores,
      },
    };
  }
  if (nextMemGb > input.quota.maxMemoryGbPerMachine) {
    return {
      ok: false,
      usage,
      refusal: {
        code: "quota_memory",
        message: `内存超限：已用 ${round1(usage.memoryGbUsed)}GB，本作业再申请 ${round1(
          input.demand.memMb / MB_PER_GB,
        )}GB，每机上限 ${input.quota.maxMemoryGbPerMachine}GB`,
        limit: input.quota.maxMemoryGbPerMachine,
        requested: round1(nextMemGb),
      },
    };
  }
  return {
    ok: true,
    usage: {
      machinesUsed: nextMachines,
      coresUsed: nextCores,
      memoryGbUsed: round1(nextMemGb),
    },
  };
}

export function measureQuota(running: QuotaDemand[]): QuotaUsage {
  let machines = 0;
  let cores = 0;
  let memMb = 0;
  for (const d of running) {
    machines += d.machines ?? 1;
    cores += d.cpus;
    memMb += d.memMb;
  }
  return {
    machinesUsed: machines,
    coresUsed: cores,
    memoryGbUsed: round1(memMb / MB_PER_GB),
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Wire shape for `GET /api/agent/[id]/hpc-limits`. */
export function hpcLimitsPayload(input: {
  entitlement: HpcEntitlement;
  running: QuotaDemand[];
}): {
  quota: { max_machines: number; max_cpu_cores_per_machine: number; max_memory_gb_per_machine: number };
  usage: { machines_used: number; cores_used: number; memory_gb_used: number };
  gpu_access: boolean;
  hpc_pipeline_access: boolean;
} {
  const usage = measureQuota(input.running);
  return {
    quota: {
      max_machines: input.entitlement.quota.maxMachines,
      max_cpu_cores_per_machine: input.entitlement.quota.maxCpuCoresPerMachine,
      max_memory_gb_per_machine: input.entitlement.quota.maxMemoryGbPerMachine,
    },
    usage: {
      machines_used: usage.machinesUsed,
      cores_used: usage.coresUsed,
      memory_gb_used: usage.memoryGbUsed,
    },
    gpu_access: input.entitlement.gpuAccess,
    hpc_pipeline_access: input.entitlement.hpcPipelineAccess,
  };
}
