import { prisma } from "@/lib/db";
import { diagnoseFailurePreferred } from "@/lib/agent/revise";
import { failureSignatureWithFallback, recordFailureTune } from "@/lib/ops/param-tune";
import { LESSONS_ROOT, lessonExistsForJob, searchLessons, writeLesson } from "@/lib/ops/lessons";
import { parseWorkflowMeta } from "@/lib/workflow/stages";
import { frozenRunFactsForJob } from "@/lib/agent/runtime/run-facts";
import type { LessonSourceInput } from "@/lib/rag/corpus";

/**
 * L1 self-improvement: turn a failed job into a sedimented lesson.
 *
 * The automatic path (called from the terminal finalize choke point) is
 * rule-based and synchronous-fast — no LLM on the failure path. LLM
 * enrichment is an explicit on-demand upgrade via POST /api/jobs/[id]/postmortem.
 *
 * Idempotency: one lesson file per jobId; a ops review request is proposed
 * only for the FIRST occurrence of a (pipelineId, signature) — recurrences
 * just reinforce the ParamTune memory. Jobs that fail without an error field
 * derive their signature from the log tail's key lines, so they land in the
 * same tune/review gates instead of leaking out of the loop.
 */

const META_KEYS = new Set(["revisedFromJobId", "revisionReason", "revisionSource"]);

export type PostmortemResult = {
  jobId: string;
  pipelineId: string;
  signature: string;
  title: string;
  markdown: string;
  paramPatch: Record<string, unknown>;
  similar: { jobId: string; title: string; score: number }[];
  created: boolean;
  skipped?: string;
};

export async function buildPostmortem(jobId: string): Promise<PostmortemResult | null> {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) return null;
  const meta = parseWorkflowMeta(job.workflowMetaJson);
  const planParams = (await frozenRunFactsForJob(job.id).catch(() => null))?.params ?? {};

  // Real delivery evidence for the diagnoser — prevents LLM hallucination
  // about what was (not) delivered.
  let artifactsHint = "";
  try {
    const env = JSON.parse(job.agentArtifactsJson || "{}") as {
      manifestComplete?: boolean;
      manifest?: unknown[];
      written?: unknown[];
      referenced?: unknown[];
    };
    artifactsHint = `产物交付：manifestComplete=${String(env.manifestComplete)}，manifest=${env.manifest?.length ?? 0} 条，直传=${env.written?.length ?? 0}，共享引用=${env.referenced?.length ?? 0}`;
  } catch {
    artifactsHint = "产物交付：无记录";
  }

  const proposal = await diagnoseFailurePreferred(
    {
      id: job.id,
      pipelineId: job.pipelineId,
      error: job.error,
      logTail: job.logTail,
      params: planParams,
      sampleCount: undefined,
    },
    { userHint: artifactsHint, disableLlm: process.env.BIOGENIUS_POSTMORTEM_LLM === "0" },
  );

  const signature = failureSignatureWithFallback(job.error, job.logTail);
  const similar = searchLessons(`${job.error} ${job.logTail}`, {
    pipelineId: job.pipelineId,
    limit: 3,
  }).filter((l) => l.jobId !== job.id);

  const paramPatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(proposal.params)) {
    if (!META_KEYS.has(k) && !(k in planParams && planParams[k] === v)) paramPatch[k] = v;
  }

  const lines = [
    `## 现象`,
    ``,
    `- 管线：\`${job.pipelineId}\`（${job.adapter} 适配器，阶段 ${job.workflowStage}）`,
    `- 作业：\`${job.id}\``,
    `- 失败信息：${job.error || "（无 error 字段）"}`,
    job.startedAt ? `- 开始：${job.startedAt.toISOString()}` : "",
    ``,
    `## 证据`,
    ``,
    artifactsHint,
    "```",
    (job.logTail || "(无日志)").slice(-1200),
    "```",
    ``,
    meta.projectLog?.length ? `## PROJECT_LOG（${meta.projectLog.length} 步）` : "",
    meta.projectLog?.length
      ? meta.projectLog
          .slice(-6)
          .map((e) => `- 第${e.step}步 ${e.phase}/${e.status}: ${e.summary}`.trim())
          .join("\n")
      : "",
    ``,
    `## 诊断（${proposal.source === "llm" ? "LLM" : "规则"}）`,
    ``,
    proposal.reason,
    ``,
    Object.keys(paramPatch).length
      ? `## 建议参数修正\n\n\`\`\`json\n${JSON.stringify(paramPatch, null, 2)}\n\`\`\`\n`
      : `## 建议参数修正\n\n（无 — 证据不足以给出确定性参数修正）\n`,
    similar.length
      ? `## 历史相似案例\n\n${similar.map((s) => `- [${s.jobId}] ${s.title}（相关度 ${s.score}）`).join("\n")}\n`
      : "",
  ]
    .filter((s) => s !== "")
    .join("\n");

  return {
    jobId: job.id,
    pipelineId: job.pipelineId,
    signature,
    // Display title is the pipeline id alone: knowledge lists stay clean and
    // the failure context (error, jobId, log) lives inside the doc body.
    title: job.pipelineId,
    markdown: lines,
    paramPatch,
    similar: similar.map((s) => ({ jobId: s.jobId, title: s.title, score: s.score })),
    created: false,
  };
}

/**
 * Push a freshly written lesson into the retrieval index (best-effort).
 *
 * The lesson file on disk is the durable record; the vector row just makes it
 * retrievable immediately. Disabled with the same BIOGENIUS_RAG kill switch as
 * the rest of retrieval, and never allowed to fail the caller.
 */
async function indexLessonToRag(lesson: LessonSourceInput): Promise<void> {
  if (process.env.BIOGENIUS_RAG === "0") return;
  try {
    const { createVectorStore } = await import("@/lib/rag/store");
    const { upsertLessonSource } = await import("@/lib/rag/corpus");
    await upsertLessonSource(createVectorStore(), lesson);
  } catch {
    /* best-effort: the full indexCorpus run is the repair path */
  }
}

/** Choke-point ingest — call from finalizeTerminalJob when status === "failed". */
export async function ingestFailedJob(jobId: string): Promise<PostmortemResult | null> {
  // Opt-in: set BIOGENIUS_SELF_IMPROVE=1 in the serving environment. Test
  // processes and unknown deployments stay completely side-effect free.
  if (process.env.BIOGENIUS_SELF_IMPROVE !== "1") return null;
  try {
    if (lessonExistsForJob(LESSONS_ROOT, jobId)) return null;
    const built = await buildPostmortem(jobId);
    if (!built) return null;

    writeLesson(LESSONS_ROOT, {
      jobId: built.jobId,
      pipelineId: built.pipelineId,
      signature: built.signature,
      title: built.title,
      markdown: built.markdown,
      source: "rule",
    });
    await indexLessonToRag({
      jobId: built.jobId,
      pipelineId: built.pipelineId,
      signature: built.signature,
      source: "rule",
      createdAt: new Date().toISOString(),
      title: built.title,
      markdown: built.markdown,
    });

    await recordFailureTune({
      pipelineId: built.pipelineId,
      signature: built.signature,
      patch: built.paramPatch,
      jobId: built.jobId,
    });

    // Ops review queue: only for the FIRST occurrence of a real (non-empty)
    // signature — recurrences reinforce the tune silently instead of spamming.
    if (built.signature) {
      const known = await prisma.paramTune.findFirst({
        where: { pipelineId: built.pipelineId, signature: built.signature, hits: { gt: 1 } },
      });
      if (!known) {
        const ai = await prisma.adminUser.upsert({
          where: { username: "ai-self-improve" },
          create: {
            id: "ai-self-improve",
            username: "ai-self-improve",
            // Service account; never used for interactive login.
            passwordHash: "!",
            role: "service",
          },
          update: {},
        });
        const { proposeChange } = await import("@/lib/ops/ai-ops");
        await proposeChange({
          proposedById: ai.id,
          action: "lesson.review",
          payload: { jobId: built.jobId, pipelineId: built.pipelineId, signature: built.signature },
          reason: `新失败签名首现：${built.title}`,
        });
      }
    }

    return { ...built, created: true };
  } catch {
    // Self-improvement must never break the failure finalization path.
    return null;
  }
}

/** On-demand LLM-enriched rewrite (never called from the finalize path). */
export async function enrichPostmortem(jobId: string): Promise<PostmortemResult | null> {
  const built = await buildPostmortem(jobId);
  if (!built) return null;
  writeLesson(LESSONS_ROOT, {
    jobId: built.jobId,
    pipelineId: built.pipelineId,
    signature: built.signature,
    title: built.title,
    markdown: built.markdown,
    source: "llm",
  });
  await indexLessonToRag({
    jobId: built.jobId,
    pipelineId: built.pipelineId,
    signature: built.signature,
    source: "llm",
    createdAt: new Date().toISOString(),
    title: built.title,
    markdown: built.markdown,
  });
  return { ...built, created: true };
}
