import { prisma } from "@/lib/db";

/**
 * L3 self-improvement memory.
 *
 * A failure signature accumulates an additive parameter patch per pipeline.
 * When the same signature recurs, the recorded patch is what the diagnosis
 * layer merges into its proposal — the system remembers what fixed it last
 * time instead of re-deriving it from scratch.
 */

/** Metadata tokens (ids, counters, hashes) never discriminate similar failures. */
const META_TOKENS = new Set([
  "job", "jobs", "task", "run", "attempt", "retry", "retries", "sha", "hash",
  "exit", "code", "err", "id", "yh", "srr", "req",
]);

export function failureSignature(error: string): string {
  const blob = error
    .toLowerCase()
    .replace(/[0-9a-f]{16,}/g, " # ") // sha / cuid / hex tokens
    .replace(/[^a-z0-9\u4e00-\u9fff#]+/g, " ")
    .trim();
  const tokens = blob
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

export async function recordFailureTune(input: {
  pipelineId: string;
  signature: string;
  patch: Record<string, unknown>;
  jobId: string;
}): Promise<void> {
  if (!input.pipelineId || !input.signature) return;
  const keys = Object.keys(input.patch);
  if (keys.length === 0) return;
  const patchJson = JSON.stringify(input.patch);
  const existing = await prisma.paramTune.findUnique({
    where: { pipelineId_signature: { pipelineId: input.pipelineId, signature: input.signature } },
  });
  if (existing) {
    await prisma.paramTune.update({
      where: { id: existing.id },
      data: { hits: { increment: 1 }, lastJobId: input.jobId, patchJson },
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
