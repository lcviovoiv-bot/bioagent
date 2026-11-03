import { AsyncLocalStorage } from "async_hooks";
import { isAbsolute, resolve, sep } from "path";

/** Plot Agent sandbox contract. Freer analysis scripts are not an open product path. */
export const PLOT_SANDBOX = {
  network: "blocked" as const,
  timeoutMs: 120_000,
  fs: "job-work-dir-only" as const,
  allowChildProcess: false,
  allowFreeScript: false,
};

export class SandboxPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxPolicyError";
  }
}

export function assertInsideSandbox(root: string, target: string) {
  const base = resolve(root);
  const full = isAbsolute(target) ? resolve(target) : resolve(base, target);
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (full !== base && !full.startsWith(prefix)) {
    throw new SandboxPolicyError(`sandbox path escape: ${target}`);
  }
  return full;
}

export function withTimeout<T>(ms: number, work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SandboxPolicyError(`sandbox timeout ${ms}ms`)), ms);
  });
  return Promise.race([work(), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const sandboxAls = new AsyncLocalStorage<{ blocked: true }>();
let fetchPatched = false;

function ensureFetchGuard() {
  if (fetchPatched) return;
  fetchPatched = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (sandboxAls.getStore()?.blocked) {
      throw new SandboxPolicyError("sandbox: network blocked");
    }
    return original(input, init);
  }) as typeof fetch;
}

/** Concurrent-safe: only the ALS store is blocked, other requests keep fetch. */
export async function withBlockedNetwork<T>(work: () => Promise<T>): Promise<T> {
  ensureFetchGuard();
  return sandboxAls.run({ blocked: true }, work);
}

export function refuseFreeExec(): never {
  throw new SandboxPolicyError(
    "自由分析脚本未开放。仅允许 Plot 禁网沙箱（作业目录内、无外网、120s 超时）与目录内 Bulk RNA-Seq。",
  );
}
