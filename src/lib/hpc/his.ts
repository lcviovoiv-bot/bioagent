/** HIS / Changsha HPC Gateway credentials. End users never SSH. */

export class HisAccountNotProvisionedError extends Error {
  constructor(
    message = "HIS 账号未开通：缺少 HPC_GATEWAY_HOST、HPC_HIS_ACCOUNT，以及 HPC_SSH_KEY|HPC_GATEWAY_KEY 或 HPC_GATEWAY_PASSWORD。天河适配器已预留接口，不会伪造超算作业。",
  ) {
    super(message);
    this.name = "HisAccountNotProvisionedError";
  }
}

export class HisGatewayNotConnectedError extends Error {
  constructor(
    message = "HIS 网关 yhbatch 客户端未接通：拒绝伪造 cluster id 或把任务标成已在超算运行。",
  ) {
    super(message);
    this.name = "HisGatewayNotConnectedError";
  }
}

/**
 * The scheduler refused the submit because this user is at a QOS limit
 * (20 submitted / 8 running / 8 nodes). Nothing was accepted, so the same
 * request can be sent again later; it is not an analysis failure.
 */
export class SchedulerBusyError extends HisGatewayNotConnectedError {
  readonly retryAfterSec: number;
  constructor(message: string, retryAfterSec = 60) {
    super(message);
    this.name = "SchedulerBusyError";
    this.retryAfterSec = retryAfterSec;
  }
}

export type HisConfig = {
  host: string;
  /** Private key path or PEM; empty when using password auth. */
  sshKey: string;
  /** Optional password for smoke / interim accounts (prefer key in production). */
  password?: string;
  account: string;
  user: string;
};

export function readHisConfig(): HisConfig | null {
  const host = process.env.HPC_GATEWAY_HOST?.trim() || "";
  const sshKey = (process.env.HPC_SSH_KEY || process.env.HPC_GATEWAY_KEY || "").trim();
  const password = process.env.HPC_GATEWAY_PASSWORD?.trim() || "";
  const account = process.env.HPC_HIS_ACCOUNT?.trim() || "";
  const user = process.env.HPC_GATEWAY_USER?.trim() || account;
  if (!host || !account) return null;
  if (!sshKey && !password) return null;
  if (password && !sshKey && process.env.NODE_ENV === "production") return null;
  return { host, sshKey, password: password || undefined, account, user };
}

export function isHisProvisioned(): boolean {
  return readHisConfig() !== null;
}

export function assertHisProvisioned(): HisConfig {
  const cfg = readHisConfig();
  if (!cfg) throw new HisAccountNotProvisionedError();
  return cfg;
}

/** Default scratch root; override with TIANHE_SCRATCH_ROOT after center confirms writable path. */
export const TIANHE_SCRATCH_ROOT_DEFAULT = "/scratch/zhisheng";
export const TIANHE_IMAGE_PREFIX = "/home/bio_platform/images";
export const TIANHE_REF_DIR = "/public/ref_genomes";
/**
 * Partition allowlist (ln2 `yhi`/`yhinfo -s` for `hnyy_lc`, 2026-09-17):
 * real partitions are `ft_test` / `mt_test` only. Handbook `hpc_test` and
 * legacy names (`normal`, `debug`, `gpu`, `bio`) are NOT available on this
 * account — keeping them allowlisted let `pipelineRuntimePin`'s legacy
 * `"normal"` fallback through verbatim, and every default-queue submit died
 * with `yhbatch: error: invalid partition specified: normal`. They are
 * removed so `allowlistedQueue` falls back to `DEFAULT_YH_QUEUE` /
 * `TIANHE_DEFAULT_QUEUE` instead.
 */
export const ALLOWED_YH_QUEUES = [
  "ft_test",
  "mt_test",
] as const;
/** Built-in default when env unset; override with TIANHE_DEFAULT_QUEUE (must be allowlisted). */
export const DEFAULT_YH_QUEUE = "ft_test";

export function tianheScratchRoot() {
  return process.env.TIANHE_SCRATCH_ROOT?.trim() || TIANHE_SCRATCH_ROOT_DEFAULT;
}

/** @deprecated Prefer tianheScratchRoot() — kept as alias for callers expecting a string const. */
export const TIANHE_SCRATCH_ROOT = TIANHE_SCRATCH_ROOT_DEFAULT;

export function defaultYhQueue() {
  const fromEnv = process.env.TIANHE_DEFAULT_QUEUE?.trim();
  if (fromEnv && (ALLOWED_YH_QUEUES as readonly string[]).includes(fromEnv)) return fromEnv;
  return DEFAULT_YH_QUEUE;
}

export function tianheScratchDir(userId: string, jobId: string) {
  const u = userId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const j = jobId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${tianheScratchRoot()}/${u}/${j}`;
}

export function allowlistedQueue(candidate: string | undefined, fallback: string) {
  const def = defaultYhQueue();
  const q = (candidate || fallback || def).trim();
  if ((ALLOWED_YH_QUEUES as readonly string[]).includes(q)) return q;
  const fb = (fallback || def).trim();
  return (ALLOWED_YH_QUEUES as readonly string[]).includes(fb) ? fb : def;
}

export function wallclockHms(timeSec: number) {
  const sec = Math.max(1, Math.round(timeSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}
