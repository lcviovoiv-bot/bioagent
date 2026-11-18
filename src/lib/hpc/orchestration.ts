/** The Biomni Plan/Execute gateway was removed. Analysis runs on Biomni A1. */
export async function advanceBiomniOrchestration(_input: {
  jobId: string;
  userId: string;
  taskId: string;
  workDir: string;
  files: string[];
  confirmToken: string;
}): Promise<{ done: boolean; failed: boolean }> {
  throw new Error("biomni_gateway_removed");
}
