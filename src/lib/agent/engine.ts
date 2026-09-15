import { prisma } from "@/lib/db";
import { addTokenFen } from "@/lib/billing/wallet";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { COMING_SOON, PIPELINES, getPipeline, pipelinePriceFen, type PipelineId } from "@/lib/pipelines/catalog";
import { creditsFromFen, estimateFrozenFen } from "@/lib/money";
import { decideZhisheng } from "@/lib/agent/decide";
import type { FailedJobSnapshot } from "@/lib/agent/revise";
import type { KnowHowHit } from "@/lib/agent/knowhow";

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
  | { kind: "pipelines"; items: { id: string; name: string; description: string; comingSoon?: boolean }[] }
  | { kind: "wallet"; availableFen: number; frozenFen: number }
  | { kind: "job"; jobId: string; status: string; logTail: string }
  | { kind: "citations"; docs: { id: string; title: string; snippet: string }[] }
  | { kind: "notice"; tone: "warn" | "info"; text: string };

export async function runZhisheng(input: {
  query: string;
  userId: string;
  conversationId?: string;
}): Promise<{ reply: string; cards: ChatCard[]; conversationId: string }> {
  const project = await ensureProject(input.userId);
  let conv = input.conversationId
    ? await prisma.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId } })
    : null;
  if (!conv) conv = await prisma.conversation.create({ data: { userId: input.userId, projectId: project.id } });

  await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: input.query } });

  const cards: ChatCard[] = [];
  const q = input.query.trim();
  let tokenFen = 8;
  const failedJob = await loadLatestFailedJob(input.userId);
  const decision = decideZhisheng(q, { failedJob });

  let reply = "";
  if (process.env.DEEPSEEK_API_KEY && decision.action !== "refuse") {
    try {
      const llm = await callDeepseek(q, groundingFor(decision));
      reply = llm.reply;
      tokenFen = llm.tokenFen;
    } catch {
      reply = "";
    }
  }

  reply ||= decision.reply;
  if ((decision.action === "draft" || decision.action === "revise") && !/未确认/.test(reply)) {
    reply = `${reply} 未确认不会扣费，也不会提交超算/本地任务。`;
  }
  if (/已提交超算|已经扣费|已调度超算/.test(reply)) {
    reply = decision.reply;
  }

  if (decision.action === "wallet") {
    const w = await prisma.userWallet.findUnique({ where: { userId: input.userId } });
    cards.push({ kind: "wallet", availableFen: w?.availableFen ?? 0, frozenFen: w?.frozenFen ?? 0 });
    reply =
      reply ||
      `当前可用 ${creditsFromFen(w?.availableFen ?? 0)} 积分，冻结 ${creditsFromFen(w?.frozenFen ?? 0)} 积分。1 积分 = ¥1。`;
  } else if (decision.action === "list_pipelines") {
    cards.push(pipelineCatalogCard());
  } else if (decision.action === "refuse") {
    cards.push({ kind: "notice", tone: "warn", text: decision.reply });
    cards.push(pipelineCatalogCard());
    pushCitations(cards, decision.citations);
  } else if (decision.action === "revise") {
    const pipeId = decision.proposal.pipelineId as PipelineId;
    const plan = await createDraftPlan({
      userId: input.userId,
      projectId: project.id,
      pipelineId: pipeId,
      params: decision.proposal.params,
      sampleCount: decision.proposal.sampleCount,
    });
    const steps = getPipeline(pipeId).steps;
    cards.push(toPlanCard(plan, decision.proposal.stepsHint.length ? decision.proposal.stepsHint : steps));
    pushCitations(cards, decision.citations);
    if (failedJob) {
      cards.push({ kind: "job", jobId: failedJob.id, status: "failed", logTail: failedJob.logTail.slice(-1500) });
    }
  } else if (decision.action === "draft") {
    const plan = await createDraftPlan({
      userId: input.userId,
      projectId: project.id,
      pipelineId: decision.pipelineId,
      params: decision.params,
      sampleCount: decision.sampleCount,
    });
    cards.push(toPlanCard(plan, decision.steps));
    pushCitations(cards, decision.citations);
  } else {
    cards.push(pipelineCatalogCard());
    pushCitations(cards, decision.citations);
  }

  const running = await prisma.taskBill.findFirst({
    where: { userId: input.userId, status: "running" },
    orderBy: { createdAt: "desc" },
  });
  if (running && tokenFen > 0) await addTokenFen(running.id, tokenFen);

  await prisma.message.create({
    data: { conversationId: conv.id, role: "assistant", content: reply, payload: JSON.stringify({ cards }) },
  });
  return { reply, cards, conversationId: conv.id };
}

function pipelineCatalogCard(): ChatCard {
  return {
    kind: "pipelines",
    items: [
      ...PIPELINES.map((p) => ({ id: p.id, name: p.name, description: p.description })),
      ...COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
    ],
  };
}

function pushCitations(cards: ChatCard[], hits?: KnowHowHit[]) {
  if (!hits?.length) return;
  cards.push({
    kind: "citations",
    docs: hits.map((h) => ({ id: h.id, title: h.title, snippet: h.snippet })),
  });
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

function groundingFor(decision: ReturnType<typeof decideZhisheng>): string {
  const cites =
    "citations" in decision && decision.citations?.length
      ? decision.citations.map((c) => `《${c.title}》 ${c.snippet}`).join("\n")
      : "";
  return `决策=${decision.action}\n${cites}\n规则：只协助制定分析计划；未确认不得声称已提交或已扣费。人源 WGS/单细胞/96核不开放。`;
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

async function callDeepseek(query: string, grounding: string): Promise<{ reply: string; tokenFen: number }> {
  const key = process.env.DEEPSEEK_API_KEY!;
  const base = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const model = process.env.DEEPSEEK_MODEL || "deepseek-chat";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "你是智生，智生云算生信助手。只协助制定分析计划、解释结果、引导用户确认后提交。不要编造价格，不要声称已提交超算。人源 WGS 需说明合规未开放。中文简短回答。\n" +
            grounding,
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

export { estimateFrozenFen, pipelinePriceFen };
