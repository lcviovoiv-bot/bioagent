export const ACTIVE_JOB_STATUSES = ["queued", "running", "staging_out"] as const;

export function maxRunningPerUser(adapter: string): number {
  const fromEnv = Number(process.env.MAX_RUNNING_PER_USER || "");
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return adapter === "tianhe-yh" || adapter === "hpc-agent" ? 1 : 2;
}

export class RunningJobCapError extends Error {
  status = 429;
  constructor(public limit: number) {
    super(`同时运行任务已达上限 ${limit}`);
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
  constructor(message: string) {
    super(message);
  }
}
