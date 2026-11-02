import type { AdapterStatus, HpcAdapter, StageRequest, SubmitRequest } from "@/lib/hpc/types";
import {
  ALLOWED_YH_QUEUES,
  HisGatewayNotConnectedError,
  SchedulerBusyError,
  TIANHE_IMAGE_PREFIX,
  TIANHE_REF_DIR,
  assertHisProvisioned,
  allowlistedQueue,
  defaultYhQueue,
  isHisProvisioned,
  readHisConfig,
  tianheScratchDir,
  tianheScratchRoot,
  wallclockHms,
  type HisConfig,
} from "@/lib/hpc/his";
import {
  createGatewayClient,
  isQosSubmitRejection,
  mapYhqueueState,
  parseYhacctRows,
  parseYhbatchJobId,
  parseYhqueueStatus,
  shellQuote,
  stripYhPrefix,
  summarizeYhacct,
  type TianheGatewayClient,
} from "@/lib/hpc/gateway";
import { resolveGenome, tianheRefRoot, type GenomeChoice } from "@/lib/genomes/reference";
import { getPipeline, pipelineRuntimePin, requiredOutputsFor } from "@/lib/pipelines/catalog";
import { isGpuWeightSku, readTianheGpuQueue } from "@/lib/pipelines/real/gpu-weight-ids";
import { isTransientGatewayFailure } from "@/lib/hpc/gateway";
import { QOS_MAX_NODES, effectiveThreads } from "@/lib/hpc/parallelism";
import { createHash } from "crypto";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "fs/promises";
import { join, relative } from "path";

async function localFiles(root: string) {
  const files: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  try {
    await walk(root);
  } catch {
    // Missing/unreadable input dir is reported as "empty" so stage-in fails
    // with an explicit, actionable error instead of a raw ENOENT.
  }
  return files;
}

async function sha256Path(path: string) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

/** Upload a local tree and verify each file. Missing trees upload nothing. */
async function uploadVerified(client: TianheGatewayClient, localRoot: string, remoteRoot: string): Promise<number> {
  if (!client.upload) throw new HisGatewayNotConnectedError("HIS 客户端未实现文件上传，拒绝假装 stage-in 完成。");
  const files = await localFiles(localRoot);
  for (const file of files) {
    const rel = relative(localRoot, file).replace(/\\/g, "/");
    const remote = `${remoteRoot}/${rel}`;
    await client.exec(`mkdir -p ${shellQuote(remote.slice(0, remote.lastIndexOf("/")))}`);
    const copied = await client.upload(file, remote);
    if (copied.code !== 0) throw new HisGatewayNotConnectedError(`stage-in 上传失败：${rel}`);
    const expected = await sha256Path(file);
    const verified = await client.exec(`printf '%s  %s\\n' ${shellQuote(expected)} ${shellQuote(remote)} | sha256sum -c -`);
    if (verified.code !== 0) throw new HisGatewayNotConnectedError(`stage-in SHA-256 校验失败：${rel}`);
  }
  return files.length;
}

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
  /** Remote path of the locked-plan analysis program, when one was generated. */
  analysisScript?: string;
  /** Plan seed forwarded as ZS_SEED so the node uses the seed the plan showed. */
  seed?: number;
  /**
   * Node count the plan chose for germline calling (planHaplotypeCalling), forwarded as
   * ZS_HC_NODES so the cluster does not run its own, possibly different, estimate.
   */
  hcNodes?: number;
  species: string;
  genomeBuild: string;
  refRoot: string;
  genomeSource: GenomeChoice["source"];
  externalIdPrefix: "yh-";
  /** True only when HIS env credentials are present (probe still required before submit). */
  connected: boolean;
};

/** Node count from the plan's `scatter` block, or undefined when the plan did not decide one. */
function plannedHcNodes(scatter: unknown): number | undefined {
  const nodes = (scatter as { nodes?: unknown } | null | undefined)?.nodes;
  if (typeof nodes !== "number" || !Number.isInteger(nodes)) return undefined;
  return Math.max(1, Math.min(QOS_MAX_NODES, nodes));
}

export function buildYhbatchSpec(req: SubmitRequest): YhbatchSubmitSpec {
  const userId = String(req.userId || req.params.userId || "");
  if (!userId) throw new Error("tianhe submit requires userId");
  const pipe = getPipeline(req.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  const gpuQueue = isGpuWeightSku(req.pipelineId) ? readTianheGpuQueue() : null;
  if (gpuQueue && !gpuQueue.queue) {
    throw new Error(
      gpuQueue.error ||
        `${req.pipelineId} 不能在生产机进程里加载 CUDA，也没有 BIOGENIUS_TIANHE_GPU_QUEUE。不会改投 ft_test 或 mt_test。拒绝执行，不返回占位结果。`,
    );
  }
  const queue = gpuQueue?.queue
    ? gpuQueue.queue
    : allowlistedQueue(
        typeof req.params.queue === "string" ? req.params.queue : req.queue,
        pin.queue === "local" || pin.queue === "normal" ? defaultYhQueue() : pin.queue,
      );
  const scratch = tianheScratchDir(userId, req.jobId);
  const jobName = `zs-${userId}-${req.jobId}`;
  const script = pin.script;
  // One task asks for at most the thread count it can use efficiently (bwa gets
  // slower past 16 threads on a 64-core node); larger requests are scattered, not widened.
  const cpus = effectiveThreads(req.cpus, queue);
  const timeHms = wallclockHms(req.timeSec);
  // $1..$11 match run_task.sh / the FASTQ script. yhbatch does not reliably
  // export the submit environment, so the staged scratch must be positional
  // $7 — otherwise the node opens an empty directory and analysis.py exits
  // before it can write REPORT.md.
  // `-t` and `--mem` make the plan's confirmed wall time and memory real limits.
  // Without them the cluster default applied, so a 600 s plan could run for the
  // queue maximum and a memory-hungry job was never capped. `--export=ALL`
  // forwards the ZS_* prefixes below to the compute node.
  const argv = [
    "yhbatch",
    "-N",
    "1",
    "-n",
    String(cpus),
    "-p",
    queue,
    "-t",
    timeHms,
    "--mem",
    String(Math.max(1, Math.round(req.memMb))),
    "--export=ALL",
    "--job-name",
    jobName,
    script,
    req.jobId,
    userId,
  ];
  const analysisRel =
    typeof req.params.analysisScript === "string" ? req.params.analysisScript.replace(/^\/+/, "") : "";
  const analysisScript = analysisRel ? `${scratch}/${analysisRel}` : undefined;
  const fileNames = Array.isArray(req.params.files) ? req.params.files.map(String) : [];
  const genome = resolveGenome({
    species: req.params.species,
    genomeBuild: req.params.genomeBuild,
    speciesSource: req.params.speciesSource,
    projectName: typeof req.params.projectName === "string" ? req.params.projectName : "",
    fileNames,
    pipelineId: req.pipelineId,
  });
  argv.push(
    String(cpus),
    String(req.memMb),
    timeHms,
    queue,
    scratch,
    pin.sifPath,
    tianheRefRoot(),
    genome.species,
    genome.build,
  );
  if (gpuQueue?.queue) {
    const gres = (process.env.BIOGENIUS_TIANHE_GPU_GRES ?? "gpu:1").trim();
    if (gres && gres !== "0" && gres.toLowerCase() !== "none") {
      const at = argv.indexOf(script);
      if (at >= 0) argv.splice(at, 0, "--gres", gres);
    }
  }
  return {
    adapter: "tianhe-yh",
    jobName,
    userId,
    jobId: req.jobId,
    pipelineId: req.pipelineId,
    cpus,
    memMb: req.memMb,
    timeSec: req.timeSec,
    timeHms,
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
    analysisScript,
    seed:
      typeof req.params.analysisSeed === "number" && Number.isFinite(req.params.analysisSeed)
        ? req.params.analysisSeed
        : undefined,
    hcNodes: plannedHcNodes(req.params.scatter),
    species: genome.species,
    genomeBuild: genome.build,
    refRoot: tianheRefRoot(),
    genomeSource: genome.source,
    externalIdPrefix: "yh-",
    connected: isHisProvisioned(),
  };
}

/**
 * Where a job's `out/` is archived on the cluster before its scratch tree is
 * reclaimed. `stageOut` deletes `in/work/out` after a verified download, and
 * failed jobs never reach `stageOut` at all — without this archive a FAILED job
 * leaves nothing behind (`yh-6059114`, `yh-6058894`: scratch already gone, no
 * way to say why).
 */
function tianheLogArchiveDir(jobId: string): string {
  const j = jobId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${tianheScratchRoot()}/job-logs/${j}`;
}

/**
 * clusterId → "userId/jobId" index. `status()` only knows the cluster id, so
 * without this map it cannot find the scratch tree of a failed job.
 */
function jobIndexDir(): string {
  return `${tianheScratchRoot()}/job-logs/index`;
}

async function writeJobIndex(
  client: Pick<TianheGatewayClient, "exec">,
  clusterId: string,
  rel: string,
): Promise<void> {
  try {
    await client.exec(
      `mkdir -p ${shellQuote(jobIndexDir())} && printf '%s' ${shellQuote(rel)} > ${shellQuote(`${jobIndexDir()}/${clusterId}`)}`,
    );
  } catch {
    /* best-effort */
  }
}

async function readJobIndex(
  client: Pick<TianheGatewayClient, "exec">,
  clusterId: string,
): Promise<string> {
  try {
    const r = await client.exec(`cat ${shellQuote(`${jobIndexDir()}/${clusterId}`)} 2>/dev/null || true`);
    return (r.stdout || "").trim();
  } catch {
    return "";
  }
}

/** Best-effort copy of the scratch `out/` tree into the archive. Never throws. */
async function archiveJobOut(
  client: Pick<TianheGatewayClient, "exec">,
  scratch: string,
  jobId: string,
): Promise<void> {
  try {
    const dest = tianheLogArchiveDir(jobId);
    await client.exec(
      `mkdir -p ${shellQuote(dest)} && cp -r ${shellQuote(`${scratch}/out`)}/. ${shellQuote(dest)}/ 2>/dev/null || true`,
    );
  } catch {
    /* retention is best-effort: losing it must never fail the delivery */
  }
}

/** Tail of the archived task.log, so the platform shows why a job died. */
async function archivedLogTail(
  client: Pick<TianheGatewayClient, "exec">,
  jobId: string,
  lines = 40,
): Promise<string> {
  try {
    const r = await client.exec(`tail -n ${lines} ${shellQuote(`${tianheLogArchiveDir(jobId)}/task.log`)} 2>/dev/null || true`);
    return (r.stdout || "").trim();
  } catch {
    return "";
  }
}

/**
 * A failed job never reaches `stageOut`, so nothing would ever copy its logs
 * and the scratch tree is reclaimed by the scheduler. Archive `out/` on the
 * cluster (via the submit-time index) and return the tail of `task.log` so the
 * platform can show *why* it failed instead of just "FAILED".
 */
async function failedJobLogTail(
  client: Pick<TianheGatewayClient, "exec">,
  clusterId: string,
): Promise<string> {
  const rel = await readJobIndex(client, clusterId);
  if (!rel || rel.includes("/") === false) return "";
  const jobId = rel.split("/").pop() || "";
  await archiveJobOut(client, `${tianheScratchRoot()}/${rel}`, jobId);
  const tail = await archivedLogTail(client, jobId);
  return tail ? `\n--- 天河 task.log（已归档至 job-logs/${jobId}） ---\n${tail}` : "";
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

export function yhbatchRemoteCommand(spec: YhbatchSubmitSpec) {
  // Prefer argv form matching handbook: yhbatch with resource flags + script.
  // Species and the analysis program are env prefixes so $1 stays the job id
  // and $3 stays CPUs. genome.json staged under code/ is the copy the node
  // reads when yhbatch does not forward the environment.
  const cmd = spec.argv.map(shellQuote).join(" ");
  const prefixes: string[] = [];
  if (spec.analysisScript) prefixes.push(`ZS_ANALYSIS_SCRIPT=${shellQuote(spec.analysisScript)}`);
  if (spec.species) prefixes.push(`ZS_SPECIES=${shellQuote(spec.species)}`);
  if (spec.genomeBuild) prefixes.push(`ZS_GENOME_BUILD=${shellQuote(spec.genomeBuild)}`);
  if (spec.refRoot) prefixes.push(`ZS_REF_ROOT=${shellQuote(spec.refRoot)}`);
  if (spec.scratch) prefixes.push(`ZS_SCRATCH_DIR=${shellQuote(spec.scratch)}`);
  if (spec.pipelineId) prefixes.push(`ZS_PIPELINE_ID=${shellQuote(spec.pipelineId)}`);
  if (typeof spec.seed === "number") prefixes.push(`ZS_SEED=${spec.seed}`);
  if (typeof spec.hcNodes === "number") prefixes.push(`ZS_HC_NODES=${spec.hcNodes}`);
  if (!prefixes.length) return cmd;
  return `${prefixes.join(" ")} ${cmd}`;
}

/** SHA-256 of the exact submit command, recorded so a job can be tied to what ran. */
export function yhbatchCommandDigest(spec: YhbatchSubmitSpec): string {
  return createHash("sha256").update(yhbatchRemoteCommand(spec)).digest("hex");
}

/**
 * Scheduler already reported COMPLETED, and this retrieve found nothing on the
 * cluster and nothing required on disk. A dropped SSH link stays
 * HisGatewayNotConnectedError and keeps retrying. syncJob counts these and
 * fails the job closed after tianheEmptyArtifactPollLimit() polls.
 */
export class TianheEmptyArtifactsError extends Error {
  constructor(message = "超算 out/ 为空或无法生成 SHA-256 清单，且本地 out/ 没有必需产物。") {
    super(message);
    this.name = "TianheEmptyArtifactsError";
  }
}

/** Consecutive empty retrieves after COMPLETED before the job is failed closed. */
export const DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS = 3;

export function tianheEmptyArtifactPollLimit(): number {
  const raw = Number(process.env.TIANHE_EMPTY_ARTIFACT_POLLS ?? "");
  if (Number.isFinite(raw) && raw >= 1) return Math.min(100, Math.floor(raw));
  return DEFAULT_TIANHE_EMPTY_ARTIFACT_POLLS;
}

/** True when a previous stage-out already left the SKU's required files on disk. */
async function localOutputsSatisfied(workDir: string, pipelineId: string): Promise<boolean> {
  const required = requiredOutputsFor(pipelineId);
  if (!required.length) return false;
  for (const rel of required) {
    try {
      const info = await stat(join(workDir, "out", rel));
      if (!info.isFile() || info.size === 0) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** How long `submit` waits for a QOS slot before giving up with SchedulerBusyError. */
export function tianheQosRetryBudgetMs(): number {
  const raw = Number(process.env.TIANHE_QOS_RETRY_BUDGET_MS ?? "");
  if (Number.isFinite(raw) && raw >= 0) return raw;
  return 2 * 60 * 1000;
}

let qosSleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Test hook: replace the real wait between QOS retries. */
export function setTianheQosSleep(fn: ((ms: number) => Promise<void>) | null) {
  qosSleep = fn ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
}

function tianheQosSleep(ms: number) {
  return qosSleep(ms);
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
    const mkdirCmd = `mkdir -p ${shellQuote(`${scratch}/in`)} ${shellQuote(`${scratch}/out`)} ${shellQuote(`${scratch}/work`)} ${shellQuote(`${scratch}/code`)}`;
    const r = await client.exec(mkdirCmd);
    if (r.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-in mkdir 失败（code=${r.code}）：${(r.stderr || r.stdout).trim().slice(0, 500) || "unknown"}`,
      );
    }
    if (!client.upload) throw new HisGatewayNotConnectedError("HIS 客户端未实现文件上传，拒绝假装 stage-in 完成。");
    const inputCount = await uploadVerified(client, join(req.workDir, "in"), `${scratch}/in`);
    if (inputCount === 0) throw new HisGatewayNotConnectedError("stage-in 输入目录为空。");
    await uploadVerified(client, join(req.workDir, "code"), `${scratch}/code`);
  }

  /** Stage scratch out/ → delivery, then delete that scratch tree. */
  async stageOut(req: StageRequest): Promise<void> {
    const scratch = tianheScratchDir(req.userId, req.jobId);
    const { client } = await requireLiveGateway("stage-out");
    if (!client.download) throw new HisGatewayNotConnectedError("HIS 客户端未实现结果下载，拒绝假装 stage-out 完成。");
    const manifest = await client.exec(`cd ${shellQuote(`${scratch}/out`)} && find . -type f -print0 | sort -z | xargs -0 -r sha256sum`);
    if (isTransientGatewayFailure(manifest)) {
      throw new HisGatewayNotConnectedError(
        "天河链路中断，结果回收会在恢复后重试，作业保持运行，不会被标成失败。",
      );
    }
    if (manifest.code !== 0 || !manifest.stdout.trim()) {
      // A previous poll may already have copied out/ and reclaimed scratch
      // before the job row was marked completed. Re-downloading an empty tree
      // would fail the settle even though the artifacts are local.
      if (await localOutputsSatisfied(req.workDir, req.pipelineId)) {
        await client.exec(`rm -rf ${shellQuote(scratch)}`).catch(() => undefined);
        return;
      }
      // COMPLETED with nothing remote and nothing local is not a gateway blip.
      // syncJob fails the job closed after a bounded number of these polls.
      throw new TianheEmptyArtifactsError();
    }
    await mkdir(req.workDir, { recursive: true });
    // scp -r nests a stale remote dir INSIDE an existing local out/ (out/out/…).
    // Always start from a clean target so verification paths stay exact.
    await rm(join(req.workDir, "out"), { recursive: true, force: true });
    const copied = await client.download(`${scratch}/out`, req.workDir);
    if (copied.code !== 0) throw new HisGatewayNotConnectedError("stage-out 下载失败。");
    const verified: string[] = [];
    for (const line of manifest.stdout.trim().split(/\r?\n/)) {
      const match = line.match(/^([a-f0-9]{64})\s+\*?\.\/(.+)$/i);
      if (!match) throw new HisGatewayNotConnectedError("远端结果清单格式无效。");
      const local = join(req.workDir, "out", match[2]);
      if ((await sha256Path(local)) !== match[1].toLowerCase()) {
        throw new HisGatewayNotConnectedError(`stage-out SHA-256 校验失败：${match[2]}`);
      }
      verified.push(`${match[1].toLowerCase()}  ${match[2]}`);
    }
    // Persist the manifest the cluster produced and this download matched, so the
    // delivered package carries the same checksums the platform verified.
    // The list excludes itself; `sha256sum -c SHA256SUMS` runs from out/.
    const sums = verified.filter((row) => !/\s{2}SHA256SUMS$/.test(row));
    await writeFile(join(req.workDir, "out", "SHA256SUMS"), sums.join("\n") + "\n", "utf8");
    // Keep a copy of out/ before the scratch tree is reclaimed, so a delivered
    // job can still be audited later.
    await archiveJobOut(client, scratch, req.jobId);

    // Verified download is on the platform now; reclaim the whole per-job
    // scratch tree (in/work/out) so HIS storage never leaks per delivered job.
    const cleanup = await client.exec(`rm -rf ${shellQuote(scratch)}`);
    if (cleanup.code !== 0) {
      throw new HisGatewayNotConnectedError(
        `stage-out cleanup 失败（code=${cleanup.code}）：${(cleanup.stderr || cleanup.stdout).trim().slice(0, 400)}`,
      );
    }
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string; commandDigest?: string }> {
    const spec = buildYhbatchSpec(req);
    const { client } = await requireLiveGateway("submit");
    const cmd = yhbatchRemoteCommand(spec);
    let r = await client.exec(cmd);
    // A QOS refusal accepted nothing, so resending cannot double-submit. Wait
    // for a running job to free a slot, but only within a bounded budget.
    const qosBudget = tianheQosRetryBudgetMs();
    let qosWaited = 0;
    for (let attempt = 0; isQosSubmitRejection(r); attempt++) {
      const delay = Math.min(30_000, 5_000 * 2 ** attempt);
      if (qosWaited + delay > qosBudget) {
        throw new SchedulerBusyError(
          `天河调度器当前拒绝提交：账号已达并发上限（最多 20 个排队、8 个运行、8 个节点）。` +
            `任务未被接收，也未计费，请等待已有作业完成后重试。yhbatch：${(r.stderr || r.stdout).trim().slice(0, 300)}`,
          60,
        );
      }
      await tianheQosSleep(delay);
      qosWaited += delay;
      r = await client.exec(cmd);
    }
    const jobId = parseYhbatchJobId(r.stdout, r.stderr);
    if (r.code !== 0 || !jobId) {
      throw new HisGatewayNotConnectedError(
        `yhbatch 提交失败或未返回 jobid（code=${r.code}；不会伪造 yh- id）：${(r.stderr || r.stdout).trim().slice(0, 800)}`,
      );
    }
    // Remember which scratch tree this cluster job belongs to, so a later
    // FAILED status can still find and archive its logs.
    await writeJobIndex(client, jobId, `${req.userId}/${req.jobId}`);
    return { externalId: `yh-${jobId}`, commandDigest: yhbatchCommandDigest(spec) };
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
    const acct = await client.exec(
      `yhacct -j ${shellQuote(clusterId)} --format=JobID,State,ExitCode,Elapsed -X -P 2>/dev/null | tr '|' ' ' || yhcontrol show jobs ${shellQuote(clusterId)}`,
    );
    if (isTransientGatewayFailure(q) && isTransientGatewayFailure(acct)) {
      throw new HisGatewayNotConnectedError(
        "天河链路中断，状态查询会在恢复后重试，作业保持排队或运行，不会被标成失败。",
      );
    }
    const acctText = `${acct.stdout}\n${acct.stderr}`;
    if (acct.code === 0) {
      // Rows are matched on the job id column. A COMPLETED state with a
      // non-zero ExitCode is a failed job, so it is never billed as a success.
      const summary = summarizeYhacct(parseYhacctRows(acctText, clusterId));
      if (summary.found) {
        const tail = acctText.trim().slice(-4000);
        if (summary.state === "failed") {
          const exit = summary.exitCode === null ? "" : `\n[scheduler] ExitCode=${summary.exitCode}`;
          return {
            externalId,
            status: "failed",
            elapsedSec: summary.elapsedSec,
            logTail: `${await failedJobLogTail(client, clusterId)}\n${acctText.trim().slice(-3000)}${exit}`.trim(),
          };
        }
        return { externalId, status: summary.state, elapsedSec: summary.elapsedSec, logTail: tail };
      }
      // `yhcontrol show jobs` fallback prints JobState=… instead of table rows.
      const control = acctText.match(/JobState=([A-Z_]+)/);
      if (control) {
        const mapped = mapYhqueueState(control[1]);
        const tail = acctText.trim().slice(-4000);
        if (mapped === "failed") {
          return {
            externalId,
            status: "failed",
            elapsedSec: 0,
            logTail: `${await failedJobLogTail(client, clusterId)}\n${tail.slice(-3000)}`.trim(),
          };
        }
        return { externalId, status: mapped, elapsedSec: 0, logTail: tail };
      }
    }
    // Not found in queue and no usable history → failed, never invent running.
    return {
      externalId,
      status: "failed",
      elapsedSec: 0,
      logTail: `yhqueue/yhacct 未找到 job ${clusterId}；拒绝标成 running。\n${(q.stdout || q.stderr || acctText).trim().slice(-2000)}${
        await failedJobLogTail(client, clusterId)
      }`.trim(),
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
