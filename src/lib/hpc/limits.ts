export const ACTIVE_JOB_STATUSES = ["queued", "running", "staging_out"] as const;

/**
 * Per-user running cap by adapter.
 *
 * Tianhe schedules across nodes, so a single-user serial cap wastes the whole
 * machine: with the old cap of 1 the second job of a session just sat in
 * `queued` for ~12 minutes. These are guard rails against runaway submission,
 * not a statement about the cluster's capacity — raise them with
 * MAX_RUNNING_PER_USER_<ADAPTER> (or MAX_RUNNING_PER_USER for all adapters) as
 * the account's real quota grows.
 */
const DEFAULT_CAPS: Record<string, number> = {
  "tianhe-yh": 8,
  "hpc-agent": 4,
  biogenius: 2,
  local: 4,
};

function adapterCap(adapter: string): number {
  const key = `MAX_RUNNING_PER_USER_${adapter.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  const fromAdapterEnv = Number(process.env[key] || "");
  if (Number.isFinite(fromAdapterEnv) && fromAdapterEnv > 0) return fromAdapterEnv;
  return DEFAULT_CAPS[adapter] ?? 4;
}

export function maxRunningPerUser(adapter: string): number {
  const fromEnv = Number(process.env.MAX_RUNNING_PER_USER || "");
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return adapterCap(adapter);
}

/**
 * Fleet-wide guard: many users × per-user caps can still swamp the shared HPC
 * account (and every queued job has already frozen credits), so cap the total
 * as well. Override with MAX_RUNNING_TOTAL.
 */
export function maxRunningTotal(): number {
  const fromEnv = Number(process.env.MAX_RUNNING_TOTAL || "");
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return 32;
}

export class RunningJobCapError extends Error {
  status = 429;
  constructor(
    public limit: number,
    public scope: "user" | "platform" = "user",
  ) {
    super(
      scope === "platform"
        ? `平台并行任务已达上限 ${limit}，请稍后再试`
        : `同时运行任务已达上限 ${limit}`,
    );
    this.name = "RunningJobCapError";
  }
}

export class MissingInputError extends Error {
  status = 400;
  constructor() {
    super("未上传输入文件。如需小鼠演示数据，请勾选「使用演示数据」。");
    this.name = "MissingInputError";
  }
}

export class InputBindingError extends Error {
  status = 400;
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "InputBindingError";
    this.code = code;
  }
}
