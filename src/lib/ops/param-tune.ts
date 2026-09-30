import { prisma } from "@/lib/db";

/**
 * L3 self-improvement memory.
 *
 * A failure signature accumulates an additive parameter patch per pipeline.
 * When the same signature recurs, the recorded patch is what the diagnosis
 * layer merges into its proposal — the system remembers what fixed it last
 * time instead of re-deriving it from scratch.
 *
 * The table doubles as the occurrence counter per (pipelineId, signature):
 * signatures with no patch yet still get a row with an empty patch, so the
 * "first occurrence → ops review, recurrence → silent reinforcement" gate in
 * postmortem.ts stays reliable even when the diagnosis has nothing to fix.
 */

/** Metadata tokens (ids, counters, hashes) never discriminate similar failures. */
const META_TOKENS = new Set([
  "job", "jobs", "task", "run", "attempt", "retry", "retries", "sha", "hash",
  "exit", "code", "err", "id", "yh", "srr", "req",
]);

/** Normalize one text blob into the shared failure-signature form. */
function signatureOfBlob(blob: string): string {
  const cleaned = blob
    .toLowerCase()
    .replace(/[0-9a-f]{16,}/g, " # ") // sha / cuid / hex tokens
    .replace(/[^a-z0-9\u4e00-\u9fff#]+/g, " ")
    .trim();
  const tokens = cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => (/^\d+$/.test(tok) || META_TOKENS.has(tok) ? "#" : tok));
  // Collapse runs of # and trim edge placeholders so trailing metadata
  // ("(job yh-123, retry 2, sha …)") cannot split identical failures apart.
  const collapsed: string[] = [];
  for (const tok of tokens) {
    if (tok === "#" && collapsed[collapsed.length - 1] === "#") continue;
    collapsed.push(tok);
  }
  while (collapsed.length && collapsed[0] === "#") collapsed.shift();
  while (collapsed.length && collapsed[collapsed.length - 1] === "#") collapsed.pop();
  return collapsed.join(" ").slice(0, 200);
}

export function failureSignature(error: string): string {
  return signatureOfBlob(error);
}

/** Lines that carry failure semantics; everything else is progress noise. */
const ERROR_LINE_RE =
  /error|fail|fatal|exception|traceback|panic|denied|refused|timeout|missing|not found|缺少|失败|异常|无法|超时|退出|拒绝/i;

/**
 * Signature with log-tail fallback.
 *
 * Adapters may fail a job without writing `error` (observed on every mock
 * plot-agent failure in production). Those jobs previously fell out of the
 * loop entirely: empty signature → no L3 tune row, no L4 review proposal, only
 * an L1 lesson file nobody was told about. When the error text yields no
 * signature, derive one from the log tail's key lines — error-looking lines
 * first, trailing non-empty lines otherwise — normalized the same way, so the
 * failure still lands in the tune memory and the review queue.
 */
export function failureSignatureWithFallback(error: string, logTail: string): string {
  const direct = failureSignature(error);
  if (direct) return direct;
  const lines = (logTail || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return "";
  const keyLines = lines.filter((l) => ERROR_LINE_RE.test(l));
  const chosen = (keyLines.length ? keyLines : lines.slice(-3)).slice(-3);
  const signatures: string[] = [];
  for (const line of chosen) {
    const sig = signatureOfBlob(line);
    if (sig && !signatures.includes(sig)) signatures.push(sig);
  }
  return signatures.join(" | ").slice(0, 200);
}

export async function recordFailureTune(input: {
  pipelineId: string;
  signature: string;
  patch: Record<string, unknown>;
  jobId: string;
}): Promise<void> {
  if (!input.pipelineId || !input.signature) return;
  const patchJson = JSON.stringify(input.patch ?? {});
  const existing = await prisma.paramTune.findUnique({
    where: { pipelineId_signature: { pipelineId: input.pipelineId, signature: input.signature } },
  });
  if (existing) {
    await prisma.paramTune.update({
      where: { id: existing.id },
      data: {
        hits: { increment: 1 },
        lastJobId: input.jobId,
        // A later diagnosis may have found a real patch; never regress to {}.
        ...(Object.keys(input.patch ?? {}).length ? { patchJson } : {}),
      },
    });
  } else {
    await prisma.paramTune.create({
      data: {
        pipelineId: input.pipelineId,
        signature: input.signature,
        patchJson,
        hits: 1,
        lastJobId: input.jobId,
      },
    });
  }
}

/** The remembered patch for a failure signature, or null when new. */
export async function tunedParamsFor(
  pipelineId: string,
  signature: string,
): Promise<Record<string, unknown> | null> {
  if (!pipelineId || !signature) return null;
  const tune = await prisma.paramTune.findUnique({
    where: { pipelineId_signature: { pipelineId, signature } },
  });
  if (!tune) return null;
  try {
    const patch = JSON.parse(tune.patchJson || "{}") as Record<string, unknown>;
    return Object.keys(patch).length ? patch : null;
  } catch {
    return null;
  }
}
