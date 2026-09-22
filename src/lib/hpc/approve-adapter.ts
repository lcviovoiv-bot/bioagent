import type { AdapterName } from "@/lib/hpc/types";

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
 * This function does not open a new cluster API.
 */
export function resolveApproveAdapter(input: {
  pipelineId: string;
  chainOrchestration: boolean;
}): AdapterName {
  if (input.pipelineId === "biogenius-v1" || input.chainOrchestration) return "biogenius";
  if (agentPipelines().has(input.pipelineId)) return "hpc-agent";
  return configuredAdapter();
}
