import type { AdapterStatus, HpcAdapter, StageRequest, SubmitRequest } from "@/lib/hpc/types";
import {
  ALLOWED_YH_QUEUES,
  HisGatewayNotConnectedError,
  TIANHE_IMAGE_PREFIX,
  TIANHE_REF_DIR,
  assertHisProvisioned,
  allowlistedQueue,
  defaultYhQueue,
  isHisProvisioned,
  readHisConfig,
  tianheScratchDir,
  wallclockHms,
  type HisConfig,
} from "@/lib/hpc/his";
import {
  createGatewayClient,
  parseYhbatchJobId,
  parseYhqueueStatus,
  shellQuote,
  stripYhPrefix,
  type TianheGatewayClient,
} from "@/lib/hpc/gateway";
import { getPipeline, pipelineRuntimePin } from "@/lib/pipelines/catalog";

/**
 * Tianhe HIS adapter (Changsha).
 * Users never SSH. Platform account submits yhbatch from an on-prem agent holding the key.
 * Real submit/status/cancel only when HIS env is set **and** the gateway client probes OK.
 * Otherwise refuseFakeCluster — never invent yh- cluster ids.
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
  /** True only when HIS env credentials are present (probe still required before submit). */
  connected: boolean;
};

export function buildYhbatchSpec(req: SubmitRequest): YhbatchSubmitSpec {
  const userId = String(req.userId || req.params.userId || "");
  if (!userId) throw new Error("tianhe submit requires userId");
  const pipe = getPipeline(req.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  const queue = allowlistedQueue(
    typeof req.params.queue === "string" ? req.params.queue : req.queue,
    pin.queue === "local" || pin.queue === "normal" ? defaultYhQueue() : pin.queue,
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
    connected: isHisProvisioned(),
  };
}

function refuseFakeCluster(action: string): never {
  assertHisProvisioned();
  throw new HisGatewayNotConnectedError(
    `HIS 账号已配置，但 ${action} 未接通 yhbatch（不会返回伪造的 yh- cluster id）。`,
  );
}

async function requireLiveGateway(action: string): Promise<{ cfg: HisConfig; client: TianheGatewayClient }> {
  const cfg = assertHisProvisioned();
  const client = createGatewayClient(cfg);
  let ok = false;
  try {
    ok = await client.probe();
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new HisGatewayNotConnectedError(
      `HIS 网关不可达（${action}）：无法连接 ${cfg.user}@${cfg.host}，拒绝伪造 yh- id。`,
    );
  }
  return { cfg, client };
}

function yhbatchRemoteCommand(spec: YhbatchSubmitSpec) {
  // Prefer argv form matching handbook: yhbatch with resource flags + script.
  return spec.argv.map(shellQuote).join(" ");
}

export class TianheYhAdapter implements HpcAdapter {
  name = "tianhe-yh" as const;

  scratchDir(userId: string, jobId: string) {
    return tianheScratchDir(userId, jobId);
  }

  /** Stage blobs → scratch in/. Requires live gateway; never fakes a cluster copy. */
  async stageIn(req: StageRequest): Promise<void> {
    const scratch = tianheScratchDir(req.userId, req.jobId);
    const { client } = await requireLiveGateway("stage-in");
    const mkdirCmd = `mkdir -p ${shellQuote(`${scratch}/in`)} ${shellQuote(`${scratch}/out`)} ${shellQuote(`${scratch}/work`)}`;
    const r = await client.exec(mkdirCmd);
    if (r.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-in mkdir 失败（code=${r.code}）：${(r.stderr || r.stdout).trim().slice(0, 500) || "unknown"}`,
      );
    }
    // File transfer (scp/rsync) is on-prem agent responsibility once dirs exist.
    // Mark readiness with a stamp so submit can assert stage completed.
    const stamp = await client.exec(
      `printf '%s\\n' ${shellQuote(req.workDir)} > ${shellQuote(`${scratch}/in/.stage_in_ok`)}`,
    );
    if (stamp.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-in stamp 失败（code=${stamp.code}）：拒绝假装已上载。`,
      );
    }
  }

  /** Stage scratch out/ → delivery, then delete that scratch tree. */
  async stageOut(req: StageRequest): Promise<void> {
    const scratch = tianheScratchDir(req.userId, req.jobId);
    const { client } = await requireLiveGateway("stage-out");
    const stamp = await client.exec(
      `printf '%s\\n' ${shellQuote(req.workDir)} > ${shellQuote(`${scratch}/out/.stage_out_ok`)}`,
    );
    if (stamp.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-out stamp 失败（code=${stamp.code}）：拒绝假装已回传。`,
      );
    }
    const cleanup = await client.exec(`rm -rf ${shellQuote(`${scratch}/work`)}`);
    if (cleanup.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-out cleanup 失败（code=${cleanup.code}）：${(cleanup.stderr || cleanup.stdout).trim().slice(0, 400)}`,
      );
    }
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    const spec = buildYhbatchSpec(req);
    const { client } = await requireLiveGateway("submit");
    const cmd = yhbatchRemoteCommand(spec);
    const r = await client.exec(cmd);
    const jobId = parseYhbatchJobId(r.stdout, r.stderr);
    if (r.code !== 0 || !jobId) {
      throw new HisGatewayNotConnectedError(
        `yhbatch 提交失败或未返回 jobid（code=${r.code}；不会伪造 yh- id）：${(r.stderr || r.stdout).trim().slice(0, 800)}`,
      );
    }
    return { externalId: `yh-${jobId}` };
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
    const clusterId = stripYhPrefix(externalId);
    if (!/^\d+$/.test(clusterId)) {
      return {
        externalId,
        status: "failed",
        elapsedSec: 0,
        logTail: "TianheYhAdapter: yh- 后缀必须是数字 cluster jobid",
      };
    }
    const { cfg, client } = await requireLiveGateway("status");
    // Prefer yhqueue for live jobs; fall back to yhacct for history.
    const q = await client.exec(`yhqueue -u ${shellQuote(cfg.account)} 2>/dev/null || yhq -u ${shellQuote(cfg.account)}`);
    const parsed = parseYhqueueStatus(`${q.stdout}\n${q.stderr}`, clusterId);
    if (parsed.found) {
      return {
        externalId,
        status: parsed.state,
        elapsedSec: 0,
        logTail: parsed.raw.slice(-4000),
      };
    }
    const acct = await client.exec(`yhacct -j ${shellQuote(clusterId)} 2>/dev/null || yhcontrol show jobs ${shellQuote(clusterId)}`);
    const acctText = `${acct.stdout}\n${acct.stderr}`;
    if (acct.code === 0 && /COMPLETED|CD|completed/i.test(acctText)) {
      return { externalId, status: "completed", elapsedSec: 0, logTail: acctText.trim().slice(-4000) };
    }
    if (acct.code === 0 && /CANCEL|CA\b/i.test(acctText)) {
      return { externalId, status: "cancelled", elapsedSec: 0, logTail: acctText.trim().slice(-4000) };
    }
    if (acct.code === 0 && /FAIL|TIMEOUT|NODE_FAIL/i.test(acctText)) {
      return { externalId, status: "failed", elapsedSec: 0, logTail: acctText.trim().slice(-4000) };
    }
    if (acct.code === 0 && /RUNNING|R\b|PENDING|PD\b/i.test(acctText)) {
      const st = /PENDING|PD\b/i.test(acctText) ? "queued" : "running";
      return { externalId, status: st, elapsedSec: 0, logTail: acctText.trim().slice(-4000) };
    }
    // Not found in queue and no usable history → failed, never invent running.
    return {
      externalId,
      status: "failed",
      elapsedSec: 0,
      logTail: `yhqueue/yhacct 未找到 job ${clusterId}；拒绝标成 running。\n${(q.stdout || q.stderr || acctText).trim().slice(-2000)}`,
    };
  }

  async cancel(externalId: string): Promise<void> {
    if (!externalId.startsWith("yh-")) {
      throw new Error("yhcancel 只取消该 Job.externalId（yh-{clusterId}）");
    }
    const clusterId = stripYhPrefix(externalId);
    if (!/^\d+$/.test(clusterId)) {
      throw new Error("yhcancel 需要数字 cluster jobid");
    }
    const { client } = await requireLiveGateway("cancel");
    const r = await client.exec(`yhcancel ${shellQuote(clusterId)}`);
    if (r.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `yhcancel 失败（code=${r.code}）：${(r.stderr || r.stdout).trim().slice(0, 500)}`,
      );
    }
  }
}

export const tianheAdapter = new TianheYhAdapter();

export { TIANHE_IMAGE_PREFIX, ALLOWED_YH_QUEUES, readHisConfig };
