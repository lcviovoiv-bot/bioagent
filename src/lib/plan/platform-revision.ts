import { execFile } from "child_process";

let cached: Promise<string> | null = null;

/**
 * Revision of the platform checkout that shipped the Tianhe code.
 * `BIOGENIUS_REVISION` wins (set by the deploy); otherwise ask git once.
 * Returns "unknown" instead of throwing: provenance must never block delivery.
 */
export function platformRevision(): Promise<string> {
  const fromEnv = (process.env.BIOGENIUS_REVISION || "").trim();
  if (fromEnv) return Promise.resolve(fromEnv);
  if (!cached) {
    cached = new Promise<string>((resolve) => {
      execFile("git", ["rev-parse", "HEAD"], { cwd: process.cwd(), timeout: 5000 }, (error, stdout) => {
        const sha = String(stdout || "").trim();
        resolve(!error && /^[0-9a-f]{7,40}$/i.test(sha) ? sha : "unknown");
      });
    });
  }
  return cached;
}
