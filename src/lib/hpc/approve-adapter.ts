import { isHisProvisioned } from "@/lib/hpc/his";
import {
  ProductionComputeError,
  hasTianheRunTask,
  isInProcessPublicApi,
  isTianheFastqScript,
  productionClusterBlocker,
  productionOffHostCompute,
} from "@/lib/hpc/prod-offhost";
import type { AdapterName } from "@/lib/hpc/types";
import { getPipeline } from "@/lib/pipelines/catalog";
import { isGpuWeightSku, localProcessCanHoldCuda, readTianheGpuQueue } from "@/lib/pipelines/real/gpu-weight-ids";

export { ProductionComputeError };

const ADAPTERS: readonly AdapterName[] = ["mock", "local", "tianhe-yh", "tianhe-stub", "hpc-agent", "biogenius"];

function configuredAdapter(): AdapterName {
  const name = (process.env.HPC_ADAPTER || "local").trim();
  return (ADAPTERS as readonly string[]).includes(name) ? (name as AdapterName) : "local";
}

function agentPipelines(): Set<string> {
  return new Set(
    (process.env.BIOGENIUS_AGENT_PIPELINES || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

/**
 * Compute target for an approved plan.
 *
 * Complex tracks stay on the Python BioGenius gateway sidecar (`biogenius`).
 * Tianhe / YH HPC uses only the adapters already in this repo:
 * - `tianhe-yh` — SSH gateway, `yhbatch` via `src/lib/hpc/tianhe.ts`
 * - `hpc-agent` — pull agent that submits `yhbatch` on the login node
 *
 * `HPC_ADAPTER` selects which of those (or local/mock) receives the job.
 * When `HPC_ADAPTER=hpc-agent` and `BIOGENIUS_AGENT_PIPELINES` is non-empty,
 * only allowlisted pipelines use the pull agent; other cluster SKUs fall back
 * to `tianhe-yh` so they still reach Tianhe instead of sitting unclaimed.
 * This function does not open a new cluster API.
 */
export function resolveApproveAdapter(input: {
  pipelineId: string;
  chainOrchestration: boolean;
}): AdapterName {
  if (input.pipelineId === "biogenius-v1" || input.chainOrchestration) return "biogenius";
  const configured = configuredAdapter();
  // PubMed, UniProt/GEO/ClinVar, PDB/AlphaFold, and openFDA need the public
  // internet. Tianhe nodes do not have it, so production keeps these four on
  // the web host. This runs before the agent allowlist: an operator pin must
  // not send them to yhbatch. mock and tianhe-stub stay put so tests do not
  // open SSH.
  if (
    productionOffHostCompute() &&
    isInProcessPublicApi(input.pipelineId) &&
    configured !== "mock" &&
    configured !== "tianhe-stub"
  ) {
    return "local";
  }
  const allowlisted = agentPipelines();
  if (allowlisted.has(input.pipelineId)) return "hpc-agent";
  // The 1.9 GB Next.js process does not load CUDA. When a GPU partition and
  // the HIS gateway are configured, send these two SKUs to yhbatch instead of
  // running LigandMPNN or scGPT inside this process. mock / tianhe-stub stay
  // put so tests do not open SSH. ft_test is not a GPU queue.
  if (
    isGpuWeightSku(input.pipelineId) &&
    !localProcessCanHoldCuda() &&
    readTianheGpuQueue().queue &&
    isHisProvisioned() &&
    configured !== "mock" &&
    configured !== "tianhe-stub"
  ) {
    return "tianhe-yh";
  }
  // Production (or BIOGENIUS_FORCE_TIANHE=1) does not keep catalogued-local
  // analyses on the web host, except the four public-API SKUs handled above.
  // mock and tianhe-stub stay put so tests never open SSH.
  if (productionOffHostCompute() && configured !== "mock" && configured !== "tianhe-stub") {
    const blocked = productionClusterBlocker(input.pipelineId);
    if (blocked) throw new ProductionComputeError(blocked);
    if (hasTianheRunTask(input.pipelineId) || isTianheFastqScript(input.pipelineId)) {
      if (allowlisted.has(input.pipelineId)) return "hpc-agent";
      if (configured === "hpc-agent" && allowlisted.size === 0) return "hpc-agent";
      return "tianhe-yh";
    }
  }
  // A pipeline catalogued as requiresTianhe:"local" declares it never needs
  // the cluster; pinning the whole deployment to HPC_ADAPTER=tianhe-yh must
  // not drag those onto yhbatch (bulk-rnaseq-v1 counts runs shipped to the
  // FASTQ STAR script and failed). Only the real cluster adapters are
  // overridden: an explicit mock / local / tianhe-stub pin is a deliberate
  // operator or test choice and stays honored, so the settle suite can still
  // exercise every adapter end to end. Unknown pipelines keep the old behavior.
  try {
    if (
      (configured === "tianhe-yh" || configured === "hpc-agent") &&
      getPipeline(input.pipelineId).requiresTianhe === "local"
    ) {
      return "local";
    }
  } catch {
    /* unknown pipeline id: fall through to the configured adapter */
  }
  // Pull agent only runs pinned local scripts. With an explicit allowlist,
  // non-allowlisted cluster work must not queue on hpc-agent forever — send
  // it over the SSH path instead. Empty allowlist keeps the old "entire
  // deployment on hpc-agent" pin (claim still defaults to bulk-rnaseq-fastq-v1).
  if (configured === "hpc-agent" && allowlisted.size > 0) return "tianhe-yh";
  return configured;
}
