/**
 * Classify research-model failures so the engine can retry cold-start /
 * network blips without retrying a turn that already executed code.
 */
const TRANSIENT_CODE = /^(timeout|etimedout|econnreset|econnrefused|enotfound|429|502|503|500|unavailable|worker_unreachable|fetch failed|socket hang up|network|eai_again)$/i;

const TRANSIENT_MESSAGE = /timeout|timed out|econnreset|econnrefused|enotfound|socket hang up|fetch failed|429|502|503|503 service|too many requests|temporarily unavailable|worker_unreachable|network error|eai_again/i;

export function isTransientModelError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { name?: unknown; code?: unknown; message?: unknown; status?: unknown };
  const code = typeof record.code === "string" ? record.code : typeof record.status === "number" ? String(record.status) : "";
  if (code && TRANSIENT_CODE.test(code.trim())) return true;
  const message = typeof record.message === "string" ? record.message : "";
  if (message && TRANSIENT_MESSAGE.test(message)) return true;
  const name = typeof record.name === "string" ? record.name : "";
  if (name && TRANSIENT_MESSAGE.test(name)) return true;
  return false;
}

export async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
