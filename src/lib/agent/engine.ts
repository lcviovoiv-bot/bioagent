import { readFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/db";
import { addTokenFen } from "@/lib/billing/wallet";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import {
  COMING_SOON,
  HUMAN_GENETICS_REFUSAL,
  PIPELINES,
  catalogListItems,
  defaultPlanSteps,
  getPipeline,
  pipelineMaturity,
  pipelinePriceFen,
} from "@/lib/pipelines/catalog";
import { hubHierarchyParams } from "@/lib/pipelines/hub-hierarchy";
import { bioskillsForPipeline } from "@/lib/agent/bioskills-retrieve";
import { classifyZhishengQuery } from "@/lib/agent/classify";
import {
  chainStepLabels,
  chainStepsByGroup,
  chainStepsToBiogeniusPlan,
} from "@/lib/agent/chain-templates";
import { decomposeQuery } from "@/lib/agent/decompose-query";
import { formatCitations, searchKnowHow, type KnowHowHit } from "@/lib/agent/knowhow";
import { gpuTierLabel } from "@/lib/pipelines/analysis-chain";
import {
  externalDepBadges,
  externalDepNote,
  mergeExternalDeps,
} from "@/lib/pipelines/external-deps";
import { formalNeedsOfSku, formalUseOfSku } from "@/lib/pipelines/formal-use";
import { retrieveMetaIntent, selectPipelineFromQuery } from "@/lib/agent/retrieve";
import { diagnoseFailure, isReviseIntent, type FailedJobSnapshot } from "@/lib/agent/revise";
import { CONFIRM_COPY } from "@/lib/plan/status";
import { biogeniusPlan, planSteps } from "@/lib/biogenius/client";
import { creditsFromFen, estimateFrozenFen } from "@/lib/money";
import { projectDataReport, profileTableFile } from "@/lib/data/profile";
import { summarizeDataReport } from "@/lib/data/summarize";
import { isWorkbenchMode, type WorkbenchMode } from "@/lib/workbench/mode";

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
    };

export async function runZhisheng(input: {
  query: string;
  userId: string;
  conversationId?: string;
  /** Workbench entry mode — same confirm gate; changes retrieve vs draft aggressiveness. */
  mode?: WorkbenchMode;
}): Promise<{ reply: string; cards: ChatCard[]; conversationId: string; mode?: WorkbenchMode }> {
  const mode: WorkbenchMode | undefined = isWorkbenchMode(input.mode) ? input.mode : undefined;
  const project = await ensureProject(input.userId);
  let conv = input.conversationId
    ? await prisma.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId } })
    : null;
  if (!conv) conv = await prisma.conversation.create({ data: { userId: input.userId, projectId: project.id } });

  await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: input.query } });

  const cards: ChatCard[] = [];
  let reply = "";
  const q = input.query.trim();
  let tokenFen = 8;

  if (process.env.DEEPSEEK_API_KEY) {
    try {
      const llm = await callDeepseek(q);
      reply = llm.reply;
      tokenFen = llm.tokenFen;
    } catch {
      reply = "";
    }
  }

  if (/积分|钱包|余额/.test(q)) {
    const w = await prisma.userWallet.findUnique({ where: { userId: input.userId } });
    cards.push({ kind: "wallet", availableFen: w?.availableFen ?? 0, frozenFen: w?.frozenFen ?? 0 });
    reply ||= `当前可用 ${creditsFromFen(w?.availableFen ?? 0)} 积分，冻结 ${creditsFromFen(w?.frozenFen ?? 0)} 积分。`;
  } else if (/检查.*数据|数据.*(质控|体检|清洗|对不对)|体检|清洗数据|看看.*(文件|数据)|上传.*(对不对|什么)/.test(q)) {
    const files = await prisma.projectFile.findMany({
      where: { projectId: project.id, kind: { in: ["input", "counts", "metadata", "table"] } },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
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
    if (!profiles.length) {
      reply ||= "还没有可体检的表格文件。请先在中间栏上传 counts.tsv / metadata.tsv，或 deg.tsv。";
    } else {
      const report = projectDataReport(profiles);
      const llm = await summarizeDataReport(report);
      reply = llm.reply;
      tokenFen += llm.tokenFen;
      cards.push({
        kind: "data_qa",
        headline: report.headline,
        readyFor: report.readyFor,
        items: report.profiles.map((p) => ({
          name: p.name,
          detectedKind: p.detectedKind,
          summary: p.summary,
          issues: [
            ...p.issues,
            ...report.crossIssues.filter(
              (i) => i.code === "sample_mismatch" || i.code === "extra_meta" || i.code === "paired",
            ),
          ].map((i) => ({ level: i.level, message: i.message })),
        })),
      });
    }
  } else if (mode === "catalog" || /流程|pipeline|能做什么|服务|价目|目录/.test(q)) {
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
    reply ||=
      mode === "catalog"
        ? "【目录模式】请点选下方流程起草草案。确认后才会预冻结积分。Plot / Bulk counts 为演示分析；其余多为占位或需环境。"
        : "目录可点，但只有 Plot Agent 与 counts 版 Bulk RNA-Seq 是演示分析；其余是占位 runner，不是科学流程，也没有天河作业。人源 WGS/WES 默认不可提交。";
  } else if (classifyZhishengQuery(q) === "coming_soon") {
    reply ||= HUMAN_GENETICS_REFUSAL + " 96 核交互沙箱也未接通。目录占位不是真流程。";
    cards.push({ kind: "notice", tone: "warn", text: reply });
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
  } else if (isReviseIntent(q)) {
    const failedJob = await loadLatestFailedJob(input.userId);
    if (!failedJob) {
      reply ||=
        `当前没有失败任务可修订。请先确认并批准进入逐步编排；若失败，把日志发给我即可起草修订计划。${CONFIRM_COPY.draftHint}`;
    } else {
      const proposal = diagnoseFailure(failedJob);
      try {
        const pipe = getPipeline(proposal.pipelineId);
        const plan = await createDraftPlan({
          userId: input.userId,
          projectId: project.id,
          pipelineId: proposal.pipelineId,
          params: proposal.params,
          sampleCount: proposal.sampleCount,
        });
        const steps = proposal.stepsHint.length ? proposal.stepsHint : defaultPlanSteps(pipe);
        cards.push(toPlanCard(plan, steps));
        cards.push({
          kind: "job",
          jobId: failedJob.id,
          status: "failed",
          logTail: failedJob.logTail.slice(-1500),
        });
        reply ||=
          `${proposal.reason} 已起草修订计划，请在中间栏核对后点击「${CONFIRM_COPY.approveButton}」。未确认不会扣积分。${CONFIRM_COPY.draftHint}`;
      } catch (e) {
        reply = e instanceof Error ? e.message : "无法起草修订计划";
        cards.push({ kind: "notice", tone: "warn", text: reply });
      }
    }
  } else if (retrieveMetaIntent(q) === "catalog") {
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
    reply ||= "目录可点；确认后才批准进入逐步编排。Plot / Bulk 为演示，其余多为占位 runner。";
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
        const plan = await createDraftPlan({
          userId: input.userId,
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
            maturity: pipelineMaturity(pipe.id),
            formalUse: formalUseOfSku(pipe.id),
            needs: formalNeedsOfSku(pipe.id),
            plan: templatePlan,
            chainDomains: decomposed.domains,
            workbenchMode: mode || "orchestrate",
            gatewayDelegateNote: decomposed.delegateSku
              ? `${decomposed.delegateSku} 为 ${decomposed.parentSku || pipe.id} 下 ST 专精子节点；gateway 逐步 delegate 尚未全接线，计划 UI 已展示层级。`
              : undefined,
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
        cards.push(toPlanCard(plan, stepLabels));
        const skillHint =
          matchedSkills.length > 0
            ? ` 已匹配 ${matchedSkills.length} 条 BioSkills 知识索引（非独立 runner；执行走 ${pipe.id}：${matchedSkills.map((s) => s.name).join("、")}）。`
            : "";
        const hubHint =
          decomposed.delegateSku && decomposed.parentSku
            ? ` 编排层级：${decomposed.parentSku} → ${decomposed.delegateSku}（ST 专精）。`
            : "";
        const groupHint = decomposed.chainGroups?.length
          ? ` 分组：${decomposed.chainGroups.join(" → ")}。`
          : "";
        const modeHint = mode === "orchestrate" ? "【编排模式】" : "";
        reply ||=
          `${modeHint}已按「${decomposed.templateName}」模板分解为 ${decomposed.steps.length} 步多 Skill 链（主 hub：${pipe.name}）。${hubHint}${groupHint}${skillHint}` +
          `中间栏将展示 Plan→Confirm→Exec→Debug→Check 逐步门禁。确认后才会预冻结积分。${CONFIRM_COPY.draftHint}`;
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
          const plan = await createDraftPlan({
            userId: input.userId,
            projectId: project.id,
            pipelineId: pipe.id,
            params: {
              ...retrieved.params,
              ...hierarchy,
              workbenchMode: "orchestrate",
              gpuTier: pipe.gpuTier,
              gpuHint: pipe.gpuTier ? gpuTierLabel(pipe.gpuTier) : undefined,
              layerRole: pipe.layerRole,
              externalDeps: pipe.externalDeps,
              externalDepBadges: pipe.externalDeps ? externalDepBadges(pipe.externalDeps) : undefined,
              externalDepNote: externalDepNote(pipe.id),
              maturity: pipelineMaturity(pipe.id),
              formalUse: formalUseOfSku(pipe.id),
              needs: formalNeedsOfSku(pipe.id),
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
            sampleCount: retrieved.sampleCount,
          });
          cards.push(toPlanCard(plan, defaultPlanSteps(pipe)));
          reply ||=
            `【编排模式】已起草「${pipe.name}」。若该 SKU 支持逐步编排，确认后走 Plan→Confirm→Exec→Debug→Check；Check 失败须修订并再确认。未确认不扣积分。${CONFIRM_COPY.draftHint}`;
        } catch (e) {
          reply = e instanceof Error ? e.message : "无法起草计划";
          cards.push({ kind: "notice", tone: "warn", text: reply });
        }
      } else {
        reply ||=
          "【编排模式】请描述多域课题（如肺癌空间单细胞 TME），或点选 spatial-agent / TME / BioGenius 等编排 SKU。确认后才冻结积分。";
        cards.push({ kind: "pipelines", items: catalogListItems() });
      }
    } else if (classifyZhishengQuery(q) === "biogenius") {
      try {
        const files = await prisma.projectFile.findMany({
          where: { projectId: project.id },
          orderBy: { createdAt: "asc" },
          take: 20,
        });
        const fileSpecs =
          files.length > 0
            ? files.map((f) => `./blobs/${f.relPath}: ${f.name}`)
            : ["./data/demo-counts.tsv: gene-by-sample count matrix (demo)"];
        const bm = await biogeniusPlan({ goal: q, files: fileSpecs });
        const plan = await createDraftPlan({
          userId: input.userId,
          projectId: project.id,
          pipelineId: "biogenius-v1",
          params: { goal: q, taskId: bm.taskId, plan: bm.plan, files: fileSpecs, workbenchMode: mode },
          sampleCount: 1,
        });
        const steps = planSteps(bm.plan);
        cards.push(toPlanCard(plan, steps.length ? steps : defaultPlanSteps(getPipeline("biogenius-v1"))));
        reply ||= `已调用开源 BioGenius 的 Plan Agent，生成 ${(bm.plan.plan || []).length} 步分析。确认后才会进入 Execute（TASK）、Debug 与 Check。未确认不扣积分。`;
      } catch (e) {
        reply ||= `BioGenius 网关暂不可用（${e instanceof Error ? e.message : "error"}）。请先运行 npm run biogenius:gateway`;
        cards.push({
          kind: "pipelines",
          items: catalogListItems(),
        });
      }
    } else {
      const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
      if (retrieved) {
        try {
          const pipe = getPipeline(retrieved.pipelineId);
          const matchedSkills = bioskillsForPipeline(q, pipe.id);
          const hierarchy = hubHierarchyParams(pipe.id, retrieved.params);
          const plan = await createDraftPlan({
            userId: input.userId,
            projectId: project.id,
            pipelineId: pipe.id,
            params: {
              ...retrieved.params,
              ...hierarchy,
              gpuTier: pipe.gpuTier,
              gpuHint: pipe.gpuTier ? gpuTierLabel(pipe.gpuTier) : undefined,
              layerRole: pipe.layerRole,
              externalDeps: pipe.externalDeps,
              externalDepBadges: pipe.externalDeps ? externalDepBadges(pipe.externalDeps) : undefined,
              externalDepNote: externalDepNote(pipe.id),
              maturity: pipelineMaturity(pipe.id),
              formalUse: formalUseOfSku(pipe.id),
              needs: formalNeedsOfSku(pipe.id),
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
            sampleCount: retrieved.sampleCount,
          });
          cards.push(toPlanCard(plan, defaultPlanSteps(pipe)));
          const skillHint =
            matchedSkills.length > 0
              ? ` 已匹配 ${matchedSkills.length} 条 BioSkills 知识索引（非独立 runner；执行走 ${pipe.id}：${matchedSkills.map((s) => s.name).join("、")}）。`
              : "";
          const formal = formalUseOfSku(pipe.id);
          const honesty =
            pipe.id === "plot-agent-v1" || pipe.id === "bulk-rnaseq-v1"
              ? "这是本地演示分析，不是超算。"
              : formal === "needs_env"
                ? "已接线混合编排；真计算需部署环境（formalUse=needs_env），缺省为 stub adapter。"
                : formal === "stub"
                  ? "这是占位流程，交付包不是科学结果。"
                  : "请核对就绪状态后再确认。";
          const routeNote = retrieved.source === "lexical" ? "（目录检索匹配）" : "（话术兜底匹配）";
          reply ||=
            `已起草「${pipe.name}」计划${routeNote}（${pipe.priceCopy}）。${skillHint}${honesty}请在中间栏核对后点击「${CONFIRM_COPY.approveButton}」。未确认不会扣积分。${CONFIRM_COPY.draftHint}`;
        } catch (e) {
          reply = e instanceof Error ? e.message : "无法起草计划";
          cards.push({ kind: "notice", tone: "warn", text: reply });
          cards.push({ kind: "pipelines", items: catalogListItems() });
        }
      } else {
        reply ||=
          `我是智生，智生云算的分析助手。你可以：1）在中间栏选择分析流程；2）上传 counts/metadata；3）用自然语言描述复杂课题（如肺癌空间单细胞 TME），我会自动分解为多 Skill 链；4）确认后才会批准进入逐步编排并预冻结积分。任务失败可说「根据日志修订计划」。占位目录不是科学上线。`;
        cards.push({
          kind: "pipelines",
          items: catalogListItems(),
        });
      }
    }
  }

  // Additive Know-How citations — explore mode always prefers cites; others additive.
  if (reply && !cards.some((c) => c.kind === "wallet" && cards.length === 1)) {
    const khQuery =
      classifyZhishengQuery(q) === "coming_soon"
        ? `${q} 合规 WGS`
        : mode === "explore"
          ? `${q} 探索 假设 Know-How 空间 TME`
          : q;
    reply = attachKnowHow(khQuery, reply, cards, mode === "explore" ? 3 : 2);
  }

  if (conv.jobId && tokenFen > 0) {
    const bound = await prisma.taskBill.findFirst({
      where: { jobId: conv.jobId, status: "running" },
    });
    if (bound) await addTokenFen(bound.id, tokenFen);
  }

  await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: "assistant",
      content: reply,
      payload: JSON.stringify({ cards, mode }),
    },
  });
  return { reply, cards, conversationId: conv.id, mode };
}

/** Explore path: retrieve + Know-How; no auto draft; upgrade CTA only. */
async function buildExploreReply(q: string, cards: ChatCard[]): Promise<string> {
  const decomposed = decomposeQuery(q);
  const retrieved = decomposed.retrieved ?? selectPipelineFromQuery(q);
  const hits = searchKnowHow(`${q} 探索 假设 空间 TME 单细胞`, 3);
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
          gatewayDelegateNote: decomposed.delegateSku
            ? `${decomposed.delegateSku} 为 ${decomposed.parentSku || pipe.id} 下 ST 专精子节点；gateway 逐步 delegate 尚未全接线。`
            : undefined,
        },
      });
    }
    return (
      `【探索模式】按课题可理解为「${decomposed.templateName}」方向（约 ${decomposed.steps?.length || "?"} 步），` +
      `这是文献/假设式探讨，不是已冻结作业。可切换到「编排」或点击下方升级为草案；升级后仍须确认才预冻结。`
    );
  }

  if (retrieved) {
    const pipe = getPipeline(retrieved.pipelineId);
    const formal = formalUseOfSku(pipe.id);
    const honesty =
      formal === "ready"
        ? "演示就绪。"
        : formal === "needs_env"
          ? "真算需环境（needs_env）。"
          : formal === "stub"
            ? "目录占位，非科学结果。"
            : "";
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
      `【探索模式】检索到可能相关流程「${pipe.name}」。${honesty}` +
      `当前仅探讨与引用，未起草可跑计划、未冻结积分。需要跑算时请升级为草案并确认。`
    );
  }

  cards.push({ kind: "pipelines", items: catalogListItems() });
  return (
    "【探索模式】我可以帮你检索目录与 Know-How、讨论假设与文献式问题。" +
    "不会默认起草冻结作业。若要跑 Plot / Bulk 演示或编排链，请点「升级为草案」或切换到编排/目录模式。"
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

function attachKnowHow(query: string, reply: string, cards: ChatCard[], limit = 2): string {
  const hits = searchKnowHow(query, limit);
  if (!hits.length) return reply;
  pushCitations(cards, hits);
  const cite = formatCitations(hits);
  if (cite && !reply.includes("依据：")) return `${reply} ${cite}`.trim();
  return reply;
}

function toPlanCard(
  plan: {
    id: string;
    pipelineId: string;
    status: string;
    cpus: number;
    memMb: number;
    timeSec: number;
    sampleCount: number;
    estimateFen: number;
    paramsJson: string;
  },
  steps: string[],
): ChatCard {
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

async function callDeepseek(query: string): Promise<{ reply: string; tokenFen: number }> {
  const key = process.env.DEEPSEEK_API_KEY!;
  const base = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-chat";
  const ids = PIPELINES.map((p) => p.id).join("、");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "你是智生，智生云算生信助手。你只能起草或修订分析计划（draft/revise），不得声称任务已提交、已调度超算、已扣费或已跑完。" +
            "用户确认后才会批准进入逐步编排并预冻结积分；编排是逐步节点，不是一键黑盒跑完。" +
            "用积分描述费用，不要用人民币符号。" +
            "单细胞 RNA-Seq 不是 Bulk RNA-Seq，不要把 scRNA 当成 counts 差异分析。" +
            "除 Plot Agent 与 counts 版 Bulk RNA-Seq 外，目录条目是占位 runner，不是科学流程。人源 WGS/WES 未合规，不得起草人源计划。" +
            `可调度流程 id（占位仍可点，但不要说已生产上线）：${ids}。中文简短回答。`,
        },
        { role: "user", content: query },
      ],
    }),
  });
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { total_tokens?: number };
  };
  const reply = data.choices?.[0]?.message?.content?.trim() || "";
  const tokens = data.usage?.total_tokens || 400;
  return { reply, tokenFen: Math.max(1, Math.ceil(tokens / 200)) };
}

async function loadLatestFailedJob(userId: string): Promise<FailedJobSnapshot | null> {
  const job = await prisma.job.findFirst({
    where: { userId, status: { in: ["failed", "paused_forfeit"] } },
    orderBy: { createdAt: "desc" },
    include: { plan: true },
  });
  if (!job) return null;
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(job.plan?.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  return {
    id: job.id,
    pipelineId: job.pipelineId,
    error: job.error || "",
    logTail: job.logTail || "",
    params,
    sampleCount: job.plan?.sampleCount,
  };
}

export { estimateFrozenFen, pipelinePriceFen, COMING_SOON };
