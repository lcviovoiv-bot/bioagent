import { resolveApproveAdapter } from "@/lib/hpc/approve-adapter";
process.env.HPC_ADAPTER = "tianhe-yh";
const cases = ["bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1", "enrichment-v1", "plot-agent-v1", "scrna-seq-v1"] as const;
for (const id of cases) {
  console.log(id.padEnd(24), "->", resolveApproveAdapter({ pipelineId: id, chainOrchestration: false }));
}
