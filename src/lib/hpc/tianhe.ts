import type { AdapterStatus, HpcAdapter, StageRequest, SubmitRequest } from "@/lib/hpc/types";
import {
  ALLOWED_YH_QUEUES,
  HisGatewayNotConnectedError,
  TIANHE_IMAGE_PREFIX,
  TIANHE_REF_DIR,
  assertHisProvisioned,
  allowlistedQueue,
  tianheScratchDir,
  wallclockHms,
} from "@/lib/hpc/his";
import { getPipeline, pipelineRuntimePin } from "@/lib/pipelines/catalog";

/**
 * Reserved Tianhe HIS adapter.
 * Users never SSH. Platform account would submit yhbatch from the Changsha gateway.
 * Methods are wired to Job.externalId + plan resources + scratch/SIF pins.
 * They do **not** invent a cluster id or mark a job as running on the supercomputer.
 */
export type YhbatchSubmitSpec = {
  adapter: "tianhe-yh";
  jobName: string;
  userId: string;
  jobId: string;
  pipelineId: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  timeHms: string;
  queue: string;
  scratch: string;
  scratchIn: string;
  scratchOut: string;
  scratchWork: string;
  sifPath: string;
  moduleName: string;
  imageVersion: string;
  refDir: string;
  containall: true;
  script: string;
  argv: string[];
  externalIdPrefix: "yh-";
  connected: false;
};

export function buildYhbatchSpec(req: SubmitRequest): YhbatchSubmitSpec {
  const userId = String(req.userId || req.params.userId || "");
  if (!userId) throw new Error("tianhe submit requires userId");
  const pipe = getPipeline(req.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  const queue = allowlistedQueue(
    typeof req.params.queue === "string" ? req.params.queue : req.queue,
    pin.queue,
  );
  const scratch = tianheScratchDir(userId, req.jobId);
  const jobName = `zs-${userId}-${req.jobId}`;
  const script = pin.script;
  const argv = [
    "yhbatch",
    "-N",
    "1",
    "-n",
    String(Math.max(1, req.cpus)),
    "-p",
    queue,
    "--job-name",
    jobName,
    script,
    req.jobId,
    userId,
  ];
  return {
    adapter: "tianhe-yh",
    jobName,
    userId,
    jobId: req.jobId,
    pipelineId: req.pipelineId,
    cpus: Math.max(1, req.cpus),
    memMb: req.memMb,
    timeSec: req.timeSec,
    timeHms: wallclockHms(req.timeSec),
    queue,
    scratch,
    scratchIn: `${scratch}/in`,
    scratchOut: `${scratch}/out`,
    scratchWork: `${scratch}/work`,
    sifPath: pin.sifPath,
    moduleName: pin.moduleName,
    imageVersion: pin.imageVersion,
    refDir: TIANHE_REF_DIR,
    containall: true,
    script,
    argv,
    externalIdPrefix: "yh-",
    connected: false,
  };
}

function refuseFakeCluster(action: string): never {
  assertHisProvisioned();
  throw new HisGatewayNotConnectedError(
    `HIS 账号已配置，但 ${action} 未接通 yhbatch（不会返回伪造的 yh- cluster id）。`,
  );
}

export class TianheYhAdapter implements HpcAdapter {
  name = "tianhe-yh" as const;

  scratchDir(userId: string, jobId: string) {
    return tianheScratchDir(userId, jobId);
  }

  /** Stage blobs → scratch in/. Never runs without HIS env; never fakes a copy on the cluster. */
  async stageIn(req: StageRequest): Promise<void> {
    const scratch = tianheScratchDir(req.userId, req.jobId);
    void scratch;
    refuseFakeCluster("stage-in");
  }

  /** Stage scratch out/ → delivery, then delete that scratch tree. */
  async stageOut(req: StageRequest): Promise<void> {
    const scratch = tianheScratchDir(req.userId, req.jobId);
    void scratch;
    refuseFakeCluster("stage-out");
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    const spec = buildYhbatchSpec(req);
    void spec;
    refuseFakeCluster("submit");
  }

  async status(externalId: string): Promise<AdapterStatus> {
    if (!externalId.startsWith("yh-")) {
      return {
        externalId,
        status: "failed",
        elapsedSec: 0,
        logTail: "TianheYhAdapter: externalId 必须是 yh-{clusterId}，拒绝把本地/mock id 当成超算作业",
      };
    }
    refuseFakeCluster("status");
  }

  async cancel(externalId: string): Promise<void> {
    if (!externalId.startsWith("yh-")) {
      throw new Error("yhcancel 只取消该 Job.externalId（yh-{clusterId}）");
    }
    refuseFakeCluster("cancel");
  }
}

export const tianheAdapter = new TianheYhAdapter();

export { TIANHE_IMAGE_PREFIX, ALLOWED_YH_QUEUES };
