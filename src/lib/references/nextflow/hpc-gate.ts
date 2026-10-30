import { InputBindingError } from "@/lib/hpc/limits";

/**
 * Legacy HPC adapters do not consume an approved Nextflow bundle. Until that
 * execution path and a server-owned approval snapshot exist, reject explicit
 * Nextflow requests instead of validating bytes that will not be executed.
 */
export function assertLegacyHpcDoesNotSubmitNextflow(params: Record<string, unknown>): void {
  const engineKeys = ["engine", "executionEngine", "workflowEngine", "execution"] as const;
  const explicitNextflow = engineKeys.some((key) =>
    typeof params[key] === "string" && params[key].trim().toLowerCase() === "nextflow",
  );
  if (Object.hasOwn(params, "nextflowFiles") || explicitNextflow) {
    throw new InputBindingError(
      "普通 HPC 尚未支持已批准的 Nextflow 提交包，未提交计算。",
      "nextflow_hpc_submission_unsupported",
    );
  }
}
