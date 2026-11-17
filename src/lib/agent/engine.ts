import { resolveContextCompactionConfig, describeContextCompactionPolicy, type CompactionAudit } from "./context-compaction";
import {
  runScientificDialogue,
  shouldSkipA1AfterClarifyFirst,
  wantsAnalysisClarifyFirst,
  type DialogueThinking,
} from "@/lib/agent/scientific-dialogue";
import {
  buildAssistantTrace,
  traceEventsFromA1,
  traceEventsFromThinking,
  TRACE_VERSION,
  type TraceEvent,
} from "@/lib/agent/chat-trace";
import { a1MissingPathMessage } from "@/lib/agent/biomni/a1-config-diagnostics";
import { runStrictA1Turn, strictA1Transport, strictA1WorkerConfig } from "@/lib/agent/biomni/a1-turn";
import {
  A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE,
  KernelA1Error,
  describeKernelInputs,
  describeSkippedKernelInputs,
  formatSkippedKernelInputNotice,
  kernelA1Config,
  kernelInputMaxBytes,
  KERNEL_DELIVERY_REQUIREMENT,
  shouldAppendDeliveryRequirement,
  stageKernelProjectFiles,
  type KernelSkippedInput,
} from "@/lib/agent/biomni/a1-kernel-transport";
import {
  appendKernelResultSection,
  artifactHref,
  collectKernelTurnArtifacts,
  formatKernelResultSection,
  snapshotKernelWorkdir,
  type KernelArtifact,
} from "@/lib/agent/biomni/kernel-artifacts";
import { redactKernelPaths } from "@/lib/agent/biomni/kernel-paths";
import { AI_DISCLOSURE_AI_GENERATED } from "@/lib/agent/ai-disclosure";
import type { A1Event } from "@/lib/agent/biomni/a1-loop";
import { resolveLlmConfig } from "@/lib/agent/llm-client";
import { resolveTierModel, type ModelTier } from "@/lib/agent/biomni/model-tier";
import { dialogueModelSnapshot } from "@/lib/agent/dialogue-model-snapshot";
import { researchAnswersForTurn } from "@/lib/agent/clarification-context";
import { classifyProjectFile } from "@/lib/agent/project-file-kind";
import { createA1RunProposal } from "@/lib/agent/runtime/a1-proposal";
import { runCardRowFromRun, runCardRowFromSpec, type RunCardRow } from "@/lib/agent/runtime/run-card";
import { a1InputBindingEnabled } from "@/lib/agent/runtime/a1-input-binding";
import { AgentModelHttpError, agentChatMode, completeAgentModel, postAgentModel, type ModelMessage as LlmMessage } from "@/lib/agent/model-http";
import { loadAttachmentImages, resolveAttachmentMeta, visionUserContent } from "@/lib/agent/attachment-images";
import { open, readFile } from "fs/promises";
import { join, resolve, sep } from "path";
import { prisma } from "@/lib/db";
import { frozenRunFactsForJob } from "@/lib/agent/runtime/run-facts";
import { addTokenFen } from "@/lib/billing/wallet";
import { recordSubscriptionUsage } from "@/lib/billing/pro-subscription";
import { ensureProject, type PlanSpecInput, type ResolvedPlanSpec } from "@/lib/hpc/jobs";
import { extractPdfText } from "@/lib/literature/pdf";
import {
  draftPaperReproductionPlan,
  extractPaperSignals,
  isPaperReadingIntent,
  isPaperReproductionIntent,
  type PaperSignals,
} from "@/lib/literature/reproduce";
import {
  COMING_SOON,
  HUMAN_GENETICS_REFUSAL,
  PIPELINES,
  catalogListItems,
  userRunnablePipelineLabel,
  defaultPlanSteps,
  getPipeline,
  pipelinePriceFen,
} from "@/lib/pipelines/catalog";
import { hubHierarchyParams } from "@/lib/pipelines/hub-hierarchy";
import { bioskillsForPipeline } from "@/lib/agent/bioskills-retrieve";
import { pipelinePlanMetadata } from "@/lib/agent/plan-metadata";
import { classifyZhishengQuery } from "@/lib/agent/classify";
import {
  chainStepLabels,
  chainStepsByGroup,
  chainStepsToBiogeniusPlan,
} from "@/lib/agent/chain-templates";
import { decomposeQuery } from "@/lib/agent/decompose-query";
import { loadConversationHistory, type HistoryTurn } from "@/lib/agent/history";
import {
  buildClarificationCard,
  clarificationReply,
  decideDialogueHeuristic,
  emptyFacts,
  detectLanguage,
  explainFallback,
  familyFromTopic,
  isBareContinuation,
  researchAnswerContext,
  type DecideInput,
  type DialogueDecision,
  type DialogueFamily,
  type DialogueSlotId,
  type ProjectFacts,
} from "@/lib/agent/dialogue-policy";
import {
  answeredSlotsForTopic,
  claimClarificationSubmission,
  completeClarificationSubmission,
  listClarificationRecords,
  liveCard,
  releaseClarificationClaim,
  supersedePendingCards,
  type ClaimResult,
} from "@/lib/agent/clarification-state";
import { recoverProcessingTurn } from "@/lib/agent/clarification-recovery";
import {
  type ClarificationAnswer,
  type ClarificationCard,
  type ClarificationErrorCode,
  type ClarificationState,
} from "@/lib/agent/clarification-contract";
import { DATA_TOOL_NAMES, dataToolSchemas, runDataTool, type DataToolContext, type DataToolName } from "@/lib/agent/data-tools";
import { biomniCatalogDigest, biomniTool, biomniToolSchemas, runBiomniTool } from "@/lib/agent/biomni/registry";
import { retrieveResources, formatRetrievalAsSuggestions } from "@/lib/agent/biomni/resource-retriever";
import { formatCitations, type KnowHowHit } from "@/lib/agent/knowhow";
import { retrieveContext, toKnowHowHits } from "@/lib/rag/index";
import { gpuTierLabel } from "@/lib/pipelines/analysis-chain";
import {
  externalDepBadges,
  externalDepNote,
  mergeExternalDeps,
} from "@/lib/pipelines/external-deps";
import { retrieveMetaIntent, selectPipelineFromQuery } from "@/lib/agent/retrieve";
import { diagnoseFailurePreferred, isReviseIntent, type FailedJobSnapshot } from "@/lib/agent/revise";
import { applyRunUtterance, classifyRunUtterance, scrubUncommittedRunClaims } from "@/lib/agent/run-utterance";
import { startChatRun, type RunStartOutcome } from "@/lib/agent/chat-autostart";
import { summarizePlan } from "@/lib/plan/summary";
import { PLAN_LIST_STYLE_PROMPT, rewritePlanMarkdownTables } from "@/lib/plan/present";
import { creditsFromFen, estimateFrozenFen } from "@/lib/money";
import { projectDataReport, profileTableFile } from "@/lib/data/profile";
import { pairFastqFiles, fastqPairSummary } from "@/lib/data/fastq";
import { isFastqFilename } from "@/lib/files";
import { summarizeDataReport } from "@/lib/data/summarize";
import { listInspectionFiles, listProjectPdfs, loadProjectFilesForChat } from "@/lib/uploads/project-files";
import { isWorkbenchMode, type WorkbenchMode } from "@/lib/workbench/mode";
import { AGENT_SELF_INTRO } from "@/lib/brand";
import { taskTitleFromQuery } from "@/lib/workbench/tasks";

/**
 * Kernel paths are a server-layout detail, but the captured Biomni sessions
 * show the A1 text exactly as the model produced it, so redaction is opt-in:
 * set `A1_REDACT_KERNEL_PATHS=1` to rewrite `/var/lib/...` paths again. When
 * the switch is off (default) the stored trace, the SSE frames and the reply
 * carry the upstream text verbatim.
 */
const REDACT_A1_KERNEL_PATHS = process.env.A1_REDACT_KERNEL_PATHS === "1";

/**
 * Display-only redaction for persisted A1 events: observation/solution text
 * quotes kernel paths, which must not reach the browser. Executed code keeps its
 * bytes (it is the reproducible trace); the trace view redacts it on render.
 */
function redactA1EventPaths(event: A1Event): A1Event {
  if (!REDACT_A1_KERNEL_PATHS) return event;
  if (event.type === "execute") return event;
  if (event.type === "thinking" || event.type === "observation" || event.type === "solution" || event.type === "parse_error") {
    return { ...event, text: redactKernelPaths(event.text) };
  }
  return event;
}

/** Same switch for the assistant reply text. */
function redactA1Reply(reply: string): string {
  return REDACT_A1_KERNEL_PATHS ? redactKernelPaths(reply) : reply;
}

export type ChatCard =
  | {
      kind: "plan";
      plan: {
        id: string;
        pipelineId: string;
        name: string;
        status: string;
        cpus: number;
        memMb: number;
        timeSec: number;
        sampleCount: number;
        estimateFen: number;
        estimateCredits: string;
        steps: string[];
        params: Record<string, unknown>;
      };
    }
  | {
      kind: "pipelines";
      items: {
        id: string;
        name: string;
        description: string;
        comingSoon?: boolean;
        priceCopy?: string;
        domain?: string;
      }[];
    }
  | { kind: "wallet"; availableFen: number; frozenFen: number }
  | { kind: "job"; jobId: string; status: string; logTail: string }
  /** A1 run started from this conversation; status is a snapshot, not a stream. */
  | { kind: "run"; runId: string; status: string }
  | { kind: "notice"; tone: "warn" | "info"; text: string }
  | { kind: "citations"; docs: { id: string; title: string; snippet: string }[] }
  | {
      kind: "upgrade_draft";
      pipelineId: string;
      name: string;
      reason: string;
      sampleCount?: number;
      params?: Record<string, unknown>;
    }
  | {
      kind: "data_qa";
      headline: string;
      readyFor: string[];
      items: { name: string; detectedKind: string; summary: string; issues: { level: string; message: string }[] }[];
    }
  /** Server-authored dynamic questionnaire. At most one per assistant message. */
  | ClarificationCard;

export type AgentProgress = { phase: string; label: string; detail?: string };

/** A claimed clarification answer, already validated against the stored card. */
export type ClarificationTurn = {
  cardId: string;
  submissionId: string;
  /** Claim generation that authorised this turn; persisted with the result. */
  claimId: string;
  answers: ClarificationAnswer[];
  canonicalHash: string;
  /** Human-readable rendering of the answers (persisted as the user turn). */
  summary: string;
  topic: string;
};

/**
 * Raised when a draft-producing path is reached without a proposal-ready turn.
 *
 * This is the root-cause guard: `if (!utterance)` used to run the whole keyword
 * cascade even after the model had answered, so a knowledge question could end
 * in a draft. Every drafting path stops here, so a non-propose turn cannot
 * create a run that the user never asked for.
 */
export class ProposalNotReadyError extends Error {
  constructor(readonly decision: DialogueDecision) {
    super(
      decision.language === "en"
        ? "I need one more detail before drafting a plan, so nothing was created and no credits were frozen. Tell me the missing item and I will draft from your real data."
        : "还差一项关键信息才能起草计划，所以本轮没有创建计划、也没有冻结积分。补充后我会按真实数据起草。",
    );
    this.name = "ProposalNotReadyError";
  }
}

/**
 * Fault-injection seam for the deterministic crash-window tests
 * (CTRL-230-finalization). Empty in production.
 *
 * Tests push a named point to force the turn to throw exactly where a process
 * death would occur — after the assistant result is durable but before old-card
 * cleanup ("card-cleanup") or plan thread binding ("plan-bind"). The claim must
 * then stay `processing`, and a retry must finish from the durable result
 * without re-running the model, re-drafting a plan or charging again.
 */
export const clarificationFinalizeFaults = new Set<"plan-bind" | "card-cleanup">();

export async function runZhisheng(input: {
  query: string;
  userId: string;
  conversationId?: string;
  /**
   * Q1: project-file IDs of the uploads the user attached to THIS message.
   * The kernel stages exactly these files instead of guessing from the query.
   */
  attachmentIds?: string[];
  /** Skill slugs attached in the composer; resolved to SKILL.md server-side. */
  skills?: string[];
  /** Workbench entry mode — same confirm gate; changes retrieve vs draft aggressiveness. */
  mode?: WorkbenchMode;
  /** Plan the workbench is showing, so 「确认计划」locks that draft. */
  /** The run this turn is focused on, when the user names one. */
  runId?: string;
  /**
   * The HTTP request that carried this turn. Required to start a plan: the A1
   * approval re-uses it for session and billing authority — the engine alone
   * never freezes credits.
   */
  billingRequest?: Request;
  /**
   * Biomni-style start: a plan drafted in this turn is locked and submitted
   * immediately instead of waiting for a task-card approval. The chat routes
   * pass `BIOGENIUS_CHAT_AUTO_START !== "0"`; direct callers (tests, CLI) keep
   * the explicit two-step path.
   */
  autoStart?: boolean;
  /**
   * WP7-a: requested model tier (standard/fast/max). Absent means `standard`.
   * A deployment maps each tier to a model through `BIOAGENT_MODEL_*`; when the
   * tier has no override the resolved engine config is used unchanged.
   */
  modelTier?: ModelTier;
  /** Present only on a claimed clarification submission turn. */
  clarification?: ClarificationTurn;
  onProgress?: (event: AgentProgress) => void;
  /** Live stream of visible reasoning steps for this turn. */
  onThinking?: (step: DialogueThinking) => void;
  /** Strict A1 events (thinking / execute / observation / solution). */
  onA1Event?: (event: A1Event) => void;
  /**
   * Normalized live trace rows not covered by the existing thinking/a1 frames
   * (native tool calls/results). Persisted traceEvents always carry the full
   * superset, including plan/citation/answer rows.
   */
  onTrace?: (event: TraceEvent) => void;
  signal?: AbortSignal;
}): Promise<{
  reply: string;
  cards: ChatCard[];
  conversationId: string;
  mode?: WorkbenchMode;
  decision: { action: DialogueDecision["action"]; family: DialogueDecision["family"]; missing: DialogueSlotId[]; source: DialogueDecision["source"] };
  clarificationState?: ClarificationState;
  thinking?: DialogueThinking[];
  a1Events?: A1Event[];
  /** Kernel results collected this turn (already copied into the workspace). */
  artifacts?: Array<{
    fileId: string;
    name: string;
    relPath: string;
    mime: string;
    size: number;
    kind: "plot" | "output";
    href: string;
  }>;
  traceEvents?: TraceEvent[];
}> {
  if (input.signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
  const mode: WorkbenchMode | undefined = isWorkbenchMode(input.mode) ? input.mode : undefined;
  let conv = input.conversationId
    ? await prisma.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId } })
    : null;
  const project = conv?.projectId
    ? await prisma.project.findFirstOrThrow({ where: { id: conv.projectId, userId: input.userId } })
    : await ensureProject(input.userId);
  if (!conv)
    conv = await prisma.conversation.create({
      data: { userId: input.userId, projectId: project.id, title: taskTitleFromQuery(input.query) },
    });

  // Bind historical projectless threads once; never borrow a different
  // project's uploads for a thread that already owns its project context.
  if (!conv.projectId) {
    await prisma.conversation.updateMany({ where: { id: conv.id, userId: input.userId, projectId: null }, data: { projectId: project.id } });
    conv = await prisma.conversation.findFirstOrThrow({ where: { id: conv.id, userId: input.userId, projectId: project.id } });
  }

  // Read the transcript BEFORE recording this turn, so the window handed to the
  // model is exactly the prior conversation (no duplicated current query).
  const history = await loadConversationHistory({ conversationId: conv.id, userId: input.userId });
  input.onProgress?.({ phase: "context", label: "已读取项目与会话" });

  // Accept either env name for the LLM key (matches hasLlmApiKeyConfigured /
  // summarize.ts); the chat entry previously hardcoded DEEPSEEK_API_KEY, so a
  // deployment configuring only LLM_API_KEY never woke the LLM in chat.
  // BIOGENIUS_CHAT_LLM=0 force-disables the LLM (rule replies only) — used by
  // tests that assert on deterministic canned text and by ops wanting a
  // deterministic assistant.
  const llmDisabled = process.env.BIOGENIUS_CHAT_LLM === "0";
  const modelDriven = !llmDisabled;

  // Real project state for the turn plan: never inferred from the transcript.
  const facts = await collectDialogueFacts(project.id, input.userId);
  const answeredSlots = (input.clarification?.answers ?? []).map((answer) => answer.questionId as DialogueSlotId);
  // WB1A multi-turn continuity: a bare continuation ("继续/开始吧") resumes the
  // conversation's clarification topic — its family hint plus the answers that
  // topic already had — so an answered-card-then-uploaded flow can proceed
  // instead of classifying from zero and stalling on meta/inspect. Facts are
  // re-collected fresh above, so the resume only inherits the topic and its
  // persisted answers, never stale data. Anything else classifies fresh and a
  // switched topic never inherits.
  let resumedAnswers: ClarificationAnswer[] = [];
  let resumedSlots: DialogueSlotId[] = [];
  let continuationHint: DialogueFamily | undefined;
  if (!input.clarification && isBareContinuation(input.query)) {
    const records = await listClarificationRecords({ conversationId: conv.id, userId: input.userId });
    const live = liveCard(records);
    const last = records.at(-1);
    const target = live ?? (last && last.record.status === "submitted" ? last : undefined);
    // A knowledge/inspection turn may change topics without creating a new
    // clarification card. Looking only at clarification records revives the
    // older analysis. Bind continuation to the latest durable assistant turn;
    // SQLite insertion order also avoids equal-createdAt ambiguity.
    const [latestAssistant] = await prisma.$queryRaw<{ payload: string }[]>`
      SELECT payload FROM Message
      WHERE conversationId = ${conv.id} AND role = 'assistant'
      ORDER BY rowid DESC LIMIT 1
    `;
    let latestTopicMatches = false;
    if (target && latestAssistant) {
      try {
        const payload = JSON.parse(latestAssistant.payload);
        latestTopicMatches = payload?.dialogueTopic === target.record.topic
          || payload?.clarification?.cardId === target.card.id
          || payload?.clarificationResult?.cardId === target.card.id;
      } catch { /* Unknown historical payload cannot prove a live topic. */ }
    }
    if (target && latestTopicMatches) {
      const persisted = await answeredSlotsForTopic({
        conversationId: conv.id,
        userId: input.userId,
        topic: target.record.topic,
      });
      resumedAnswers = persisted.answers;
      resumedSlots = persisted.questionIds as DialogueSlotId[];
      continuationHint = familyFromTopic(target.record.topic);
    }
  }
  if (input.clarification) {
    const persisted = await answeredSlotsForTopic({
      conversationId: conv.id, userId: input.userId, topic: input.clarification.topic,
      currentCardId: input.clarification.cardId,
    });
    resumedAnswers = persisted.answers.filter(answer => !answeredSlots.includes(answer.questionId as DialogueSlotId));
    resumedSlots = resumedAnswers.map(answer => answer.questionId as DialogueSlotId);
  }
  const decideInput: DecideInput = {
    query: input.query,
    facts,
    answeredSlots: [...new Set([...answeredSlots, ...resumedSlots])],
    answers: [...(input.clarification?.answers ?? []), ...resumedAnswers],
    ...(input.clarification || continuationHint
      ? {
          familyHint: continuationHint ?? familyFromTopic(input.clarification?.topic),
          fromClarification: true,
        }
      : {}),
    mode,
  };
  // All configured/live scientific dialogue uses one model-owned research
  // cycle. The finite workflow classifier is explicit offline compatibility.
  let decision: DialogueDecision = modelDriven ? {
    action: "inspect", family: "research", topic: `research:${conv.id}`,
    language: detectLanguage(input.query), missing: [], reason: "model-owned research dialogue", source: "model",
  } : decideDialogueHeuristic(decideInput);
  const researchRecords = modelDriven
    ? await listClarificationRecords({ conversationId: conv.id, userId: input.userId }) : [];
  const researchAnswers = modelDriven ? researchAnswersForTurn({
    records: researchRecords, topic: decision.topic,
    currentCardId: input.clarification?.cardId, answers: input.clarification?.answers,
  }) : [];
  const previousResearchCard = input.clarification
    ? researchRecords.find(record => record.card.id === input.clarification?.cardId)
    : researchRecords.filter(record => record.record.topic === decision.topic).at(-1);
  const researchGoal = (input.clarification || isBareContinuation(input.query))
    ? previousResearchCard?.record.contextGoal || input.query : input.query;
  input.onProgress?.({ phase: "intent", label: modelDriven ? "正在理解研究目标与上下文" : "已判定本轮是回答、查看还是起草", detail: decision.reason });

  const turnAttachments = input.clarification
    ? []
    : await resolveAttachmentMeta(project.id, input.attachmentIds).catch(() => []);
  const userMessage = await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: "user",
      content: input.clarification?.summary?.trim() || input.query,
      ...(input.clarification
        ? {
            payload: JSON.stringify({
              clarificationSubmission: {
                cardId: input.clarification.cardId,
                submissionId: input.clarification.submissionId,
                claimId: input.clarification.claimId,
                schemaVersion: 2,
                answers: input.clarification.answers,
                canonicalHash: input.clarification.canonicalHash,
                at: new Date().toISOString(),
              },
            }),
          }
        : turnAttachments.length
          ? {
              payload: JSON.stringify({
                attachmentIds: turnAttachments.map((file) => file.id),
                attachments: turnAttachments,
              }),
            }
          : {}),
    },
  });

  // The A1 sandbox mounts nothing from the cloud drive: only approved inputs
  // arrive, as read-only /inputs/<alias>. The agent therefore cannot enumerate
  // the researcher's uploads from its filesystem, and 「检查我刚上传的数据」 used
  // to end in 「数据没到」. Hand it the owner-scoped inventory so it answers from
  // real uploads instead of concluding the upload failed.
  const driveFiles = await prisma.projectFile.findMany({
    where: { projectId: project.id },
    orderBy: { createdAt: "desc" },
    take: A1_DRIVE_INVENTORY_LIMIT,
    // No relPath: the sandbox cannot use a blob path, and the goal text is
    // persisted and shipped to the worker — keep it to what the agent needs.
    select: { name: true, kind: true, size: true, createdAt: true },
  });
  const driveFileCount = await prisma.projectFile.count({ where: { projectId: project.id } });
  const a1ResearchContext = {
    family: decision.family, answers: modelDriven ? researchAnswers : researchAnswerContext(decideInput.answers ?? []),
    ...(modelDriven ? { researchGoal } : {}),
    files: { counts: facts.countsFiles, metadata: facts.metadataFiles, deTables: facts.deTables, tables: facts.otherTables, pdfs: facts.pdfs },
    cloudDrive: {
      fileCount: driveFileCount,
      recentFiles: driveFiles.map((file) => ({
        name: file.name,
        kind: file.kind,
        sizeBytes: String(file.size),
        uploadedAt: file.createdAt.toISOString(),
      })),
      note: "云盘文件清单（仅元数据）。A1 沙箱不会自动挂载这些字节；只有绑定为输入后，才会以只读 /inputs/<alias> 出现在执行环境里。清单里有文件不等于执行环境能读到字节。",
    },
    metadataGroupColumn: facts.metadataGroupColumn, metadataGroupCount: facts.metadataGroupCount,
  };
  const cards: ChatCard[] = [];
  let reply = "";
  const thinkingSteps: DialogueThinking[] = [];
  const a1Events: A1Event[] = [];
  /**
   * Real turn events for the persisted trace timeline. Only observed events go
   * in here: A1 protocol events after redaction, native tool calls/results, and
   * provider reasoning notes. No event is synthesized.
   */
  const turnTrace: TraceEvent[] = [];
  const traceRound = () => turnTrace.reduce((max, event) => Math.max(max, typeof event.round === "number" ? event.round : 0), 0);
  /** Files the kernel produced this turn, collected into the project workspace. */
  let kernelArtifacts: KernelArtifact[] = [];
  const q = input.query.trim();
  // A request that explicitly asks to inspect/analyse a drive upload must go
  // through a plan so the sealed input IDs are bound and the worker stages the
  // bytes. Direct A1 chat has no input staging API, so it would search a sandbox
  // that mounts nothing and answer "file not found".
  const driveWorkIntent = !input.clarification && modelDriven && driveFileCount > 0 &&
    /检查|读取|分析|查看|总结|上传|inspect|read|analy[sz]e/i.test(q) &&
    /数据|文件|表格|列名|行数|csv|tsv|vcf|bed|gtf|fasta|fastq|file|data/i.test(q);
  // Token cost is only ever what the provider reported — no default 8, no
  // invented 400-token floor for turns that never called a model.
  let tokenFen = 0;
  let approvedThisTurn = false;
  let modelHandled = false;
  // A clarification answer is research context, not an approval: 「确认/批准」
  // typed inside an answer must never reach the lock-plan path.
  const utterance = input.clarification ? null : classifyRunUtterance(q);
  if (utterance) {
    // Deterministic lock/approve. Do not let the model claim the job is queued.
    const outcome = await applyRunUtterance({
      query: q,
      userId: input.userId,
      conversationId: conv.id,
      runId: input.runId,
      billingRequest: input.billingRequest,
    });
    if (outcome) {
      reply = outcome.reply;
      approvedThisTurn = outcome.approved;
      if (outcome.plan) {
        const labels = outcome.steps.length ? outcome.steps : summarizePlan(outcome.plan).steps.map((s) => s.label);
        cards.push(toPlanCard(outcome.plan, labels));
      }
      if (outcome.job) {
        cards.push({
          kind: "job",
          jobId: outcome.job.id,
          status: outcome.job.status,
          logTail: outcome.job.logTail,
        });
      }
      if (outcome.run) {
        cards.push({ kind: "run", runId: outcome.run.id, status: outcome.run.status });
      }
    }
  } else if (modelDriven) {
    modelHandled = true;
    const a1Transport = strictA1Transport();
    try {
      if (a1Transport === "kernel" && !kernelA1Config()) {
        throw new Error("a1_kernel_configuration_unavailable");
      }
      const worker = a1Transport === "loop" ? strictA1WorkerConfig(conv.id) : undefined;
      if (a1Transport === "loop" && !worker) {
        throw new Error("a1_worker_configuration_unavailable");
      }
      const inventory = await loadProjectFilesForChat(project.id);
      // Persist before dispatch, and use the same resolved config for every round.
      // WP7-a: a configured tier overrides only the model name; every other
      // field (provider, endpoint, credential, bounds) stays from the one
      // engine config. An unset tier leaves the config untouched, so `standard`
      // with no deployment override is byte-identical to pre-tier behaviour.
      const baseModelConfig = resolveLlmConfig();
      const tierModel = resolveTierModel(input.modelTier);
      const modelConfig =
        tierModel.source === "env" ? { ...baseModelConfig, model: tierModel.model } : baseModelConfig;
      const modelSnapshot = dialogueModelSnapshot(modelConfig);
      const userPayload = userMessage.payload ? JSON.parse(userMessage.payload) : {};
      const contextCompaction = resolveContextCompactionConfig();
      const contextCompactionPolicy = describeContextCompactionPolicy(contextCompaction);
      const contextCompactionEvents: Array<CompactionAudit & { round: number }> = [];
      await prisma.message.update({ where: { id: userMessage.id }, data: {
        payload: JSON.stringify({ ...userPayload, dialogueModelSnapshot: modelSnapshot, contextCompactionPolicy, contextCompactionEvents }),
      } });
      type ScientificTurn = {
        reply: string;
        totalTokens: number;
        thinking?: DialogueThinking[];
        clarification?: ClarificationCard;
      };
      const runDialogue = async (): Promise<ScientificTurn> => {
        const visionImages = await loadAttachmentImages(project.id, input.attachmentIds).catch(() => []);
        return runScientificDialogue({
          query: q, history, mode, signal: input.signal, onProgress: input.onProgress, config: modelConfig,
          skills: input.skills,
          ...(visionImages.length
            ? {
                queryContentParts: (() => {
                  const parts = visionUserContent(q, visionImages);
                  return Array.isArray(parts) ? parts : undefined;
                })(),
              }
            : {}),
          onThinking: (step) => {
            thinkingSteps.push(step);
            // Visible provider reasoning is part of the persisted trace. The live
            // UI already receives the "thinking" frame, so this is stored only.
            turnTrace.push(...traceEventsFromThinking([step]));
            input.onThinking?.(step);
          },
          onTrace: (event) => {
            // Native tool calls/results have no other live frame; forward them to
            // the SSE writer and keep them for the persisted timeline.
            turnTrace.push(event);
            input.onTrace?.(event);
          },
          contextCompaction,
          onCompaction: async audit => {
            contextCompactionEvents.push({ ...audit, round: contextCompactionEvents.length });
            await prisma.message.update({ where: { id: userMessage.id }, data: {
              payload: JSON.stringify({ ...userPayload, dialogueModelSnapshot: modelSnapshot, contextCompactionPolicy, contextCompactionEvents }),
            } });
          },
          onUsage: totalTokens => { tokenFen = totalTokens > 0 ? Math.ceil(totalTokens / 200) : 0; },
          context: {
            ...a1ResearchContext,
            preferredLanguage: detectLanguage(researchGoal),
            projectId: project.id,
            inventoryTotal: inventory.total,
            inventory: inventory.files.map(file => ({ id: file.id, name: file.name, kind: file.kind, relPath: file.relPath, sizeBytes: String(file.size) })),
            fastqSamples: facts.fastqSamples,
            observedGroups: { column: facts.metadataGroupColumn, count: facts.metadataGroupCount },
            ...(visionImages.length
              ? { attachedImages: visionImages.map((image) => ({ id: image.id, name: image.name, mime: image.mime, sizeBytes: image.size })) }
              : {}),
          },
          runTool: (name, args) => dispatchAgentTool(name, args, {
            projectId: project.id, userId: input.userId, conversationId: conv.id,
            query: researchGoal, researchContext: a1ResearchContext,
            mayDraft: mode !== "explore" && mode !== "catalog", signal: input.signal,
            onProposal: async (runId) => {
              // A routed tool drafts by creating the run itself, so the card is
              // projected from that run's sealed revision 1.
              const proposal = await prisma.agentRun.findFirstOrThrow({ where: { id: runId, userId: input.userId, projectId: project.id, conversationId: conv.id }, select: { id: true, status: true } });
              const row = await runCardRowFromRun(proposal);
              if (row) cards.push(toPlanCard(row, defaultPlanSteps(getPipeline(row.pipelineId))));
            },
          }),
        });
      };
      let scientific: ScientificTurn | undefined;
      // Biomni Lab sequence: clarify → propose plan → (autoStart or push) run.
      // 1) Fresh analysis turn: scientific dialogue first (questionnaire / plan).
      // 2) Questionnaire Submit: dialogue again to draft the plan — never jump
      //    straight into kernel execute (that skipped the plan card).
      if (a1Transport !== "off" && input.clarification) {
        scientific = await runDialogue();
      } else if (
        a1Transport !== "off" &&
        !input.clarification &&
        !decideInput.fromClarification &&
        researchAnswers.length === 0 &&
        wantsAnalysisClarifyFirst(q) &&
        !isBareContinuation(q)
      ) {
        try {
          scientific = await runDialogue();
        } catch (error) {
          // Clarify-first is best-effort. If the scientific model is down,
          // fall through to A1/kernel instead of aborting the whole turn
          // (e.g. CI four-turn kernel regressions with no dialogue provider).
          console.error("clarify_first_dialogue_failed", {
            code: error instanceof Error ? error.name : typeof error,
            message: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
          });
          scientific = undefined;
        }
      }
      // Soft skip: a successful clarify-first dialogue (even reply-only, with
      // no clarification/plan card) owns this turn — do not also run A1.
      // Intake Submit always skips A1 this turn so the plan can be proposed.
      const skipA1ThisTurn = shouldSkipA1AfterClarifyFirst({
        scientific,
        hasPlanCard: cards.some((card) => card.kind === "plan"),
        clarificationSubmitted: Boolean(input.clarification),
      });
      if (a1Transport !== "off" && !skipA1ThisTurn) {
        // Kernel turns execute in the kernel's own work dir: stage this turn's
        // inputs, record the work dir before the turn, and collect what the turn
        // produced afterwards so results reach the workspace, /api/files and the
        // results dock instead of living only on the kernel host.
        let stagedInputs: string[] = [];
        let skippedInputs: KernelSkippedInput[] = [];
        let kernelInputLimit = kernelInputMaxBytes();
        let kernelSnapshot: Awaited<ReturnType<typeof snapshotKernelWorkdir>> = null;
        let kernelQuery = q;
        if (a1Transport === "kernel") {
          const staging = await stageKernelProjectFiles(project.id, {
            query: q,
            attachmentIds: input.attachmentIds,
            conversationId: conv.id,
          }).catch((error) => {
            // Per-file failures are reported through `skipped`; reaching this
            // catch means the selection/staging itself broke. Keep the turn
            // alive, but never lose the only evidence of why it had no inputs.
            console.error("a1_kernel_staging_failed", {
              code: error instanceof Error ? error.name + ":" + error.message.slice(0, 120) : typeof error,
            });
            return { staged: [], skipped: [], maxBytes: kernelInputMaxBytes() };
          });
          stagedInputs = staging.staged;
          skippedInputs = staging.skipped;
          kernelInputLimit = staging.maxBytes;
          const facts = [
            await describeKernelInputs(project.id, stagedInputs).catch(() => ""),
            // Q1: an over-limit attached input is a reported fact, never a silent skip.
            describeSkippedKernelInputs(skippedInputs, kernelInputLimit),
          ]
            .filter(Boolean)
            .join("\n\n");
          // Q3: only ask for a deliverable when this turn has attachments or the
          // user explicitly asked for a 图/表/文件. Otherwise a greeting or a
          // "你确定吗" follow-up re-runs the analysis and re-plots for nothing.
          const guidance = shouldAppendDeliveryRequirement(q, input.attachmentIds?.length ?? 0)
            ? KERNEL_DELIVERY_REQUIREMENT
            : "";
          kernelQuery = [q, facts, guidance].filter(Boolean).join("\n\n");
          kernelSnapshot = await snapshotKernelWorkdir(conv.id).catch(() => null);
        } else if (turnAttachments.some((file) => /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(file.name))) {
          // Loop transport has no kernel staging: still name the images and demand
          // visual reading so a paste is not silently ignored (Biomni vision parity).
          const imageLines = turnAttachments
            .filter((file) => /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(file.name))
            .map(
              (file) =>
                `- ${file.name}（${file.sizeBytes} 字节，路径 ${file.relPath}）：请打开并视觉解读图中内容（坐标轴、聚类、颜色、图例、数值标注），不要只复述文件名。`,
            );
          kernelQuery = [
            q,
            ["【本轮图片附件（请视觉解析）】", ...imageLines].join("\n"),
          ]
            .filter(Boolean)
            .join("\n\n");
        }
        const strictTurn = await runStrictA1Turn({
          query: kernelQuery,
          conversationId: conv.id,
          history,
          context: {
            ...a1ResearchContext,
            preferredLanguage: detectLanguage(researchGoal),
            projectId: project.id,
            inventoryTotal: inventory.total,
            inventory: inventory.files.map(file => ({ id: file.id, name: file.name, kind: file.kind, relPath: file.relPath, sizeBytes: String(file.size) })),
            fastqSamples: facts.fastqSamples,
            observedGroups: { column: facts.metadataGroupColumn, count: facts.metadataGroupCount },
          },
          worker,
          config: modelConfig,
          signal: input.signal,
          kernelInputFiles: stagedInputs,
          onEvent: (event) => {
            a1Events.push(event);
            input.onA1Event?.(event);
          },
        });
        // Live SSE already received raw token deltas. Persist the compact
        // per-round transcript instead of thousands of one-token events.
        // Kernel absolute paths are replaced with the result file's name: the
        // researcher should never be shown the server's filesystem layout.
        a1Events.splice(0, a1Events.length, ...strictTurn.events.map(redactA1EventPaths));
        // Persisted trace mirrors the final (redacted, compacted) A1 timeline.
        // The live UI already receives these as "a1" frames, so no extra frame.
        turnTrace.push(...traceEventsFromA1(a1Events));
        if (a1Transport === "kernel" && kernelSnapshot) {
          kernelArtifacts = await collectKernelTurnArtifacts({
            userId: input.userId,
            projectId: project.id,
            conversationId: conv.id,
            before: kernelSnapshot,
            inputNames: stagedInputs,
          }).catch(() => []);
        }
        // Q1 + Q6: the platform, not the model, owns the two user-facing facts
        // about this turn: which inputs failed to load, and which result files
        // actually exist. Both are appended deterministically so an answer can
        // never hide an oversized upload or invent a delivered file.
        let platformReply = redactA1Reply(strictTurn.reply);
        const skippedNotice = formatSkippedKernelInputNotice(skippedInputs, kernelInputLimit);
        if (skippedNotice) platformReply = platformReply ? `${platformReply}\n\n${skippedNotice}` : skippedNotice;
        if (a1Transport === "kernel" && kernelSnapshot) {
          platformReply = appendKernelResultSection(
            platformReply,
            formatKernelResultSection({
              reply: platformReply,
              artifacts: kernelArtifacts,
              inputNames: stagedInputs,
              knownInputNames: inventory.files
                .filter((file) => file.kind !== "output" && file.kind !== "plot")
                .map((file) => file.name),
            }),
          );
        }
        scientific = {
          reply: platformReply,
          totalTokens: strictTurn.totalTokens,
          thinking: strictTurn.thinking,
        };
      } else if (!scientific) {
        // Preserve clarify-first result when present; otherwise fall back to
        // dialogue (with image-upload vision parity from #633).
        scientific = await runDialogue();
      }
      if (!scientific) throw new Error("scientific_turn_missing");
      reply = scientific.reply;
      tokenFen = scientific.totalTokens > 0 ? Math.ceil(scientific.totalTokens / 200) : 0;
      for (const step of scientific.thinking ?? []) {
        if (!thinkingSteps.includes(step)) thinkingSteps.push(step);
      }
      if (scientific.clarification) {
        cards.push(scientific.clarification);
        decision = { ...decision, action: "clarify", missing: scientific.clarification.questions.map(question => question.id as DialogueSlotId) };
      } else {
        decision = { ...decision, action: cards.some(card => card.kind === "plan") ? "propose" : "explain" };
      }
    } catch (error) {
      if (input.signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
      const configurationMessage = a1MissingPathMessage(error, decision.language === "zh" ? "zh" : "en");
      const balanceFailure = error instanceof KernelA1Error && error.code === A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE;
      const traceCode = configurationMessage ? "a1_configuration_unavailable" : "scientific_model_unavailable";
      const diagnosticCode = balanceFailure ? A1_KERNEL_PROVIDER_INSUFFICIENT_BALANCE
        : error instanceof AgentModelHttpError ? error.code : traceCode;
      console.error("a1_turn_failed", {
        code: diagnosticCode,
        transport: a1Transport,
        events: a1Events.length,
      });
      // A configured-provider failure must not become a fixed workflow answer
      // or silently trigger a second model/provider or an invented draft.
      reply = configurationMessage ?? (decision.language === "zh"
        ? "科研模型暂时不可用。请检查模型配置或稍后重试；已提交的信息会保留。"
        : "The research model is temporarily unavailable. Check its configuration or retry later; your submitted information is preserved.");
      decision = { ...decision, action: cards.some(card => card.kind === "plan") ? "propose" : "inspect", source: "heuristic_after_model", reason: "scientific model unavailable" };
      // Keep any A1 events observed before the failure, then the real error row.
      if (a1Events.length) turnTrace.push(...traceEventsFromA1(a1Events));
      // Real failure, user-safe copy only (never raw provider/db detail).
      turnTrace.push({
        type: "error",
        round: traceRound(),
        message: reply,
        code: traceCode,
      });
      cards.push({ kind: "notice", tone: "warn", text: reply });
    }
  }

  const mayPropose = decision.action === "propose";
  /** The single gate every draft-producing path must pass. */
  const draftPlan = async (args: PlanSpecInput): Promise<DraftedRun> => {
    if (!mayPropose) throw new ProposalNotReadyError(decision);
    return createA1RunProposal({ ...args, conversationId: conv.id, message: `研究任务 ${decision.family}：${q}`, params: { ...args.params, a1ResearchContext } });
  };
  if (modelHandled) {
    // The model response/card is authoritative for this dialogue turn.
  } else if (cards.some(card => card.kind === "plan")) {
    reply ||= "已生成 BioAgent A1 执行计划。";
  } else if (!utterance && decision.action === "explain") {
    // Knowledge first: answer, never enter the keyword cascade that can draft.
    reply ||= explainFallback(decision, q);
  } else if (!utterance && decision.action === "clarify") {
    // Ask only what this turn is actually missing; the card is server-authored.
    const card = buildClarificationCard(decision, decideInput);
    cards.push(card);
    reply = clarificationReply(decision, card, facts);
  } else if (!utterance && decideInput.fromClarification && decision.action === "inspect") {
    // An answered intake form may still be waiting for files. Never send that
    // state through the legacy draft cascade, where it throws ProposalNotReady.
    reply ||= decision.language === "en"
      ? "Your answers are saved. Please add the input data for this analysis, then continue; I will use those files and your saved choices to draft the plan."
      : "已保存你的选择。请补充本次分析所需的输入数据后继续，我会结合实际文件和已填写的信息起草计划。";
  } else if (!utterance) {
  if (/积分|钱包|余额/.test(q)) {
    const w = await prisma.userWallet.findUnique({ where: { userId: input.userId } });
    cards.push({ kind: "wallet", availableFen: w?.availableFen ?? 0, frozenFen: w?.frozenFen ?? 0 });
    reply ||= `当前可用 ${creditsFromFen(w?.availableFen ?? 0)} 积分，冻结 ${creditsFromFen(w?.frozenFen ?? 0)} 积分。`;
  } else if (
    /检查.*数据|数据.*(质控|体检|清洗|对不对)|体检|清洗数据|看看.*(文件|数据)|上传.*(对不对|什么)/.test(q) ||
    (/(fastq|\bfq\b|原始读段|测序)/i.test(q) && /(全流程|质控|比对|定量|分析)/i.test(q))
  ) {
    // Tables and reads across the whole project. A newest-N window hid an old
    // DEG table once a project accumulated hundreds of job outputs.
    const files = await listInspectionFiles(project.id);
    const profiles = [];
    for (const f of files) {
      if (!/\.(tsv|csv|txt)$/i.test(f.name)) continue;
      try {
        const text = await readFile(join(process.cwd(), "blobs", f.relPath), "utf8");
        profiles.push(
          profileTableFile({
            name: f.name,
            text,
            declaredKind: f.kind as "counts" | "metadata" | "table" | "input",
          }),
        );
      } catch {
        /* skip */
      }
    }
    // Raw reads are part of the dataset too — profiling only tables made the
    // assistant answer "样本对不上" while ignoring the FASTQ it was given.
    const fastqFiles = files
      .filter((f) => f.kind === "fastq" || isFastqFilename(f.name))
      .map((f) => ({ id: f.id, name: f.name, relPath: f.relPath, size: 0 }));
    const pairs = pairFastqFiles(fastqFiles);
    // A request that explicitly selects raw reads must not be blocked by an
    // unrelated counts/metadata pair in the same project. The data-QA card
    // still lists those tables when the user asks for a general inspection,
    // but a FASTQ plan should be scoped to the FASTQ inputs.
    const wantsRawPipeline =
      pairs.length > 0 && /全流程|原始数据|原始读段|raw|fastq|\bfq\b|测序|reads|双端|pair/i.test(q);

    if (!profiles.length && !pairs.length) {
      reply ||= "还没有可体检的表格文件。请先在中间栏上传 counts.tsv / metadata.tsv，或 deg.tsv。";
    } else {
      const report = wantsRawPipeline ? null : profiles.length ? projectDataReport(profiles) : null;
      if (report) {
        const llm = await summarizeDataReport(report, input.signal);
        reply = llm.reply;
        tokenFen += llm.tokenFen;
      }
      const items: {
        name: string;
        detectedKind: string;
        summary: string;
        issues: { level: string; message: string }[];
      }[] = report
        ? report.profiles.map((p) => ({
            name: p.name,
            detectedKind: p.detectedKind,
            summary: p.summary,
            issues: [
              ...p.issues,
              ...report.crossIssues.filter(
                (i) => i.code === "sample_mismatch" || i.code === "extra_meta" || i.code === "paired",
              ),
            ].map((i) => ({ level: i.level, message: i.message })),
          }))
        : [];
      for (const p of pairs) {
        items.push({
          name: p.paired ? `${p.r1?.name} + ${p.r2?.name}` : (p.r1?.name || p.r2?.name || p.sample),
          detectedKind: "fastq",
          summary: `原始测序读段 · ${p.paired ? "双端配对（_1/_2）" : "单端"}`,
          issues: p.paired
            ? []
            : [{ level: "warn", message: "未找到配对文件（_1/_2），将按单端处理" }],
        });
      }

      cards.push({
        kind: "data_qa",
        headline:
          report?.headline ??
          `检测到 ${pairs.length} 个样本的原始 FASTQ 读段`,
        readyFor: report?.readyFor ?? ["bulk-rnaseq-fastq-v1"],
        items,
      });

      // User brought raw reads and asked for the full pipeline: propose the
      // FASTQ SKU instead of stopping at a table report.
      if (wantsRawPipeline) {
        try {
          const pipe = getPipeline("bulk-rnaseq-fastq-v1");
          const plan = await draftPlan({
            userId: input.userId,
            message: q,
            projectId: project.id,
            pipelineId: pipe.id,
            // _1/_2 is one sample — never bill it as two.
            sampleCount: pairs.length,
            params: {
              goal: q,
              fastqPairs: pairs.map((p) => ({
                sample: p.sample,
                paired: p.paired,
                r1: p.r1?.name,
                r2: p.r2?.name,
              })),
            },
          });
          cards.push(await planCardWithRun(plan, defaultPlanSteps(pipe)));
          const pairLines = fastqPairSummary(pairs).join("、");
          const intro = `数据集里有 ${pairs.length} 个样本的 FASTQ：${pairLines}。已按「${pipe.name}」起草计划`;
          reply = `${reply ? `${reply}\n\n` : ""}${intro}。`;
        } catch (e) {
          const why = e instanceof Error ? e.message : "请稍后重试";
          reply = `${reply ? `${reply}\n\n` : ""}已识别到 ${pairs.length} 个样本的 FASTQ，但起草计划失败：${why}`;
        }
      } else if (!report) {
        reply ||= `检测到 ${pairs.length} 个样本的 FASTQ：${fastqPairSummary(pairs).join("、")}。要做 Bulk RNA-Seq 全流程，请说「用这些 FASTQ 做全流程」。`;
      }
    }
  } else if (isPaperReproductionIntent(q)) {
    // 文献复现：上传的 PDF → 抽取方法学/数据源 → 确认门控的复现计划（草稿）。
    // BioMNI 只有 URL 版抽取；BioMaster 走 pdftotext→BioSkill；这里走智生
    // 自己的路线：服务端抽文本 + 确定性信号 + 计划起草。起草免费可逆，
    // 批准/冻结都在提交路径上完成（见 startChatRun），不绕过账务。
    // 复现计划同样必须过提案门禁：非 propose 轮（例如仅被关键词命中但
    // 决策停在 inspect/clarify）不得起草，否则间接起草绕门禁。
    const pdfFiles = await listProjectPdfs(project.id, q);
    const pdf = pdfFiles[0];
    if (!mayPropose) {
      // Not proposal-ready: ask for what is missing instead of drafting.
      if (!pdf) {
        reply ||= "要复现文献，请先把论文 PDF 上传到中间栏（拖拽即可）。上传后我会抽取方法学与数据来源，起草成可确认的复现计划。";
      } else {
        reply ||= "论文已经上传，但还差关键信息才能起草复现计划；请补充后再让我起草。";
      }
      cards.push({ kind: "notice", tone: "info", text: "等待信息补齐：满足条件后再起草复现计划（未确认不扣积分）。" });
    } else if (!pdf) {
      reply ||=
        "要复现文献，请先把论文 PDF 上传到中间栏（拖拽即可）。上传后我会抽取方法学与数据来源，起草成可确认的复现计划。";
      cards.push({ kind: "notice", tone: "info", text: "等待文献 PDF：上传后即可起草复现计划（未确认不扣积分）。" });
    } else {
      const draft = await draftPaperReproductionPlan({
        userId: input.userId,
        projectId: project.id,
        conversationId: conv.id,
        pdf: { name: pdf.name, relPath: pdf.relPath, sha256: pdf.sha256, size: pdf.size },
        query: q,
      });
      if (!draft.ok) {
        reply = `暂时无法起草复现计划：${draft.error}`;
        cards.push({ kind: "notice", tone: "warn", text: reply });
      } else {
        // The reproduction draft *is* a run: project its sealed revision 1 onto
        // the same card the keyword cascade uses.
        cards.push(toPlanCard(runCardRowFromSpec(draft.draft.runId, draft.draft.spec), draft.draft.steps));
        // Override (not ||=): the pre-branch LLM cannot draft a provenance-bound
        // reproduction plan — the deterministic action result is the truth.
        reply = `${draft.draft.summary}` + `已起草为复现计划。`;
      }
    }
  } else if (isPaperReadingIntent(q) && !reply) {
    // 无 LLM（或 LLM 失败被清空）时的确定性文献摘要兜底；有 LLM 时模型会
    // 自己调 read_uploaded_pdf，这里不覆盖它的回答。
    const pdfFiles = await listProjectPdfs(project.id, q);
    const pdf = pdfFiles[0];
    if (pdf) {
      const signals = await paperSignalsForProjectFile(pdf);
      if (signals) {
        const softwareLine = signals.software.length ? `；用到 ${signals.software.slice(0, 6).join("、")}` : "";
        const dataLine = signals.geoAccessions.length
          ? `；公开数据 ${signals.geoAccessions.slice(0, 3).join("、")}`
          : "";
        const doiLine = signals.doiList.length ? `（DOI ${signals.doiList[0]}）` : "";
        reply =
          `《${signals.title || pdf.name}》${doiLine}：` +
          (signals.methodsText
            ? `方法学段落已抽取${softwareLine}${dataLine}。`
            : `未找到明确的方法学段落${softwareLine}${dataLine}。`) +
          `需要复现时直接说「复现这篇文献」，我会起草确认门控的复现计划。`;
      }
    }
  } else if (mode === "catalog" || /流程|pipeline|能做什么|服务|价目|目录/.test(q)) {
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
    reply ||=
      mode === "catalog"
        ? "【目录模式】请点选下方流程起草草案。确认后才会预冻结积分。"
        : "请点选下方流程起草草案。确认后才会预冻结积分。";
  } else if (classifyZhishengQuery(q) === "coming_soon") {
    reply ||= HUMAN_GENETICS_REFUSAL;
    cards.push({ kind: "notice", tone: "warn", text: reply });
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
  } else if (isReviseIntent(q)) {
    const failedJob = await loadLatestFailedJob(input.userId);
    if (!failedJob) {
      reply ||=
        `当前没有失败任务可修订。描述课题后我会直接起草并开始执行；失败时把日志发给我，我会起草修订计划。`;
    } else {
      // LLM-first revision (BioMaster "Revise plan" parity); deterministic rules
      // remain the fallback when no key is set or the model output is unusable.
      const proposal = await diagnoseFailurePreferred(failedJob, { userHint: q, signal: input.signal });
      try {
        const pipe = getPipeline(proposal.pipelineId);
        const plan = await draftPlan({
          userId: input.userId,
          message: q,
          projectId: project.id,
          pipelineId: proposal.pipelineId,
          params: proposal.params,
          sampleCount: proposal.sampleCount,
        });
        const steps = proposal.stepsHint.length ? proposal.stepsHint : defaultPlanSteps(pipe);
        cards.push(await planCardWithRun(plan, steps));
        cards.push({
          kind: "job",
          jobId: failedJob.id,
          status: "failed",
          logTail: failedJob.logTail.slice(-1500),
        });
        // Overwrite (not ||=) the pre-branch LLM small talk: it asks the user
        // to "paste the logs" while we just READ the failed job's logs and
        // drafted the revision — the deterministic action reply is the truth.
        const sourceHint = proposal.source === "llm" ? "（智生已阅读日志并重写参数）" : "";
        reply = `${proposal.reason}${sourceHint} 已起草修订计划。`;
      } catch (e) {
        reply = e instanceof Error ? e.message : "无法起草修订计划";
        cards.push({ kind: "notice", tone: "warn", text: reply });
      }
    }
  } else if (retrieveMetaIntent(q) === "catalog") {
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
    reply ||= "请点选下方流程起草草案。确认后才会预冻结积分。";
  } else if (mode === "explore") {
    reply ||= await buildExploreReply(q, cards);
  } else {
    const decomposed = decomposeQuery(q);
    const preferChain = mode === "orchestrate" || decomposed.mode === "chain";
    if (preferChain && decomposed.mode === "chain" && decomposed.steps?.length && decomposed.primarySku) {
      try {
        const pipe = getPipeline(decomposed.primarySku);
        const matchedSkills = bioskillsForPipeline(q, pipe.id);
        const stepLabels = chainStepLabels(decomposed.steps);
        const templatePlan = chainStepsToBiogeniusPlan(decomposed.steps, q);
        const grouped = chainStepsByGroup(decomposed.steps);
        const chainSkuIds = decomposed.steps.map((s) => s.sku);
        const externalDeps = mergeExternalDeps(
          pipe.externalDeps ?? [],
          ...chainSkuIds.map((id) => getPipeline(id).externalDeps ?? []),
        );
        const plan = await draftPlan({
          userId: input.userId,
          message: q,
          projectId: project.id,
          pipelineId: pipe.id,
          params: {
            goal: q,
            chainTemplateId: decomposed.templateId,
            chainTemplateName: decomposed.templateName,
            chainSteps: decomposed.steps,
            chainGroups: decomposed.chainGroups,
            chainStepsByGroup: grouped,
            parentSku: decomposed.parentSku,
            delegateSku: decomposed.delegateSku,
            primaryLayerRole: pipe.layerRole,
            gpuTier: pipe.gpuTier,
            gpuHint: pipe.gpuTier ? gpuTierLabel(pipe.gpuTier) : undefined,
            externalDeps,
            externalDepBadges: externalDepBadges(externalDeps),
            externalDepNote: externalDepNote(pipe.id),
            plan: templatePlan,
            chainDomains: decomposed.domains,
            workbenchMode: mode || "orchestrate",
            ...(matchedSkills.length
              ? {
                  upstreamBioskills: matchedSkills.map((s) => ({
                    id: s.id,
                    name: s.name,
                    role: "index" as const,
                    executable: false as const,
                    pipelineId: s.pipelineId,
                  })),
                }
              : {}),
          },
          sampleCount: 1,
        });
        cards.push(await planCardWithRun(plan, stepLabels));
        const skillHint =
          matchedSkills.length > 0
            ? ` 已参考相关知识：${matchedSkills.map((s) => s.name).join("、")}。`
            : "";
        const groupHint = decomposed.chainGroups?.length
          ? ` 分组：${decomposed.chainGroups.join(" → ")}。`
          : "";
        const modeHint = mode === "orchestrate" ? "【分析模式】" : "";
        reply ||=
          `${modeHint}已按「${decomposed.templateName}」分解为 ${decomposed.steps.length} 步分析（主流程：${pipe.name}）。${groupHint}${skillHint}`;
      } catch (e) {
        reply = e instanceof Error ? e.message : "无法起草链式计划";
        cards.push({ kind: "notice", tone: "warn", text: reply });
        cards.push({ kind: "pipelines", items: catalogListItems() });
      }
    } else if (mode === "orchestrate" && classifyZhishengQuery(q) !== "biogenius") {
      // Orchestrate without a chain hit: still draft retrieved SKU but nudge toward timeline SKUs.
      const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
      if (retrieved) {
        try {
          const pipe = getPipeline(retrieved.pipelineId);
          const matchedSkills = bioskillsForPipeline(q, pipe.id);
          const hierarchy = hubHierarchyParams(pipe.id, retrieved.params);
          const plan = await draftPlan({
            userId: input.userId,
            message: q,
            projectId: project.id,
            pipelineId: pipe.id,
            params: {
              ...retrieved.params,
              ...hierarchy,
              workbenchMode: "orchestrate",
              ...pipelinePlanMetadata(pipe, matchedSkills),
            },
            sampleCount: retrieved.sampleCount,
          });
          cards.push(await planCardWithRun(plan, defaultPlanSteps(pipe)));
          reply ||= `【分析模式】已起草「${pipe.name}」。`;
        } catch (e) {
          reply = e instanceof Error ? e.message : "无法起草计划";
          cards.push({ kind: "notice", tone: "warn", text: reply });
        }
      } else {
        reply ||=
          "【分析模式】请描述你的课题（例如肺癌空间单细胞微环境），或从目录点选分析流程。确认后才冻结积分。";
        cards.push({ kind: "pipelines", items: catalogListItems() });
      }
    } else if (classifyZhishengQuery(q) === "biogenius") {
      try {
        const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
        const pipe = getPipeline(decision.pipelineId ?? retrieved?.pipelineId ?? "biogenius-v1");
        const plan = await draftPlan({
          userId: input.userId, projectId: project.id, pipelineId: pipe.id,
          message: q, params: { ...retrieved?.params, goal: q, workbenchMode: mode },
          sampleCount: retrieved?.sampleCount ?? 1,
        });
        cards.push(await planCardWithRun(plan, defaultPlanSteps(pipe)));
        reply ||= `已生成 BioAgent A1 执行计划。执行环境未就绪时会明确说明原因，不使用旧分析网关。`;
      } catch (error) {
        reply = error instanceof Error ? error.message : "无法创建 A1 计划";
        cards.push({ kind: "notice", tone: "warn", text: reply });
      }
    } else {
      const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
      // The semantic decision names the SKU the turn actually needs (a finished
      // DE table is a plot, not a full RNA re-run); retrieval is the fallback.
      const chosenPipelineId = decision.pipelineId ?? retrieved?.pipelineId;
      if (chosenPipelineId) {
        try {
          const pipe = getPipeline(chosenPipelineId);
          const retrievedParams = retrieved?.pipelineId === chosenPipelineId ? retrieved.params : {};
          const matchedSkills = bioskillsForPipeline(q, pipe.id);
          const hierarchy = hubHierarchyParams(pipe.id, retrievedParams);
          const plan = await draftPlan({
            userId: input.userId,
            message: q,
            projectId: project.id,
            pipelineId: pipe.id,
            params: {
              ...retrievedParams,
              ...hierarchy,
              ...pipelinePlanMetadata(pipe, matchedSkills),
            },
            sampleCount: retrieved?.sampleCount ?? 1,
          });
          cards.push(await planCardWithRun(plan, defaultPlanSteps(pipe)));
          const skillHint =
            matchedSkills.length > 0
              ? ` 已参考相关知识：${matchedSkills.map((s) => s.name).join("、")}。`
              : "";
          reply ||=
            `已起草「${pipe.name}」计划（${pipe.priceCopy}）。${skillHint}`;
        } catch (e) {
          reply = e instanceof Error ? e.message : "无法起草计划";
          cards.push({ kind: "notice", tone: "warn", text: reply });
          cards.push({ kind: "pipelines", items: catalogListItems() });
        }
      } else {
        reply ||=
          `${AGENT_SELF_INTRO}你可以：1）选择分析流程；2）上传数据文件；3）用自然语言描述课题——我会直接起草计划并开始执行，积分按预估预冻结、完成后多退少补。任务失败可说「根据日志修订计划」。`;
        cards.push({
          kind: "pipelines",
          items: catalogListItems(),
        });
      }
    }
  }
  }

  // Additive Know-How citations — explore mode always prefers cites; others additive.
  // Lock/approve replies stay exact: citations must not bury the 批准 instruction,
  // and a clarification card answers in its own words.
  if (
    !modelHandled &&
    !utterance &&
    reply &&
    decision.action !== "clarify" &&
    !cards.some((c) => c.kind === "clarification") &&
    !cards.some((c) => c.kind === "wallet" && cards.length === 1)
  ) {
    const khQuery =
      classifyZhishengQuery(q) === "coming_soon"
        ? `${q} 合规 WGS`
        : mode === "explore"
          ? `${q} 探索 假设 Know-How 空间 TME`
          : q;
    reply = await attachKnowHow(khQuery, reply, cards, mode === "explore" ? 3 : 2);
  }

  // Biomni parity: a plan drafted in this turn starts in this turn. The
  // confirmation is the user's own request — no task card sits between a draft
  // and its execution. Billing authority still comes from the HTTP request
  // (session + wallet), never from model text.
  if (input.autoStart && !utterance && input.billingRequest) {
    // A turn should propose once; if the model proposed more, start only the
    // newest plan so one message can never freeze two budgets.
    const startable = cards
      .filter(
        (card): card is Extract<ChatCard, { kind: "plan" }> =>
          card.kind === "plan" && (card.plan.status === "draft" || card.plan.status === "locked"),
      )
      .slice(-1);
    if (startable.length) {
      const meta = new Map(startable.map((card) => [card.plan.id, { name: card.plan.name, credits: card.plan.estimateCredits }]));
      const outcomes: RunStartOutcome[] = [];
      for (const card of startable) {
        // `card.plan.id` is the run id; approving revision 1 is the start.
        const outcome = await startChatRun({
          runId: card.plan.id,
          userId: input.userId,
          req: input.billingRequest,
          conversationId: conv.id,
        });
        outcomes.push(outcome);
        if (outcome.ok) {
          card.plan.status = "confirmed";
          cards.push({ kind: "run", runId: outcome.runId, status: outcome.status });
        }
      }
      const summary = outcomes
        .map((outcome) => {
          const item = meta.get(outcome.runId);
          const label = item?.name ? `「${item.name}」` : "计划";
          return outcome.ok
            ? `${label}已提交执行，预冻结 ${item?.credits ?? "?"} 积分（运行 ${outcome.runId}）。执行日志会实时回到这条对话。`
            : `${label}已生成，但没有开始执行：${outcome.reason ?? "原因未知"}`;
        })
        .join("\n");
      reply = reply ? `${reply}\n\n${summary}` : summary;
      if (outcomes.some((outcome) => outcome.ok)) approvedThisTurn = true;
    }
  }

  if (!approvedThisTurn) reply = scrubUncommittedRunClaims(reply);
  reply = rewritePlanMarkdownTables(reply);

  // One normalized trace timeline per assistant message. It only contains events
  // this turn really observed (provider/tool/A1 events) plus rows derived from
  // persisted cards (plan/citations) and the real final reply. Deterministic
  // turns therefore still carry an honest {type:"answer"} row.
  const finalTraceRound = traceRound();
  if (approvedThisTurn) {
    const approvedPlan = [...cards]
      .reverse()
      .find((card): card is Extract<ChatCard, { kind: "plan" }> => card.kind === "plan");
    turnTrace.push({
      type: "plan_approved",
      round: finalTraceRound,
      ...(approvedPlan ? { title: approvedPlan.plan.name } : {}),
      at: new Date().toISOString(),
    });
  }
  const traceEvents = buildAssistantTrace({
    events: turnTrace,
    cards,
    reply,
    round: finalTraceRound,
  });

  // A turn's token cost is billed exactly once: onto the run's bill when a
  // billing job exists (settled at terminal close), otherwise metered directly
  // as chat usage further down.
  let billedJobId: string | null = null;
  if (tokenFen > 0) {
    // The billing job is reachable directly from the conversation on the
    // pipeline path, and only through the run's `billingJobId` on the
    // agent-runtime path. Both must accrue, or a Biomni-gated run settles 0.
    const jobId = conv.jobId ?? (await prisma.agentRun.findFirst({
      where: { conversationId: conv.id, billingJobId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { billingJobId: true },
    }))?.billingJobId ?? null;
    if (jobId) {
      const bound = await prisma.taskBill.findFirst({
        where: { jobId, status: "running" },
      });
      if (bound) {
        await addTokenFen(bound.id, tokenFen);
        billedJobId = jobId;
      }
    }
  }

  // At most one clarification card per assistant message; it is persisted with
  // its server-side life cycle so GET/reload and idempotent retries agree.
  const clarificationCard = cards.find((card): card is ClarificationCard => card.kind === "clarification");
  const clarificationState: ClarificationState | undefined = clarificationCard
    ? { cardId: clarificationCard.id, status: "pending" }
    : undefined;

  const assistantMessage = await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: "assistant",
      content: reply,
      // WP7-h: every model-written turn carries the disclosure marker.
      aiDisclosure: AI_DISCLOSURE_AI_GENERATED,
      payload: JSON.stringify({
        cards,
        traceVersion: TRACE_VERSION,
        traceEvents,
        mode,
        dialogueTopic: decision.topic,
        // Visible reasoning is display-only: `loadConversationHistory` reads
        // role/content, so it never becomes model context on the next turn.
        ...(thinkingSteps.length ? { thinking: thinkingSteps } : {}),
        ...(a1Events.length ? { a1Events } : {}),
        // This turn's kernel results, already copied into the project workspace.
        // Each entry carries the /api/files path the chat and dock link to.
        ...(kernelArtifacts.length
          ? {
              artifacts: kernelArtifacts.map((artifact) => ({
                fileId: artifact.fileId,
                name: artifact.name,
                relPath: artifact.relPath,
                mime: artifact.mime,
                size: artifact.size,
                kind: artifact.kind,
                href: artifactHref(artifact.relPath),
              })),
            }
          : {}),
        ...(clarificationCard
          ? {
              clarification: {
                cardId: clarificationCard.id,
                status: "pending",
                topic: decision.topic,
                contextAnswers: modelDriven ? researchAnswers : decideInput.answers ?? [],
                ...(modelDriven ? { contextGoal: researchGoal } : {}),
                askedAt: new Date().toISOString(),
              },
            }
          : {}),
        // Bind this result to the answered submission so a crash between this
        // write and `completeClarificationSubmission` can be recovered by
        // replaying the durable result instead of re-running the turn.
        ...(input.clarification
          ? {
              clarificationResult: {
                cardId: input.clarification.cardId,
                submissionId: input.clarification.submissionId,
                claimId: input.clarification.claimId,
                schemaVersion: 2,
                canonicalHash: input.clarification.canonicalHash,
              },
            }
          : {}),
      }),
    },
  });

  // Chat without an active job bill is metered directly from this turn's LLM
  // token cost. When a job bill exists the same token cost is already part of
  // the job's terminal settlement, so counting it here would double charge.
  if (!billedJobId && tokenFen > 0) {
    try {
      await recordSubscriptionUsage({
        userId: input.userId,
        kind: "chat",
        refId: assistantMessage.id,
        fenEquivalent: tokenFen,
      });
    } catch (error) {
      console.error("[subscription-usage] chat meter failed", assistantMessage.id, error);
    }
  }

  // One live card per conversation: a new card, or a turn that moved to another
  // topic, invalidates the older pending one (it can no longer be submitted).
  if (clarificationFinalizeFaults.has("card-cleanup")) {
    throw new Error("injected card-cleanup fault (CTRL-230-finalization)");
  }
  if (clarificationCard) {
    await supersedePendingCards({
      conversationId: conv.id,
      userId: input.userId,
      keepCardId: clarificationCard.id,
    });
  } else if (decision.action !== "clarify") {
    await supersedePendingCards({ conversationId: conv.id, userId: input.userId, topic: decision.topic });
  }

  // Every run this turn drafted already carries its `conversationId` (it is set
  // when the run is sealed), so there is nothing to pair afterwards. The fault
  // seam stays: the crash-window test needs a throw at this exact point.
  if (clarificationFinalizeFaults.has("plan-bind")) {
    throw new Error("injected plan-bind fault (CTRL-230-finalization)");
  }

  return {
    reply,
    cards,
    conversationId: conv.id,
    mode,
    decision: {
      action: decision.action,
      family: decision.family,
      missing: decision.missing,
      source: decision.source,
    },
    ...(clarificationState ? { clarificationState } : {}),
    ...(thinkingSteps.length ? { thinking: thinkingSteps } : {}),
    ...(a1Events.length ? { a1Events } : {}),
    traceEvents,
    ...(kernelArtifacts.length
      ? {
          artifacts: kernelArtifacts.map((artifact) => ({
            fileId: artifact.fileId,
            name: artifact.name,
            relPath: artifact.relPath,
            mime: artifact.mime,
            size: artifact.size,
            kind: artifact.kind,
            href: artifactHref(artifact.relPath),
          })),
        }
      : {}),
  };
}

/** Explore path: retrieve + Know-How; no auto draft; upgrade CTA only. */
/* ------------------------------------------------------------------ *
 * Clarification turn orchestration (claim → run → complete)
 * ------------------------------------------------------------------ */

/** Human-readable message for a shared clarification error code. */
export function clarificationCodeMessage(code: ClarificationErrorCode): string {
  switch (code) {
    case "clarification_invalid":
      return "澄清回答格式不合法。";
    case "clarification_not_found":
      return "会话或澄清卡不存在或无权访问。";
    case "clarification_superseded":
      return "该澄清卡已过期或已被新主题替代。";
    case "clarification_conflict":
      return "该澄清卡已提交或回答与已保存内容冲突。";
    case "clarification_processing":
      return "该澄清回答正在处理中，请稍后重试。";
    case "clarification_failed":
      return "澄清回答处理失败，可重试。";
  }
}

export class ClarificationHttpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 503,
    readonly code: ClarificationErrorCode,
    readonly retryable = false,
  ) {
    super(clarificationCodeMessage(code));
    this.name = "ClarificationHttpError";
  }
}

/** Render canonical answers with the question/option text the user actually saw. */
export function summarizeClarificationAnswers(
  card: ClarificationCard,
  answers: ClarificationAnswer[],
): string {
  const lines: string[] = [];
  for (const question of card.questions) {
    const answer = answers.find((entry) => entry.questionId === question.id);
    if (!answer) continue;
    const chosen = question.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label);
    const text = answer.text?.trim();
    const value = [...chosen, ...(text ? [text] : [])].join("、");
    if (value) lines.push(`${question.title}：${value}`);
  }
  return `澄清回答：${lines.join("；")}`;
}

export type ClarificationTurnResult = {
  reply: string;
  cards: ChatCard[];
  conversationId: string;
  mode?: WorkbenchMode;
  decision?: { action: DialogueDecision["action"]; family: DialogueDecision["family"]; missing: DialogueSlotId[]; source: DialogueDecision["source"] };
  clarificationState: ClarificationState;
  replayed: boolean;
  thinking?: DialogueThinking[];
  a1Events?: A1Event[];
  traceEvents?: TraceEvent[];
};

/**
 * Durable idempotency check: has this submission's turn already written a row?
 *
 * `runZhisheng` writes the user turn (whose `payload.clarificationSubmission`
 * carries the submissionId) as its FIRST persisted write — before any model
 * call, draft or usage is recorded. If that row exists, the turn may have gone
 * on to persist an assistant reply and/or an AnalysisPlan, so the claim must
 * never be reopened as `pending`; keep `processing` and let a retry hit the
 * in-progress conflict instead of re-running side effects. If the row is
 * absent, the turn failed before its first write and the claim is safe to
 * release.
 *
 * This is deliberately derived from persisted state rather than an in-memory
 * "ran" flag: `runZhisheng` can create a plan and save the assistant message
 * and only throw afterwards (e.g. while sealing the run revision).
 */
async function clarificationTurnStarted(input: {
  userId: string;
  conversationId: string;
  submissionId: string;
}): Promise<boolean> {
  const turns = await prisma.message.findMany({
    where: {
      conversationId: input.conversationId,
      conversation: { userId: input.userId },
      role: "user",
    },
    orderBy: { createdAt: "asc" },
    select: { payload: true },
  });
  return turns.some((turn) => {
    try {
      const payload = JSON.parse(turn.payload || "{}") as {
        clarificationSubmission?: { submissionId?: unknown };
      };
      return payload.clarificationSubmission?.submissionId === input.submissionId;
    } catch {
      return false;
    }
  });
}

/**
 * One claimed clarification submission, end to end.
 *
 * Claim first (CAS), then run the turn, then record the outcome for idempotent
 * replay. A caught failure releases the claim ONLY when the turn is provably
 * side-effect free; otherwise the claim stays `processing` and later attempts
 * are told to recover instead of being silently re-run.
 */
export async function runClarificationTurn(input: {
  userId: string;
  conversationId: string;
  submission: unknown;
  mode?: WorkbenchMode;
  signal?: AbortSignal;
  onProgress?: (event: AgentProgress) => void;
  onThinking?: (step: DialogueThinking) => void;
  onA1Event?: (event: A1Event) => void;
  /** Live normalized trace rows (native tool calls/results); SSE writes "trace". */
  onTrace?: (event: TraceEvent) => void;
  /** Carries session + wallet authority for a plan this turn may start. */
  billingRequest?: Request;
  autoStart?: boolean;
  /** WP7-a: the tier the chat request asked for; absent means `standard`. */
  modelTier?: ModelTier;
}): Promise<ClarificationTurnResult> {
  const claim: ClaimResult = await claimClarificationSubmission({
    userId: input.userId,
    conversationId: input.conversationId,
    submission: input.submission,
  });
  if (claim.kind === "error") {
    // A `processing` claim is the crash window: `runZhisheng` may have fully
    // persisted the assistant result but never completed the card. Replay that
    // durable result side-effect-free instead of reporting a forever-stuck 409.
    if (claim.code === "clarification_processing") {
      const recovery = await recoverProcessingTurn({
        userId: input.userId,
        conversationId: input.conversationId,
        submission: input.submission,
      });
      if (recovery.kind === "recovered") {
        return {
          reply: recovery.reply,
          cards: recovery.cards as ChatCard[],
          conversationId: input.conversationId,
          clarificationState: recovery.state,
          replayed: true,
          ...(recovery.traceEvents?.length ? { traceEvents: recovery.traceEvents } : {}),
        };
      }
      // Same submissionId with different canonical content is a competing
      // answer for an already-claimed card, not an in-flight retry.
      if (recovery.kind === "not_recoverable" && recovery.reason === "content_mismatch") {
        throw new ClarificationHttpError(409, "clarification_conflict", false);
      }
    }
    throw new ClarificationHttpError(claim.status, claim.code, claim.retryable ?? false);
  }
  if (claim.kind === "replay") {
    return {
      reply: claim.reply,
      cards: claim.cards as ChatCard[],
      conversationId: input.conversationId,
      clarificationState: claim.state,
      replayed: true,
      ...(claim.traceEvents?.length ? { traceEvents: claim.traceEvents } : {}),
    };
  }

  const summary = summarizeClarificationAnswers(claim.card, claim.answers);
  // Two failure regimes, decided from PERSISTED state — never from an
  // in-memory "ran" flag. `runZhisheng` creates the plan and saves the
  // assistant message BEFORE its trailing supersede/updateMany steps, so a
  // throw there is not proof of "no side effects".
  //   - turn never wrote its user row → nothing to duplicate; release to
  //     `pending` and let the retry re-run.
  //   - turn DID write (or may have) → keep `processing`; the retry then hits
  //     the in-progress conflict instead of fabricating a second plan.
  try {
    const result = await runZhisheng({
      query: summary,
      userId: input.userId,
      conversationId: input.conversationId,
      mode: input.mode,
      signal: input.signal,
      onProgress: input.onProgress,
      onThinking: input.onThinking,
      onA1Event: input.onA1Event,
      onTrace: input.onTrace,
      billingRequest: input.billingRequest,
      autoStart: input.autoStart,
      modelTier: input.modelTier,
      clarification: {
        cardId: claim.card.id,
        submissionId: claim.submissionId,
        claimId: claim.claimId,
        answers: claim.answers,
        canonicalHash: claim.canonicalHash,
        summary,
        topic: claim.topic,
      },
    });
    const completed = await completeClarificationSubmission({
      messageId: claim.messageId,
      expectedPayload: claim.expectedPayload,
      submissionId: claim.submissionId,
      canonicalHash: claim.canonicalHash,
      answers: claim.answers,
      reply: result.reply,
      cards: result.cards,
    });
    // The response must not claim submission until the durable card CAS has
    // succeeded (or an identical completion has already won). The catch below
    // keeps a started turn recoverable instead of running it a second time.
    if (!completed) throw new Error("clarification_completion_not_persisted");
    return {
      ...result,
      clarificationState: {
        cardId: claim.card.id,
        status: "submitted",
        submissionId: claim.submissionId,
        answers: claim.answers,
      },
      replayed: false,
    };
  } catch (e) {
    const started = await clarificationTurnStarted({
      userId: input.userId,
      conversationId: input.conversationId,
      submissionId: claim.submissionId,
    });
    if (started) {
      // Side effects are present or unknown; do not reopen the card. The
      // persisted plan/assistant reply is the recovery point — report a 409
      // in-progress (retryable) rather than fabricating a duplicate on retry.
      const err = new ClarificationHttpError(409, "clarification_processing", true);
      err.cause = e instanceof Error ? e : new Error(String(e));
      throw err;
    }
    await releaseClarificationClaim({
      messageId: claim.messageId,
      expectedPayload: claim.expectedPayload,
      error: e instanceof Error ? e.message : "clarification_turn_failed",
    });
    throw e;
  }
}

/* ------------------------------------------------------------------ *
 * Read-only project inspection for the dialogue plan
 * ------------------------------------------------------------------ */

const HEADER_READ_BYTES = 64 * 1024;
const HEADER_MAX_ROWS = 200;
const GROUP_COLUMN_RE = /group|condition|treatment|genotype|class|stage|分组|组别|处理|类型|表型/i;

async function readTableHead(relPath: string): Promise<{ columns: string[]; rows: string[][] }> {
  const root = resolve(process.cwd(), "blobs");
  const abs = resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + sep)) return { columns: [], rows: [] };
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(abs, "r");
    const buffer = Buffer.alloc(HEADER_READ_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_READ_BYTES, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(0, HEADER_MAX_ROWS);
    if (!lines.length) return { columns: [], rows: [] };
    const delimiter = lines[0].includes("\t") ? "\t" : ",";
    const split = (line: string) => line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ""));
    return { columns: split(lines[0]), rows: lines.slice(1).map(split) };
  } catch {
    return { columns: [], rows: [] };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * What this project actually holds. Only owner-scoped rows and a bounded prefix
 * of each table are read — never a full counts matrix, never another account.
 */
export async function collectDialogueFacts(projectId: string, userId: string): Promise<ProjectFacts> {
  const facts = emptyFacts();
  const files = await prisma.projectFile.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { name: true, kind: true, relPath: true },
  });
  const fastq = files.filter((file) => classifyProjectFile(file.name, file.kind) === "fastq");
  if (fastq.length) {
    const pairs = pairFastqFiles(
      fastq.map((file) => ({ id: file.relPath, name: file.name, relPath: file.relPath, size: 0 })),
    );
    facts.fastqSamples = pairs.length;
    facts.pairedFastqSamples = pairs.filter((pair) => pair.paired).length;
  }
  for (const file of files) {
    switch (classifyProjectFile(file.name, file.kind)) {
      case "pdf":
        facts.pdfs.push(file.name);
        break;
      case "document":
        facts.documents.push(file.name);
        break;
      case "de":
        facts.deTables.push(file.name);
        break;
      case "counts":
        facts.countsFiles.push(file.name);
        break;
      case "metadata":
        facts.metadataFiles.push(file.name);
        break;
      case "table":
        facts.otherTables.push(file.name);
        break;
      default:
        break;
    }
  }

  const headerTargets = [
    ...facts.metadataFiles.slice(0, 1),
    ...facts.countsFiles.slice(0, 1),
    ...facts.deTables.slice(0, 1),
  ];
  for (const name of headerTargets) {
    const file = files.find((entry) => entry.name === name);
    if (!file) continue;
    const head = await readTableHead(file.relPath);
    if (!head.columns.length) continue;
    facts.tableColumns[name] = head.columns;
    if (facts.metadataFiles.includes(name)) {
      facts.metadataColumns = head.columns;
      const index = head.columns.findIndex((column) => GROUP_COLUMN_RE.test(column));
      if (index >= 0) {
        facts.metadataGroupColumn = head.columns[index];
        const levels = new Set(
          head.rows.map((row) => (row[index] ?? "").trim()).filter((value) => value.length > 0),
        );
        facts.metadataGroupCount = levels.size;
      }
    }
  }

  const failedJob = await prisma.job.findFirst({
    where: { userId, status: { in: ["failed", "paused_forfeit"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, pipelineId: true },
  });
  facts.failedJobId = failedJob?.id ?? null;
  facts.failedJobPipelineId = failedJob?.pipelineId ?? null;
  return facts;
}

/** Read a project PDF blob and extract deterministic paper signals (never throws). */
async function paperSignalsForProjectFile(pdf: { name: string; relPath: string }): Promise<PaperSignals | null> {
  try {
    const root = resolve(process.cwd(), "blobs");
    const abs = resolve(root, pdf.relPath);
    if (abs !== root && !abs.startsWith(root + sep)) return null;
    const buf = await readFile(abs);
    const out = await extractPdfText(buf, { maxChars: 40_000 });
    if (!out.ok || !out.text.trim()) return null;
    return extractPaperSignals(out.text);
  } catch {
    return null;
  }
}

async function buildExploreReply(q: string, cards: ChatCard[]): Promise<string> {
  const decomposed = decomposeQuery(q);
  const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
  // Explore mode pulls a wider net; the same retrieval backs both paths so a
  // question answered in one is answered identically in the other.
  const hits = toKnowHowHits(await retrieveContext(`${q} 探索 假设 空间 TME 单细胞`, { limit: 3 }).catch(() => []));
  if (hits.length) pushCitations(cards, hits);

  if (decomposed.mode === "chain" && decomposed.templateName) {
    const pipe = decomposed.primarySku ? getPipeline(decomposed.primarySku) : null;
    const name = pipe?.name || decomposed.primarySku || "多 Skill 链";
    if (pipe) {
      cards.push({
        kind: "upgrade_draft",
        pipelineId: pipe.id,
        name,
        reason: `升级为「${decomposed.templateName}」编排草案（仍须确认）`,
        sampleCount: 1,
        params: {
          goal: q,
          chainTemplateId: decomposed.templateId,
          chainTemplateName: decomposed.templateName,
          chainSteps: decomposed.steps,
          chainGroups: decomposed.chainGroups,
          chainStepsByGroup: decomposed.steps ? chainStepsByGroup(decomposed.steps) : undefined,
          parentSku: decomposed.parentSku,
          delegateSku: decomposed.delegateSku,
          workbenchMode: "explore",
          exploreUpgrade: true,
        },
      });
    }
    return (
      `【探索模式】按课题可理解为「${decomposed.templateName}」方向（约 ${decomposed.steps?.length || "?"} 步），` +
      `这是探讨式对话，不是已冻结作业。可点击下方升级为草案；升级后仍须确认才预冻结。`
    );
  }

  if (retrieved) {
    const pipe = getPipeline(retrieved.pipelineId);
    cards.push({
      kind: "upgrade_draft",
      pipelineId: pipe.id,
      name: pipe.name,
      reason: `升级为「${pipe.name}」草案（仍须确认）`,
      sampleCount: retrieved.sampleCount,
      params: {
        ...retrieved.params,
        ...hubHierarchyParams(pipe.id, retrieved.params),
        workbenchMode: "explore",
        exploreUpgrade: true,
      },
    });
    return (
      `【探索模式】检索到可能相关流程「${pipe.name}」。` +
      `当前仅探讨与引用，未起草可跑计划、未冻结积分。需要跑算时请升级为草案并确认。`
    );
  }

  cards.push({ kind: "pipelines", items: catalogListItems() });
  return (
    "【探索模式】我可以帮你检索目录与经验知识、讨论假设与文献式问题。" +
    "不会默认起草冻结作业。若要跑分析，请点「升级为草案」。"
  );
}

/** Enrich spatial / ST hub hierarchy for plan UI (catalog or retrieve). */
export { hubHierarchyParams } from "@/lib/pipelines/hub-hierarchy";

function pushCitations(cards: ChatCard[], hits?: KnowHowHit[]) {
  if (!hits?.length) return;
  if (cards.some((c) => c.kind === "citations")) return;
  cards.push({
    kind: "citations",
    docs: hits.map((h) => ({ id: h.id, title: h.title, snippet: h.snippet })),
  });
}

/**
 * Attach grounded citations from hybrid retrieval.
 *
 * Any failure returns the reply untouched, so the lexical behaviour shipped
 * before Module 5 is a floor rather than something we can regress below.
 */
async function attachKnowHow(query: string, reply: string, cards: ChatCard[], limit = 2): Promise<string> {
  let passages;
  try {
    passages = await retrieveContext(query, { limit });
  } catch {
    return reply;
  }
  if (!passages.length) return reply;
  const hits = toKnowHowHits(passages);
  pushCitations(cards, hits);
  const cite = formatCitations(hits);
  if (cite && !reply.includes("依据：")) return `${reply} ${cite}`.trim();
  return reply;
}

/** A run drafted this turn, as the draft paths hand it to the card builder. */
type DraftedRun = { runId: string; spec: ResolvedPlanSpec; inputHash: string };

/**
 * Build the plan card for a run the chat just drafted.
 *
 * The card's `id` is the run id and the card is already *submittable*: the
 * workbench approves the run's revision 1 through
 * `POST /api/agent-runs/{id}/plans/1/approve`. There is no plan row behind it and
 * no lock step between drafting and executing.
 */
async function planCardWithRun(draft: DraftedRun, steps: string[]): Promise<ChatCard> {
  return toPlanCard(runCardRowFromSpec(draft.runId, draft.spec), steps);
}

function toPlanCard(plan: RunCardRow, steps: string[]): ChatCard {
  const pipe = PIPELINES.find((p) => p.id === plan.pipelineId);
  return {
    kind: "plan",
    plan: {
      id: plan.id,
      pipelineId: plan.pipelineId,
      name: pipe?.name || plan.pipelineId,
      status: plan.status,
      cpus: plan.cpus,
      memMb: plan.memMb,
      timeSec: plan.timeSec,
      sampleCount: plan.sampleCount,
      estimateFen: plan.estimateFen,
      estimateCredits: creditsFromFen(plan.estimateFen),
      steps,
      params: JSON.parse(plan.paramsJson || "{}"),
    },
  };
}

/** Tool context for one turn: what to read, and who may have a plan drafted. */
type AgentToolContext = DataToolContext & {
  userId?: string;
  onProgress?: (event: AgentProgress) => void;
  signal?: AbortSignal;
  /** Whether a routed Biomni tool may draft a plan this turn. */
  mayDraft?: boolean;
  conversationId?: string;
  query?: string;
  researchContext?: Record<string, unknown>;
  onProposal?: (planId: string) => Promise<void>;
};

/** How many tool round-trips a single turn may take before answering. */
export const MAX_TOOL_ROUNDS = 12;

/**
 * Newest cloud-drive files handed to an A1 proposal as metadata. Bounded because
 * `a1ProposalParams` refuses a goal longer than 10k characters.
 */
export const A1_DRIVE_INVENTORY_LIMIT = 20;

/**
 * One chat completion for a turn, with a bounded read-only tool loop.
 *
 * `history` is the prior transcript of this conversation (see
 * lib/agent/history.ts). It is replayed as real user/assistant messages rather
 * than pasted into the system prompt so the model treats it as conversation
 * rather than instructions — that is what makes 「它」「刚才那个」 resolve.
 *
 * `ctx` enables the upload-reading tools (lib/agent/data-tools.ts). Without it
 * the call degrades to a plain completion, which is what the deterministic
 * tests exercise.
 */
async function callDeepseek(
  query: string,
  apiKey: string,
  history: HistoryTurn[] = [],
  ctx?: AgentToolContext,
): Promise<{ reply: string; tokenFen: number }> {
  const key = apiKey;
  const base = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-chat";
  const nowCn = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });

  const system: LlmMessage = {
    role: "system",
    content:
      `当前日期时间：${nowCn}（北京时间）。用户提到「今天/最近/最新」等时间时以此为基准，不要凭记忆猜测日期。` +
      "你是 BioAgent—智生，用户的虚拟研究协作者，专为推理、计算和迭代而设计。自我介绍时必须原样使用这句：" + AGENT_SELF_INTRO + "你只能起草或修订分析计划（draft/revise），不得声称任务已提交、已调度超算、已扣费或已跑完。" +
      "不得说「计划已确认并进入执行队列」或「正在提交分析网关」。" +
      "你起草即执行：计划一经生成，系统会立即锁定并提交执行，按预估预冻结积分，不需要用户再确认、锁定或去任何面板点击。" +
      "不得声称任务已跑完、已出图或已扣费结算；只能说已提交/正在执行，并给出运行编号（如有）。" +
      "用积分描述费用，不要用人民币符号。" +
      "单细胞 RNA-Seq 不是 Bulk RNA-Seq，不要把 scRNA 当成 counts 差异分析。" +
      "人源 WGS/WES：已呼叫 VCF 只做汇总。FASTQ 或 BAM 在天河做 BWA-MEM（已装 BWA-MEM2 且索引匹配时用它）、samtools 排序索引，以及 GATK HaplotypeCaller；肿瘤/正常配对用 Mutect2。只有未点名 GATK 且 GATK 不存在时，胚系才回退 bcftools。工具或参考缺失时作业失败，不要声称已经完成变异检测。" +
      (ctx
        ? "你可以用 list_uploaded_files / read_uploaded_table 读取用户上传的数据（只读）。" +
          "FASTQ/FQ 原始读段不能按表格预览，但可以直接用于 Bulk RNA-Seq FASTQ 全流程；看到这类文件时不要说它们不可用。" +
          "用户上传了 PDF 文献时，用 read_uploaded_pdf 读取论文正文；回答方法学、数据来源（GSE 编号）、结论等问题必须先读原文，不要凭记忆猜测论文内容。" +
          "用户上传了 Word（.docx）、Excel（.xlsx）或 PPT（.pptx）时，用 read_uploaded_document 读取正文（Excel 会按工作表展开为表头 + 数据行，PPT 按页展开标题/正文与讲者备注）；回答方案、SOP、台账、样本登记表、汇报材料等问题必须先读原文。" +
          "用户说「复现这篇文献/论文」时，如实在说明：平台会抽取论文方法学与数据信号并起草复现计划，起草后立即提交执行并按预估预冻结积分。" +
          "任何涉及「我的数据/我上传的文件/样本数/分组/列名」的问题，必须先调用工具看清真实内容再回答，" +
          "不要凭猜测；工具返回为空或报错时，如实说明并给出下一步建议。" +
          biomniCatalogDigest() +
          "凡是工具返回的数值，直接引用工具结果，不要用你记忆中的数据集规模替代它。" +
          "需要算力/环境的工具：计划提交后交给分析网关执行，不得说「正在提交分析网关」或「计划已确认并进入执行队列」，也不得声称已经跑出结果。"
        : "") +
      "对话历史会一并提供：用户用「它/这个/刚才那个/改成…」等指代时，按上文理解并直接沿用已确认的参数，" +
      "不要重复询问已经说过的信息（样本数、物种、组织、目标等）；上文已起草计划时，修订请求应基于该计划而非另起一个。" +
      `当前可直接提交并完成真实计算的分析：${userRunnablePipelineLabel()}。` +
      "其他目录条目若尚未开放，应引导用户改用上述流程或 BioAgent 多智能体，不要声称已经能跑完整科学交付。" +
      "用中文简短、面向研究者回答；不要提及 stub、formalUse、needs_env、SKU、占位 runner、内部成熟度或开发调试信息。" +
      PLAN_LIST_STYLE_PROMPT + "\n" + formatRetrievalAsSuggestions(retrieveResources(query, { limit: 3 })),
  };

  const messages: LlmMessage[] = [
    system,
    ...history.map((h) => ({ role: h.role, content: h.content })),
    { role: "user", content: query },
  ];

  // One flat tool namespace for the model: read-only access to the user's own
  // uploads, plus the Biomni bridge. Dispatch is by name below.
  const toolSchemas = () => [...dataToolSchemas(), ...biomniToolSchemas({ includeRouted: Boolean(ctx?.mayDraft) })];

  async function post(withTools: boolean, msgs: LlmMessage[]) {
    ctx?.onProgress?.({ phase: "model", label: "正在生成方法与下一步" });
    return postAgentModel(`${base}/chat/completions`, key, {
      model,
      ...(withTools ? agentChatMode(base) : {}),
      messages: msgs,
      ...(withTools ? { tools: toolSchemas(), tool_choice: "auto" } : {}),
    }, ctx?.signal);
  }

  let tokens = 0;
  let reply = "";
  // Only an explicit tools-capability rejection permits a plain-chat fallback.
  // Timeouts or malformed replies may already have consumed provider tokens.
  let toolsUsable = Boolean(ctx);

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const completion = await completeAgentModel(toolsUsable, (withTools) => post(withTools, messages));
    const data = completion.data;
    toolsUsable = completion.toolsUsable;
    tokens += data.usage?.total_tokens || 0;
    const msg = data.choices?.[0]?.message;
    const calls = (msg?.tool_calls || []).filter((c) => c?.function?.name);

    if (!calls.length) {
      reply = msg?.content?.trim() || "";
      break;
    }
    if (round === MAX_TOOL_ROUNDS) {
      reply = "本轮工具调用已达到预算上限，研究尚未完成。请检查已有观测后继续，或调整计划预算。";
      ctx?.onProgress?.({ phase: "budget", label: "已达到本轮工具预算", detail: "研究尚未完成" });
      break;
    }

    // Canonical tool-calling order: the assistant turn that requested the tools
    // must be echoed back, and every tool_call_id must be answered — the API
    // rejects the next request otherwise.
    messages.push({ role: "assistant", content: msg?.content || "", tool_calls: calls });
    for (const call of calls) {
      ctx?.signal?.throwIfAborted();
      ctx?.onProgress?.({ phase: "tool_start", label: "调用科研工具", detail: call.function.name });
      const out = await dispatchAgentTool(call.function.name, call.function.arguments || "", ctx);
      ctx?.onProgress?.({ phase: "tool_result", label: "已收到工具观测", detail: call.function.name });
      messages.push({ role: "tool", tool_call_id: call.id, content: out });
    }
  }

  if (!reply && !tokens) tokens = 400;
  return { reply, tokenFen: Math.max(1, Math.ceil(tokens / 200)) };
}

/**
 * Route one tool call to the right namespace.
 *
 * Names are namespaced by registry, not by prefix, so an unknown name is
 * rejected rather than silently mis-dispatched.
 */
export async function dispatchAgentTool(
  name: string,
  argsJson: string,
  ctx?: AgentToolContext,
): Promise<string> {
  if ((DATA_TOOL_NAMES as readonly string[]).includes(name)) {
    if (!ctx) return `错误：工具「${name}」需要项目上下文，当前不可用。`;
    return runDataTool(name as DataToolName, argsJson, ctx);
  }
  // A routed Biomni tool drafts a plan through the gateway (`runBiomniTool` →
  // `routeToA1Proposal` → owned A1 proposal). That side effect must not happen on
  // an explain/inspect/clarify turn: only a propose turn (which already passed
  // the server-side sufficiency gate) may let a tool reach the gateway. The
  // registry itself is shared with the master, so the gate lives upstream here.
  const meta = biomniTool(name);
  if (meta?.kind === "routed" && !ctx?.mayDraft) {
    return `错误：工具「${name}」需要先确认分析条件，本轮只读回答阶段不会起草计划或冻结积分。补齐数据后我会在计划卡片里请你在右侧确认。`;
  }
  // Routed Biomni tools need to know whose project to draft a plan into; native
  // ones only need the caller's blobs (and some need nothing at all).
  return runBiomniTool(name, argsJson, {
    projectId: ctx?.projectId,
    userId: ctx?.userId,
    conversationId: ctx?.conversationId,
    onProposal: ctx?.onProposal, query: ctx?.query, researchContext: ctx?.researchContext,
  });
}

/**
 * Test seam: drive the LLM turn (including the tool loop) without the rule
 * engine, so the tool contract can be asserted independently of routing.
 */
export async function callZhishengWithTools(
  query: string,
  apiKey: string,
  history: HistoryTurn[] = [],
  ctx?: AgentToolContext,
): Promise<string> {
  return (await callDeepseek(query, apiKey, history, ctx)).reply;
}

async function loadLatestFailedJob(userId: string): Promise<FailedJobSnapshot | null> {
  const job = await prisma.job.findFirst({
    where: { userId, status: { in: ["failed", "paused_forfeit"] } },
    orderBy: { createdAt: "desc" },
    include: { bill: true },
  });
  if (!job) return null;
  let params: Record<string, unknown> = {};
  try {
    const facts = await frozenRunFactsForJob(job.id);
    params = facts?.params ?? {};
  } catch {
    params = {};
  }
  return {
    id: job.id,
    pipelineId: job.pipelineId,
    error: job.error || "",
    logTail: job.logTail || "",
    params,
    sampleCount: (await frozenRunFactsForJob(job.id))?.sampleCount,
  };
}

export { estimateFrozenFen, pipelinePriceFen, COMING_SOON };
