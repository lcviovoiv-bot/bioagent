import type { AdapterStatus, HpcAdapter, SubmitRequest } from "@/lib/hpc/types";

/**
 * CI stand-in for the Tianhe approve path.
 * Select with HPC_ADAPTER=tianhe-stub. It does not open SSH and does not
 * invent a live yh- cluster id. The real tianhe-yh adapter still refuses
 * to submit unless the HIS gateway is actually up.
 */
export class TianheStubAdapter implements HpcAdapter {
  name = "tianhe-stub" as const;

  async submit(req: SubmitRequest) {
    return { externalId: `yh-stub-${req.jobId}`, commandDigest: undefined };
  }

  async status(externalId: string): Promise<AdapterStatus> {
    return {
      externalId,
      status: "completed",
      elapsedSec: 2,
      logTail: "[tianhe-stub] completed without a login node\n",
    };
  }

  async cancel() {
    /* no remote job */
  }
}

export const tianheStubAdapter = new TianheStubAdapter();
