import { matchClosedOffering, CONFIRMATION_DISCLAIMER } from "@/lib/agent/policy";
import { searchKnowHow, formatCitations, type KnowHowHit } from "@/lib/agent/knowhow";
import {
  draftParamsFromHit,
  retrieveMetaIntent,
  selectOpenPipeline,
  type RetrievedPipeline,
} from "@/lib/agent/retrieve";
import { diagnoseFailure, isReviseIntent, type FailedJobSnapshot, type RevisionProposal } from "@/lib/agent/revise";
import { getPipeline, type PipelineId } from "@/lib/pipelines/catalog";

export type AgentDecision =
  | {
      action: "draft";
      pipelineId: PipelineId;
      params: Record<string, unknown>;
      sampleCount: number;
      steps: string[];
      citations: KnowHowHit[];
      retrieval: RetrievedPipeline;
      reply: string;
    }
  | {
      action: "revise";
      proposal: RevisionProposal;
      citations: KnowHowHit[];
      reply: string;
    }
  | { action: "refuse"; offeringId: string; reply: string; citations: KnowHowHit[] }
  | { action: "wallet"; reply: string }
  | { action: "list_pipelines"; reply: string }
  | { action: "help"; reply: string; citations: KnowHowHit[] };

export function decideZhisheng(
  query: string,
  ctx: { failedJob?: FailedJobSnapshot | null } = {},
): AgentDecision {
  const closed = matchClosedOffering(query);
  const citations = searchKnowHow(closed ? `${query} 合规 WGS` : query, 2);

  if (closed) {
    const extra = citations.length ? formatCitations(citations) : "";
    return {
      action: "refuse",
      offeringId: closed.offering.id,
      citations,
      reply: `${closed.offering.refusal}${extra ? ` ${extra}` : ""} 首期请使用 Plot Agent 或 Bulk RNA-Seq。`,
    };
  }

  if (isReviseIntent(query)) {
    if (!ctx.failedJob) {
      return {
        action: "help",
        citations,
        reply: `当前没有失败任务可修订。请先确认并提交一次分析；若失败，把日志发给我即可起草修订计划。${CONFIRMATION_DISCLAIMER}`,
      };
    }
    const proposal = diagnoseFailure(ctx.failedJob);
    if (proposal.pipelineId !== "bulk-rnaseq-v1" && proposal.pipelineId !== "plot-agent-v1") {
      return {
        action: "refuse",
        offeringId: proposal.pipelineId,
        citations,
        reply: "该失败任务所属流程未开放，无法自动修订提交。",
      };
    }
    return {
      action: "revise",
      proposal,
      citations,
      reply: `${proposal.reason} 已起草修订计划，请在中间栏核对后点击「确认并提交」。${CONFIRMATION_DISCLAIMER}`,
    };
  }

  const meta = retrieveMetaIntent(query);
  if (meta === "wallet") {
    return { action: "wallet", reply: "" };
  }
  if (meta === "catalog") {
    return {
      action: "list_pipelines",
      reply: "首期开放 Plot Agent 与 Bulk RNA-Seq。单细胞、WGS、96 核租用即将上线。",
    };
  }

  const hit = selectOpenPipeline(query);
  if (hit?.status === "coming_soon" && hit.comingSoon) {
    return {
      action: "refuse",
      offeringId: hit.id,
      citations,
      reply: `${hit.comingSoon.refusal} ${formatCitations(citations)}`.trim(),
    };
  }

  if (hit?.status === "open" && hit.pipeline) {
    const drafted = draftParamsFromHit(hit, query);
    const pipe = getPipeline(hit.id);
    const cite = formatCitations(citations);
    const templateNote = hit.template ? `（模板：${hit.template.label}）` : "";
    return {
      action: "draft",
      pipelineId: hit.pipeline.id,
      params: { ...drafted.params, retrievalScore: hit.score, templateId: hit.template?.id },
      sampleCount: drafted.sampleCount,
      steps: drafted.steps,
      citations,
      retrieval: hit,
      reply: `已根据目录检索起草「${pipe.name}」计划${templateNote}。${cite} 请确认后再提交超算/本地任务。${CONFIRMATION_DISCLAIMER}`,
    };
  }

  return {
    action: "help",
    citations,
    reply:
      "我是智生，智生云算的分析助手。你可以：1）上传 counts/metadata；2）让我起草 RNA-Seq 或画图计划；3）确认后才会预冻结积分并调度计算。任务失败时可以说「根据日志修订计划」。",
  };
}
