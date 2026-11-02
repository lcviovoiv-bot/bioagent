/**
 * Changsha Tianhe login-node SSH gateway client (on-prem only).
 * Vercel must not hold keys/passwords; inject a fake client in unit tests — never invent yh- ids.
 */
import { spawn } from "node:child_process";
import { access, constants, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HisConfig } from "@/lib/hpc/his";
import type { JobStatus } from "@/lib/hpc/types";

export type GatewayExecResult = {
  stdout: string;
  stderr: string;
  code: number;
};

/**
 * Prod reaches ln2 through an EasyConnect SOCKS proxy that has dropped for
 * about 10 minutes. Retry those failures inside the budget instead of marking
 * the job failed. A remote command that already printed a yhbatch job id is
 * not retried, so a half-delivered submit cannot be sent twice.
 */
export function gatewayRetryBudgetMs(): number {
  const raw = Number(process.env.HPC_SSH_RETRY_BUDGET_MS ?? "");
  if (Number.isFinite(raw) && raw >= 0) return raw;
  return 10 * 60 * 1000;
}

export function gatewayRetryDelayMs(attempt: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, attempt));
}

export function isTransientGatewayFailure(result: GatewayExecResult): boolean {
  if (result.code === 0) return false;
  if (result.code === 124) return true;
  const text = `${result.stderr}\n${result.stdout}`;
  return /Connection timed out|Connection reset|Broken pipe|kex_exchange_identification|Connection closed|banner exchange|Network is unreachable|No route to host|Connection refused|Operation timed out|ssh: connect to host|lost connection|ProxyCommand/i.test(
    text,
  );
}

export function shouldRetryGatewayCommand(command: string, result: GatewayExecResult): boolean {
  if (!isTransientGatewayFailure(result)) return false;
  if (/\byhbatch\b/.test(command) && /Submitted\s+batch\s+job\s+\d+/i.test(`${result.stdout}\n${result.stderr}`)) {
    return false;
  }
  return true;
}

async function withGatewayRetry(command: string, run: () => Promise<GatewayExecResult>): Promise<GatewayExecResult> {
  const budget = gatewayRetryBudgetMs();
  const started = Date.now();
  let attempt = 0;
  let result = await run();
  while (shouldRetryGatewayCommand(command, result) && Date.now() - started < budget) {
    const delay = gatewayRetryDelayMs(attempt);
    if (Date.now() - started + delay > budget) break;
    await new Promise((resolve) => setTimeout(resolve, delay));
    attempt += 1;
    result = await run();
  }
  return result;
}

const MAX_REMOTE_OUTPUT_BYTES = 256 * 1024;

function appendBounded(current: string, chunk: Buffer): string {
  if (current.length >= MAX_REMOTE_OUTPUT_BYTES) return current;
  const remaining = MAX_REMOTE_OUTPUT_BYTES - current.length;
  const text = chunk.toString("utf8");
  return current + text.slice(0, remaining);
}

export type TianheGatewayClient = {
  /** Lightweight reachability check (e.g. `true` / `pwd`). */
  probe(): Promise<boolean>;
  exec(command: string, options?: GatewayExecOptions): Promise<GatewayExecResult>;
  upload?(localPath: string, remotePath: string): Promise<GatewayExecResult>;
  download?(remotePath: string, localPath: string): Promise<GatewayExecResult>;
};

export type GatewayExecOptions = {
  /** Disable the gateway's default transient-failure retry loop for one-shot operations. */
  retry?: boolean;
};

export type GatewaySshRunner = (remoteCommand: string, timeoutMs?: number) => Promise<GatewayExecResult>;
type GatewayScpRunner = (direction: "upload" | "download", localPath: string, remotePath: string) => Promise<GatewayExecResult>;

export type TianheGatewayFactory = (cfg: HisConfig) => TianheGatewayClient;

let gatewayFactory: TianheGatewayFactory = createSshGatewayClient;

/** Test hook: inject a fake client factory. Pass `null` to restore SSH default. */
export function setTianheGatewayFactory(factory: TianheGatewayFactory | null) {
  gatewayFactory = factory ?? createSshGatewayClient;
}

export function getTianheGatewayFactory(): TianheGatewayFactory {
  return gatewayFactory;
}

export function createGatewayClient(cfg: HisConfig): TianheGatewayClient {
  return gatewayFactory(cfg);
}

/** Shared policy wrapper. It owns retry behavior and has no auth, process, or network path. */
function createGatewayClientWithTransport(ssh: GatewaySshRunner, scp?: GatewayScpRunner): TianheGatewayClient {
  return {
    async probe() {
      const result = await withGatewayRetry("pwd", () => ssh("pwd", 15_000));
      return result.code === 0;
    },
    async exec(command: string, options?: GatewayExecOptions) {
      if (options?.retry === false) return ssh(command);
      return withGatewayRetry(command, () => ssh(command));
    },
    ...(scp
      ? {
          async upload(localPath: string, remotePath: string) {
            return withGatewayRetry(`scp-upload ${remotePath}`, () => scp("upload", localPath, remotePath));
          },
          async download(remotePath: string, localPath: string) {
            return withGatewayRetry(`scp-download ${remotePath}`, () => scp("download", localPath, remotePath));
          },
        }
      : {}),
  };
}

/** Explicit local-only seam for tests. This call graph cannot resolve credentials or spawn ssh. */
export function createSshGatewayClientWithRunner(runSsh: GatewaySshRunner): TianheGatewayClient {
  if (typeof runSsh !== "function") throw new TypeError("createSshGatewayClientWithRunner requires a local SSH runner");
  return createGatewayClientWithTransport(runSsh);
}

function looksLikePem(key: string) {
  return key.includes("BEGIN") && key.includes("PRIVATE KEY");
}

async function resolveIdentityFile(sshKey: string): Promise<{ path: string; cleanup?: () => Promise<void> }> {
  const trimmed = sshKey.trim();
  if (!looksLikePem(trimmed) && !trimmed.includes("\n")) {
    return { path: trimmed };
  }
  const dir = await mkdtemp(join(tmpdir(), "tianhe-ssh-"));
  const path = join(dir, "id_key");
  const body = trimmed.endsWith("\n") ? trimmed : `${trimmed}\n`;
  await writeFile(path, body, { mode: 0o600 });
  return {
    path,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function runProcess(
  command: string,
  args: string[],
  opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv },
): Promise<GatewayExecResult> {
  const timeoutMs = opts?.timeoutMs ?? 30_000;
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: opts?.env ?? { ...process.env, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK },
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      resolve({ stdout, stderr, code });
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(124);
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout = appendBounded(stdout, chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = appendBounded(stderr, chunk);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      finish(127);
      stderr = stderr || String(err.message || err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      finish(code ?? 1);
    });
  });
}

async function pathExists(path: string) {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveSshpass(): Promise<string | null> {
  for (const candidate of ["sshpass", "/usr/bin/sshpass", "/usr/local/bin/sshpass"]) {
    if (candidate === "sshpass") {
      const which = await runProcess("sh", ["-c", "command -v sshpass"], { timeoutMs: 5_000 });
      if (which.code === 0 && which.stdout.trim()) return which.stdout.trim();
      continue;
    }
    if (await pathExists(candidate)) return candidate;
  }
  return null;
}

type SshAuthMode =
  | { kind: "key"; identityPath: string; cleanup?: () => Promise<void> }
  | { kind: "password"; password: string; askpassPath?: string; cleanup?: () => Promise<void> };

async function resolveAuth(cfg: HisConfig): Promise<SshAuthMode> {
  if (cfg.sshKey) {
    const id = await resolveIdentityFile(cfg.sshKey);
    return { kind: "key", identityPath: id.path, cleanup: id.cleanup };
  }
  const password = cfg.password?.trim();
  if (!password) {
    throw new Error("HIS gateway requires HPC_SSH_KEY|HPC_GATEWAY_KEY or HPC_GATEWAY_PASSWORD");
  }
  return { kind: "password", password };
}

/**
 * OpenSSH client against a Changsha login node.
 * Prefers key + BatchMode; password auth via sshpass (-e) or SSH_ASKPASS (no TTY).
 */
export function createSshGatewayClient(
  cfg: HisConfig,
): TianheGatewayClient {
  const target = `${cfg.user}@${cfg.host}`;

  /**
   * Some deployments cannot reach the login node directly — the cloud host, for
   * example, only reaches ln2 through an EasyConnect SOCKS5 proxy, so a plain
   * `ssh host` times out and every stage-in/stage-out fails with
   * `HIS 网关不可达`. HPC_SSH_PROXY lets ops point SSH at that path without
   * touching code, e.g.
   *   HPC_SSH_PROXY="nc -X 5 -x 127.0.0.1:1080 %h %p"
   */
  function proxyArgs(): string[] {
    const proxy = (process.env.HPC_SSH_PROXY || "").trim();
    if (!proxy) return [];
    return ["-o", `ProxyCommand=${proxy}`];
  }

  function connectTimeout(): number {
    const raw = Number(process.env.HPC_SSH_CONNECT_TIMEOUT || "");
    if (Number.isFinite(raw) && raw >= 1) return Math.min(Math.floor(raw), 120);
    return (process.env.HPC_SSH_PROXY || "").trim() ? 20 : 10;
  }

  async function ssh(remoteCommand: string, timeoutMs = 30_000): Promise<GatewayExecResult> {
    const auth = await resolveAuth(cfg);
    try {
      const baseArgs = [
        ...proxyArgs(),
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=40",
        "-o",
        `ConnectTimeout=${connectTimeout()}`,
        target,
        remoteCommand,
      ];

      if (auth.kind === "key") {
        return await runProcess(
          "ssh",
          ["-i", auth.identityPath, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", ...baseArgs],
          { timeoutMs },
        );
      }

      const sshpass = await resolveSshpass();
      if (sshpass) {
        return await runProcess(
          sshpass,
          ["-e", "ssh", "-o", "NumberOfPasswordPrompts=1", "-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no", ...baseArgs],
          {
            timeoutMs,
            env: {
              ...process.env,
              SSHPASS: auth.password,
              SSH_AUTH_SOCK: "",
            },
          },
        );
      }

      // Fallback: OpenSSH SSH_ASKPASS (works on Linux / WSL / macOS without sshpass).
      const dir = await mkdtemp(join(tmpdir(), "tianhe-askpass-"));
      const askpass = join(dir, "askpass.sh");
      await writeFile(askpass, "#!/bin/sh\nprintf '%s\\n' \"$HPC_GATEWAY_PASSWORD\"\n", { mode: 0o700 });
      auth.askpassPath = askpass;
      auth.cleanup = async () => {
        await rm(dir, { recursive: true, force: true });
      };
      return await runProcess(
        "ssh",
        [
          "-o",
          "NumberOfPasswordPrompts=1",
          "-o",
          "PreferredAuthentications=password",
          "-o",
          "PubkeyAuthentication=no",
          ...baseArgs,
        ],
        {
          timeoutMs,
          env: {
            ...process.env,
            HPC_GATEWAY_PASSWORD: auth.password,
            SSH_ASKPASS: askpass,
            SSH_ASKPASS_REQUIRE: "force",
            DISPLAY: process.env.DISPLAY || ":0",
            SSH_AUTH_SOCK: "",
          },
        },
      );
    } finally {
      await auth.cleanup?.();
    }
  }

  async function scp(direction: "upload" | "download", localPath: string, remotePath: string) {
    const auth = await resolveAuth(cfg);
    try {
      const endpoints =
        direction === "upload"
          ? [localPath, `${target}:${remotePath}`]
          : [`${target}:${remotePath}`, localPath];
      const args = [
        "-r",
        ...proxyArgs(),
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-o",
        `ConnectTimeout=${connectTimeout()}`,
      ];
      if (auth.kind === "key") {
        return runProcess("scp", ["-i", auth.identityPath, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", ...args, ...endpoints], { timeoutMs: 10 * 60_000 });
      }
      const sshpass = await resolveSshpass();
      if (!sshpass) throw new Error("password SCP requires sshpass; prefer HPC_SSH_KEY");
      return runProcess(sshpass, ["-e", "scp", "-o", "NumberOfPasswordPrompts=1", "-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no", ...args, ...endpoints], {
        timeoutMs: 10 * 60_000,
        env: { ...process.env, SSHPASS: auth.password, SSH_AUTH_SOCK: "" },
      });
    } finally {
      await auth.cleanup?.();
    }
  }

  return createGatewayClientWithTransport(ssh, scp);
}

/** Parse `yhbatch` stdout for a numeric cluster job id. Never invents one. */
/**
 * True when yhbatch refused the job because the user is at a QOS limit. These
 * are the exact messages the cluster printed in the load test
 * (`QOSMaxSubmitJobPerUserLimit`, "Job violates accounting/QOS policy"). A job
 * id in the same output means the job WAS accepted, so that is never a refusal.
 */
export function isQosSubmitRejection(result: GatewayExecResult): boolean {
  if (result.code === 0) return false;
  const text = `${result.stderr}\n${result.stdout}`;
  if (/Submitted\s+batch\s+job\s+\d+/i.test(text)) return false;
  return /QOSMax(?:Submit|Jobs?|Nodes?|Cpus?)\w*Limit|QOSMax\w*PerUser\w*|violates accounting\/QOS policy|job submit limit/i.test(
    text,
  );
}

export function parseYhbatchJobId(stdout: string, stderr = ""): string | null {
  const text = `${stdout}\n${stderr}`;
  const submitted = text.match(/Submitted\s+batch\s+job\s+(\d+)/i);
  if (submitted?.[1]) return submitted[1];
  const jobIdLine = text.match(/(?:job\s*id|JOBID)\s*[:=]?\s*(\d+)/i);
  if (jobIdLine?.[1]) return jobIdLine[1];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.reverse()) {
    if (/^\d+$/.test(line)) return line;
  }
  return null;
}

export function stripYhPrefix(externalId: string): string {
  return externalId.startsWith("yh-") ? externalId.slice(3) : externalId;
}

/**
 * Map yhqueue / Slurm-like state codes to JobStatus.
 * Unknown → failed (never claim running without evidence).
 */
export function mapYhqueueState(raw: string): JobStatus {
  const s = raw.trim().toUpperCase();
  if (!s) return "failed";
  if (["PD", "PENDING", "CF", "CONFIGURING"].includes(s)) return "queued";
  if (["R", "RUNNING", "CG", "COMPLETING"].includes(s)) return "running";
  if (["CD", "COMPLETED", "DONE", "OK"].includes(s)) return "completed";
  if (["CA", "CANCELLED", "CANCELED"].includes(s)) return "cancelled";
  if (["F", "FAILED", "NF", "TIMEOUT", "TO", "OOM", "NODE_FAIL", "BOOT_FAIL"].includes(s)) {
    return "failed";
  }
  return "failed";
}

/** `[[HH:]MM:]SS`, `D-HH:MM:SS`, or bare seconds to seconds. Unparseable text is 0. */
export function parseElapsedSeconds(text: string): number {
  const trimmed = text.trim();
  // Try full formats first: D-HH:MM:SS or HH:MM:SS or MM:SS
  const match = trimmed.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:\.\d+)?$/);
  if (match) {
    const [, d, h, m, s] = match;
    if (h === undefined && d === undefined) return Number(m) * 60 + Number(s);
    return Number(d || 0) * 86400 + Number(h || 0) * 3600 + Number(m) * 60 + Number(s);
  }
  // Bare seconds (no colon)
  const bare = Number(trimmed);
  return Number.isFinite(bare) && bare >= 0 ? Math.floor(bare) : 0;
}

export type YhacctRow = {
  jobId: string;
  state: string;
  exitCode: number | null;
  signal: number | null;
  elapsedSec: number;
  raw: string;
};

/**
 * Parse `yhacct` output for ONE job id.
 *
 * Only rows whose first column is exactly the cluster job id (or a `.batch`
 * / `.extern` step of it) count. A substring match let a job id such as `42`
 * pick up the state of `4242`. Columns are read from the header when present
 * (`JobID State ExitCode Elapsed`), else the legacy `id STATE exit:sig` shape.
 */
export function parseYhacctRows(output: string, clusterJobId: string): YhacctRow[] {
  const lines = output.split(/\r?\n/);
  let columns: string[] | null = null;
  const rows: YhacctRow[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^[-\s]+$/.test(trimmed)) continue;
    const parts = trimmed.split(/\s+/);
    if (/^jobid$/i.test(parts[0])) {
      columns = parts.map((p) => p.toLowerCase());
      continue;
    }
    const head = parts[0].split(".")[0];
    if (head !== clusterJobId) continue;
    const at = (name: string, fallback: number) => {
      const i = columns ? columns.indexOf(name) : fallback;
      return i >= 0 && i < parts.length ? parts[i] : "";
    };
    const state = (at("state", 1) || "").toUpperCase();
    const exit = (at("exitcode", 2) || "").match(/^(\d+):(\d+)$/);
    rows.push({
      jobId: parts[0],
      state,
      exitCode: exit ? Number(exit[1]) : null,
      signal: exit ? Number(exit[2]) : null,
      elapsedSec: parseElapsedSeconds(at("elapsed", -1)),
      raw: trimmed,
    });
  }
  return rows;
}

/**
 * Collapse accounting rows into one outcome. A job whose scheduler state is
 * COMPLETED but whose exit code is non-zero failed: its steps wrote nothing
 * trustworthy, and billing it as a success would settle a broken run.
 */
export function summarizeYhacct(
  rows: YhacctRow[],
): { state: JobStatus; elapsedSec: number; exitCode: number | null; found: boolean } {
  if (!rows.length) return { state: "failed", elapsedSec: 0, exitCode: null, found: false };
  const main = rows.find((row) => !row.jobId.includes(".")) ?? rows[0];
  const elapsedSec = Math.max(0, ...rows.map((row) => row.elapsedSec));
  const nonZero = rows.find((row) => row.exitCode !== null && row.exitCode !== 0);
  const state = main.state.replace(/\+$/, "");
  if (/^(CANCELLED|CA)/.test(state)) return { state: "cancelled", elapsedSec, exitCode: main.exitCode, found: true };
  if (/^(FAILED|F|TIMEOUT|TO|NODE_FAIL|NF|OUT_OF_MEMORY|OOM|BOOT_FAIL)/.test(state)) {
    return { state: "failed", elapsedSec, exitCode: nonZero?.exitCode ?? main.exitCode, found: true };
  }
  if (/^(COMPLETED|CD)/.test(state)) {
    if (nonZero) return { state: "failed", elapsedSec, exitCode: nonZero.exitCode, found: true };
    return { state: "completed", elapsedSec, exitCode: main.exitCode ?? 0, found: true };
  }
  if (/^(PENDING|PD|CONFIGURING|CF)/.test(state)) return { state: "queued", elapsedSec, exitCode: null, found: true };
  if (/^(RUNNING|R|COMPLETING|CG)/.test(state)) return { state: "running", elapsedSec, exitCode: null, found: true };
  return { state: "failed", elapsedSec, exitCode: main.exitCode, found: true };
}

/** Best-effort parse of `yhqueue` / `squeue`-like lines for one job id. */
export function parseYhqueueStatus(
  output: string,
  clusterJobId: string,
): { state: JobStatus; raw: string; found: boolean } {
  const lines = output.split(/\r?\n/);
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    // The job id is its own column. `includes` matched 42 inside 4242 and
    // inside any partition, name, or node field that contained the digits.
    if (!parts.some((p) => p === clusterJobId)) continue;
    if (parts.length < 2) continue;
    // Common: JOBID … ST …  — state is often a short token
    const stateTok =
      parts.find((p, i) => i > 0 && /^(PD|R|CG|CD|F|CA|CF|PENDING|RUNNING|COMPLETED|FAILED|CANCELLED)$/i.test(p)) ||
      parts[4] ||
      parts[1];
    return { state: mapYhqueueState(stateTok), raw: line.trim(), found: true };
  }
  return { state: "failed", raw: output.trim().slice(-2000), found: false };
}

export function shellQuote(arg: string) {
  if (/^[a-zA-Z0-9._/=+-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}
