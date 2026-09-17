/**
 * Changsha Tianhe login-node SSH gateway client (on-prem only).
 * Vercel must not hold keys; inject a fake client in unit tests — never invent yh- ids.
 */
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HisConfig } from "@/lib/hpc/his";
import type { JobStatus } from "@/lib/hpc/types";

export type GatewayExecResult = {
  stdout: string;
  stderr: string;
  code: number;
};

export type TianheGatewayClient = {
  /** Lightweight reachability check (e.g. `true` / `pwd`). */
  probe(): Promise<boolean>;
  exec(command: string): Promise<GatewayExecResult>;
};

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
  opts?: { timeoutMs?: number },
): Promise<GatewayExecResult> {
  const timeoutMs = opts?.timeoutMs ?? 30_000;
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK },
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
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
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

/** OpenSSH BatchMode client against a Changsha login node. */
export function createSshGatewayClient(cfg: HisConfig): TianheGatewayClient {
  const target = `${cfg.user}@${cfg.host}`;

  async function ssh(remoteCommand: string, timeoutMs = 30_000): Promise<GatewayExecResult> {
    const id = await resolveIdentityFile(cfg.sshKey);
    try {
      return await runProcess(
        "ssh",
        [
          "-i",
          id.path,
          "-o",
          "BatchMode=yes",
          "-o",
          "StrictHostKeyChecking=accept-new",
          "-o",
          "ConnectTimeout=10",
          "-o",
          "IdentitiesOnly=yes",
          target,
          remoteCommand,
        ],
        { timeoutMs },
      );
    } finally {
      await id.cleanup?.();
    }
  }

  return {
    async probe() {
      const r = await ssh("pwd", 15_000);
      return r.code === 0;
    },
    async exec(command: string) {
      return ssh(command);
    },
  };
}

/** Parse `yhbatch` stdout for a numeric cluster job id. Never invents one. */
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

/** Best-effort parse of `yhqueue` / `squeue`-like lines for one job id. */
export function parseYhqueueStatus(
  output: string,
  clusterJobId: string,
): { state: JobStatus; raw: string; found: boolean } {
  const lines = output.split(/\r?\n/);
  for (const line of lines) {
    if (!line.includes(clusterJobId)) continue;
    const parts = line.trim().split(/\s+/);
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
