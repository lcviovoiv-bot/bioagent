import { randomBytes } from "crypto";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { join } from "path";
import { createGatewayClient, parseYhbatchJobId, parseYhqueueStatus, shellQuote, type TianheGatewayClient } from "@/lib/hpc/gateway";
import { assertHisProvisioned, isHisProvisioned, wallclockHms } from "@/lib/hpc/his";
import { getPipeline } from "@/lib/pipelines/catalog";
import { RunnerUserError, type RunnerContext, type RunnerSuccess } from "@/lib/pipelines/real/types";

/** Interactive sandbox size. Never invent a smaller successful allocation. */
export const SANDBOX_CPUS = 96;
const MAX_RESERVED_SEC = 24 * 3600;

export type SandboxSettleEvent = "start" | "end" | "fail";

export type SandboxSession = {
  schema: "biogenius.sandbox-session/v1";
  pipelineId: "sandbox-96";
  opened: true;
  state: "open" | "ended" | "failed";
  sessionId: string;
  externalId: string;
  queue: string;
  cpus: typeof SANDBOX_CPUS;
  /** Cores were requested. Memory was not; the scheduler default is not a 256 GB grant. */
  memoryRequested: false;
  reservedSec: number;
  startedAt: string;
  releasedAt?: string;
  releaseError?: string;
  billing: {
    mode: "hourly";
    hourlyFen: number;
    event: SandboxSettleEvent;
    chargeFen: number;
    elapsedSec: number;
    note: string;
  };
};

/**
 * Missing queue or hourly billing is needs_env. Both switches with no live
 * allocator still use this needs_feature text. A live gateway that cannot
 * grant 96 idle cores uses a more specific needs_feature error.
 */
export function sandbox96Blocker(env: NodeJS.ProcessEnv = process.env): string {
  const queue = String(env.BIOGENIUS_INTERACTIVE_QUEUE || "").trim();
  const billing = String(env.BIOGENIUS_HOURLY_BILLING || "").trim() === "1";
  const missing: string[] = [];
  if (!queue) missing.push("BIOGENIUS_INTERACTIVE_QUEUE（interactive_queue，needs_env）");
  if (!billing) missing.push("BIOGENIUS_HOURLY_BILLING=1（hourly_billing，needs_env）");
  if (missing.length) {
    return `96 核交互沙箱尚未接通：${missing.join("、")}。作业失败（needs_env），不会创建占位会话，也不会按小时记成一次成功。`;
  }
  return `已看到交互队列 ${queue} 和按时计费开关，但没有可用的 96 核会话分配器（needs_feature）。作业失败，不返回占位会话，也不按小时记成一次成功。`;
}

export function sandboxHourlyFen(): number {
  return getPipeline("sandbox-96").priceFen;
}

/**
 * Hourly settlement. Start does not charge. A session that never opened
 * charges 0. An opened session charges the catalog hourly price pro-rata
 * by elapsed seconds (ceil to the fen), not a second core-hour fee.
 */
export function settleSandboxHourly(input: {
  event: SandboxSettleEvent;
  opened: boolean;
  elapsedSec: number;
  hourlyFen?: number;
}): { chargeFen: number; note: string } {
  const hourlyFen = input.hourlyFen ?? sandboxHourlyFen();
  if (input.event === "start" || !input.opened) {
    return {
      chargeFen: 0,
      note: input.event === "start" ? "会话已开始，尚未按小时结算" : "会话未打开，不按小时收费",
    };
  }
  const elapsed = Number.isFinite(input.elapsedSec) ? Math.max(0, Math.round(input.elapsedSec)) : 0;
  if (elapsed <= 0) {
    return { chargeFen: 0, note: "会话没有可计时长，不按小时收费" };
  }
  const chargeFen = Math.ceil((hourlyFen * elapsed) / 3600);
  const label = input.event === "fail" ? "失败" : "结束";
  return { chargeFen, note: `按时计费${label} ${elapsed} 秒，${chargeFen} 分` };
}

/**
 * Idle CPUs for one partition from `yhi` / `yhinfo -s` (or Slurm `%C` A/I/O/T).
 * Idle is the second field. Total is not treated as free. Unknown text is null.
 */
export function parsePartitionFreeCpus(text: string, queue: string): number | null {
  const name = queue.trim();
  if (!name) return null;
  let found: number | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const tokens = line.split(/\s+/).map((token) => token.replace(/\*$/, ""));
    if (!tokens.includes(name)) continue;
    const quad = line.match(/(\d+)\/(\d+)\/(\d+)\/(\d+)/);
    if (quad) {
      found = Number(quad[2]);
      continue;
    }
    const labeled = line.match(/(?:free(?:cpus)?|idle(?:cpus)?)\s*[:=]\s*(\d+)/i);
    if (labeled) found = Number(labeled[1]);
  }
  return found != null && Number.isFinite(found) ? found : null;
}

function queueName(env: NodeJS.ProcessEnv): string {
  return String(env.BIOGENIUS_INTERACTIVE_QUEUE || "").trim();
}

function hourlyEnabled(env: NodeJS.ProcessEnv): boolean {
  return String(env.BIOGENIUS_HOURLY_BILLING || "").trim() === "1";
}

function assertSwitches(env: NodeJS.ProcessEnv) {
  if (!queueName(env) || !hourlyEnabled(env)) throw new RunnerUserError(sandbox96Blocker(env));
}

function safeQueue(env: NodeJS.ProcessEnv): string {
  const queue = queueName(env);
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(queue)) {
    throw new RunnerUserError(`交互队列名无效（needs_feature）。作业失败，不创建占位会话，也不按小时收费。`);
  }
  return queue;
}

function reservedSeconds(params: Record<string, unknown>): number {
  const raw = Number(params.timeSec);
  const fallback = getPipeline("sandbox-96").defaultTimeSec;
  const sec = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : fallback;
  return Math.min(MAX_RESERVED_SEC, Math.max(1, sec));
}

function capacityError(queue: string, free: number | null): string {
  if (free == null) {
    return `队列 ${queue} 不在天河分区列表里，或没有报出空闲核数（needs_feature）。作业失败，不创建占位会话，也不按小时记成一次成功。`;
  }
  return `队列 ${queue} 当前空闲 ${free} 核，不足 ${SANDBOX_CPUS}（needs_feature）。作业失败，不返回占位会话，也不按小时记成一次成功。`;
}

async function liveClient(): Promise<TianheGatewayClient> {
  if (!isHisProvisioned()) throw new RunnerUserError(sandbox96Blocker());
  const client = createGatewayClient(assertHisProvisioned());
  let ok = false;
  try {
    ok = await client.probe();
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new RunnerUserError(
      "天河网关不可达，交互会话分配器未接通（needs_feature）。作业失败，不创建占位会话，也不按小时记成一次成功。",
    );
  }
  return client;
}

function isSession(value: unknown): value is SandboxSession {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<SandboxSession>;
  return (
    row.schema === "biogenius.sandbox-session/v1" &&
    row.pipelineId === "sandbox-96" &&
    row.opened === true &&
    row.cpus === SANDBOX_CPUS &&
    row.memoryRequested === false &&
    typeof row.externalId === "string" &&
    /^yh-\d+$/.test(row.externalId) &&
    typeof row.queue === "string" &&
    typeof row.startedAt === "string" &&
    !!row.billing &&
    typeof row.billing.hourlyFen === "number" &&
    (row.billing.event === "start" || row.billing.event === "end" || row.billing.event === "fail")
  );
}

export function sessionPath(workDir: string): string {
  return join(workDir, "out", "session.json");
}

async function readSession(workDir: string): Promise<SandboxSession | null> {
  try {
    const parsed = JSON.parse(await readFile(sessionPath(workDir), "utf8")) as unknown;
    return isSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function writeSession(workDir: string, session: SandboxSession) {
  await mkdir(join(workDir, "out"), { recursive: true });
  await writeFile(sessionPath(workDir), `${JSON.stringify(session, null, 2)}\n`, "utf8");
}

function clusterId(externalId: string): string {
  return externalId.slice(3);
}

async function cancelAllocation(client: TianheGatewayClient, externalId: string): Promise<string | null> {
  const id = clusterId(externalId);
  try {
    const result = await client.exec(`yhcancel ${shellQuote(id)}`);
    if (result.code === 0) return null;
    return `yhcancel 失败（code=${result.code}）`;
  } catch (error) {
    return error instanceof Error ? error.message : "yhcancel 失败";
  }
}

function heldSeconds(session: SandboxSession, now = Date.now()): number {
  const started = Date.parse(session.startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.round((now - started) / 1000));
}

function buildSession(input: {
  queue: string;
  externalId: string;
  reservedSec: number;
  startedAt: string;
}): SandboxSession {
  const billing = settleSandboxHourly({
    event: "start",
    opened: true,
    elapsedSec: 0,
    hourlyFen: sandboxHourlyFen(),
  });
  return {
    schema: "biogenius.sandbox-session/v1",
    pipelineId: "sandbox-96",
    opened: true,
    state: "open",
    sessionId: input.externalId,
    externalId: input.externalId,
    queue: input.queue,
    cpus: SANDBOX_CPUS,
    memoryRequested: false,
    reservedSec: input.reservedSec,
    startedAt: input.startedAt,
    billing: {
      mode: "hourly",
      hourlyFen: sandboxHourlyFen(),
      event: "start",
      chargeFen: billing.chargeFen,
      elapsedSec: 0,
      note: billing.note,
    },
  };
}

async function claimOnQueue(client: TianheGatewayClient, queue: string, reservedSec: number): Promise<string> {
  let listed;
  try {
    listed = await client.exec("yhi 2>/dev/null || yhinfo -s 2>/dev/null || true");
  } catch {
    throw new RunnerUserError(capacityError(queue, null));
  }
  const free = parsePartitionFreeCpus(`${listed.stdout}\n${listed.stderr}`, queue);
  if (free == null || free < SANDBOX_CPUS) throw new RunnerUserError(capacityError(queue, free));

  const jobName = `zssbx${randomBytes(4).toString("hex")}`;
  const remote = `/tmp/${jobName}.sh`;
  const script = [
    "#!/bin/bash",
    "#SBATCH -N 1",
    `#SBATCH -n ${SANDBOX_CPUS}`,
    `#SBATCH -p ${queue}`,
    `#SBATCH -t ${wallclockHms(reservedSec)}`,
    `#SBATCH --job-name=${jobName}`,
    `sleep ${reservedSec}`,
    "",
  ].join("\n");
  const wrote = await client.exec(
    `printf '%s\\n' ${shellQuote(script)} > ${shellQuote(remote)} && chmod +x ${shellQuote(remote)}`,
  );
  if (wrote.code !== 0) {
    throw new RunnerUserError(
      `交互会话脚本没有写到登录节点（needs_feature）。作业失败，不创建占位会话，也不按小时记成一次成功。`,
    );
  }
  const submitted = await client.exec(
    `yhbatch -N 1 -n ${SANDBOX_CPUS} -p ${shellQuote(queue)} --job-name ${shellQuote(jobName)} ${shellQuote(remote)}`,
  );
  const jobId = parseYhbatchJobId(submitted.stdout, submitted.stderr);
  if (submitted.code !== 0 || !jobId) {
    if (jobId) await cancelAllocation(client, `yh-${jobId}`);
    throw new RunnerUserError(
      `yhbatch 没有返回作业号（needs_feature）。作业失败，不创建占位会话，也不按小时记成一次成功。`,
    );
  }
  let queued;
  try {
    queued = await client.exec("yhqueue");
  } catch {
    await cancelAllocation(client, `yh-${jobId}`);
    throw new RunnerUserError(
      `作业 ${jobId} 提交后无法查询队列（needs_feature）。已尝试释放，不写会话，也不按小时记成一次成功。`,
    );
  }
  const state = parseYhqueueStatus(`${queued.stdout}\n${queued.stderr}`, jobId);
  if (!state.found || state.state !== "running") {
    await cancelAllocation(client, `yh-${jobId}`);
    throw new RunnerUserError(
      `作业 ${jobId} 还没有进入运行（needs_feature）。已尝试释放，不写会话，也不按小时记成一次成功。`,
    );
  }
  return `yh-${jobId}`;
}

function successResult(session: SandboxSession, summary: string, method: string): RunnerSuccess {
  return {
    logs: [`[sandbox] ${session.state} ${session.externalId} queue=${session.queue} cpus=${session.cpus} chargeFen=${session.billing.chargeFen}`],
    summary,
    method,
    limitations:
      "只有调度器报出不少于 96 个空闲核，并且 yhqueue 显示该作业正在运行时才有会话。排队或 ft_test 只有 64 核时会释放并失败。未打开的会话不收费。内存没有单独申请。账单在作业关闭时结一次，关闭之后的提前释放不会再退回已结金额。",
    outputs: [
      {
        id: "sandbox.session",
        filename: "session.json",
        kind: "text",
        contents: `${JSON.stringify(session, null, 2)}\n`,
      },
    ],
  };
}

async function openSession(ctx: RunnerContext, env: NodeJS.ProcessEnv): Promise<RunnerSuccess> {
  assertSwitches(env);
  const client = await liveClient();
  const queue = safeQueue(env);
  const reservedSec = reservedSeconds(ctx.params);
  const externalId = await claimOnQueue(client, queue, reservedSec);
  const session = buildSession({
    queue,
    externalId,
    reservedSec,
    startedAt: new Date().toISOString(),
  });
  try {
    await writeSession(ctx.workDir, session);
  } catch (error) {
    await cancelAllocation(client, externalId);
    await rm(sessionPath(ctx.workDir), { force: true });
    throw error;
  }
  const latest = (await readSession(ctx.workDir)) ?? session;
  ctx.log(`[sandbox] claimed ${latest.externalId} on ${latest.queue} for ${latest.reservedSec}s`);
  if (latest.billing.event !== "start") {
    return successResult(
      latest,
      `会话 ${latest.externalId} 在返回前已释放，按占用 ${latest.billing.elapsedSec} 秒结算 ${latest.billing.chargeFen} 分。`,
      "申请返回作业号之后、结果写出之前，会话已被释放。结算跟释放记录走，不按预留时长再收一次。",
    );
  }
  return successResult(
    latest,
    `已在队列 ${queue} 打开 96 核会话 ${externalId}，预留 ${reservedSec} 秒。这是调度器接受的分配。开始时按小时结算 0 分，作业关闭时按预留时长结算；提前释放则按实际占用秒结算。`,
    "先读天河分区空闲核。空闲不少于 96 才提交 yhbatch。yhqueue 显示运行中才把数字作业号写成会话。排队、没有作业号或查询失败都会释放并拒绝。",
  );
}

async function finishSession(ctx: RunnerContext, env: NodeJS.ProcessEnv, event: "end" | "fail"): Promise<RunnerSuccess> {
  assertSwitches(env);
  const existing = await readSession(ctx.workDir);
  if (!existing || existing.billing.event !== "start" || existing.state !== "open") {
    throw new RunnerUserError(
      "没有可关闭的 96 核会话（needs_feature）。不会新建占位会话，也不会按小时记成一次成功。",
    );
  }
  const client = await liveClient();
  const releaseError = await cancelAllocation(client, existing.externalId);
  const elapsedSec = heldSeconds(existing);
  if (releaseError) {
    const stuck: SandboxSession = { ...existing, releaseError };
    await writeSession(ctx.workDir, stuck);
    throw new RunnerUserError(
      `会话 ${existing.externalId} 已打开，但释放失败（needs_feature）：${releaseError}。不把这次写成成功。分配还在时，作业按预留时长结算。`,
    );
  }
  const billing = settleSandboxHourly({
    event,
    opened: true,
    elapsedSec,
    hourlyFen: existing.billing.hourlyFen,
  });
  const session: SandboxSession = {
    ...existing,
    state: event === "end" ? "ended" : "failed",
    releasedAt: new Date().toISOString(),
    billing: {
      mode: "hourly",
      hourlyFen: existing.billing.hourlyFen,
      event,
      chargeFen: billing.chargeFen,
      elapsedSec,
      note: billing.note,
    },
  };
  await writeSession(ctx.workDir, session);
  ctx.log(`[sandbox] ${event} ${session.externalId} elapsed=${elapsedSec}s chargeFen=${billing.chargeFen}`);
  const summary =
    event === "end"
      ? `会话 ${session.externalId} 已从队列 ${session.queue} 释放，按占用 ${elapsedSec} 秒结算 ${billing.chargeFen} 分。`
      : `会话 ${session.externalId} 失败并已释放，按占用 ${elapsedSec} 秒结算 ${billing.chargeFen} 分。未打开的会话不会走这条路径。`;
  return successResult(session, summary, "对已打开的 yh- 作业调用 yhcancel，再按开始时间到释放时间的秒数结算小时价。");
}

export async function runSandboxSession(ctx: RunnerContext, env: NodeJS.ProcessEnv = process.env): Promise<RunnerSuccess> {
  const event = String(ctx.params.sandboxEvent || ctx.params.sessionEvent || "start");
  if (event === "end" || event === "fail") return finishSession(ctx, env, event);
  if (event !== "start") {
    throw new RunnerUserError(`未知的沙箱事件 ${event}（needs_feature）。不会创建占位会话。`);
  }
  return openSession(ctx, env);
}

/**
 * Job close. A missing or unopened session charges 0. An open session that
 * completed is billed for the reserved window and left running on the
 * scheduler. Failure and cancel release the allocation and bill held seconds.
 * A later call returns the stored charge.
 */
export async function settleRecordedSandboxSession(
  workDir: string,
  status: "completed" | "failed" | "cancelled" | "paused_forfeit",
): Promise<{ chargeFen: number; note: string }> {
  const session = await readSession(workDir);
  if (!session) return settleSandboxHourly({ event: "fail", opened: false, elapsedSec: 0 });
  if (session.billing.event === "end" || session.billing.event === "fail") {
    return { chargeFen: session.billing.chargeFen, note: session.billing.note };
  }

  if (status === "completed") {
    const billing = settleSandboxHourly({
      event: "end",
      opened: true,
      elapsedSec: session.reservedSec,
      hourlyFen: session.billing.hourlyFen,
    });
    const note = `${billing.note}（按预留时长，分配仍在队列上）`;
    await writeSession(workDir, {
      ...session,
      billing: {
        mode: "hourly",
        hourlyFen: session.billing.hourlyFen,
        event: "end",
        chargeFen: billing.chargeFen,
        elapsedSec: session.reservedSec,
        note,
      },
    });
    return { chargeFen: billing.chargeFen, note };
  }

  let releaseError: string | undefined;
  if (isHisProvisioned()) {
    try {
      const client = createGatewayClient(assertHisProvisioned());
      releaseError = (await cancelAllocation(client, session.externalId)) ?? undefined;
    } catch (error) {
      releaseError = error instanceof Error ? error.message : "释放失败";
    }
  } else {
    releaseError = "分配器未接通，未能释放";
  }
  // A failed release means the sleep allocation is still holding the cores.
  const elapsedSec = releaseError ? session.reservedSec : heldSeconds(session);
  const billing = settleSandboxHourly({
    event: "fail",
    opened: true,
    elapsedSec,
    hourlyFen: session.billing.hourlyFen,
  });
  const note = releaseError ? `${billing.note}；${releaseError}` : billing.note;
  await writeSession(workDir, {
    ...session,
    state: "failed",
    releasedAt: releaseError ? undefined : new Date().toISOString(),
    releaseError,
    billing: {
      mode: "hourly",
      hourlyFen: session.billing.hourlyFen,
      event: "fail",
      chargeFen: billing.chargeFen,
      elapsedSec,
      note,
    },
  });
  return { chargeFen: billing.chargeFen, note };
}

/** Cancel path. An unsettled open session is billed for held time. A reservation already billed is only released. */
export async function releaseOpenSandbox(workDir: string): Promise<void> {
  const session = await readSession(workDir);
  if (!session || session.releasedAt) return;
  if (session.billing.event === "start" && session.state === "open") {
    await settleRecordedSandboxSession(workDir, "failed");
    return;
  }
  if (!isHisProvisioned()) return;
  try {
    const client = createGatewayClient(assertHisProvisioned());
    const releaseError = await cancelAllocation(client, session.externalId);
    await writeSession(workDir, {
      ...session,
      releasedAt: releaseError ? undefined : new Date().toISOString(),
      releaseError: releaseError ?? undefined,
    });
  } catch {
    // The recorded charge stays. The allocation may still be on the queue.
  }
}
