import { prisma } from "@/lib/db";
import { addTokenFen } from "@/lib/billing/wallet";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import {
  COMING_SOON,
  HUMAN_WGS_MESSAGE,
  PIPELINES,
  catalogListItems,
  defaultPlanSteps,
  getPipeline,
  isHumanGeneticBlocked,
  pipelinePriceFen,
} from "@/lib/pipelines/catalog";
import { matchPipelineIntent } from "@/lib/pipelines/intents";
import { creditsFromFen, estimateFrozenFen } from "@/lib/money";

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
        requiresTianhe?: string;
        complianceBlocked?: boolean;
      };
    }
  | {
      kind: "pipelines";
      items: {
        id: string;
        name: string;
        description: string;
        comingSoon?: boolean;
        requiresTianhe?: string;
        priceCopy?: string;
        phase?: string;
      }[];
    }
  | { kind: "wallet"; availableFen: number; frozenFen: number }
  | { kind: "job"; jobId: string; status: string; logTail: string };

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
    reply ||= `当前可用 ${creditsFromFen(w?.availableFen ?? 0)} 积分，冻结 ${creditsFromFen(w?.frozenFen ?? 0)} 积分。1 积分 = ¥1。`;
  } else if (/流程|pipeline|能做什么|服务|价目|目录/.test(q)) {
    cards.push({ kind: "pipelines", items: catalogListItems({ includeComingSoon: true }) });
    reply ||=
      "当前可提交 Plot Agent、Bulk RNA-Seq 以及路线图分析（单细胞、富集、ChIP、空间转录组等）。人源 WGS/WES 可见但默认合规拦截。天河依赖流程以占位交付，确认后才会预冻结积分。";
  } else {
    const intent = matchPipelineIntent(q);
    if (intent) {
      const pipe = getPipeline(intent.pipelineId);
      const plan = await createDraftPlan({
        userId: input.userId,
        projectId: project.id,
        pipelineId: pipe.id,
        params: intent.params,
        sampleCount: intent.sampleCount,
      });
      const blocked = isHumanGeneticBlocked(pipe.id, intent.params);
      cards.push(toPlanCard(plan, defaultPlanSteps(pipe), { complianceBlocked: blocked }));
      if (blocked) {
        reply = `${pipe.name} 计划已起草，但${HUMAN_WGS_MESSAGE}`;
      } else {
        reply ||= `已起草「${pipe.name}」计划（${pipe.priceCopy}，${pipe.requiresTianhe === "tianhe" ? "天河占位" : pipe.requiresTianhe === "hybrid" ? "混合" : "本地"}）。请在中间栏核对后点击「确认并提交」。未确认不会扣费。`;
      }
    } else {
      reply ||=
        "我是智生，智生云算的分析助手。你可以：1）在中间栏选择分析流程；2）上传 counts/metadata；3）让我起草 RNA-Seq、单细胞或画图计划；4）确认后才会预冻结积分并调度计算。人源 WGS 暂不开放提交。";
      cards.push({
        kind: "pipelines",
        items: catalogListItems().filter((p) => p.phase === "P0" || p.id === "scrna-seq-v1" || p.id === "enrichment-v1"),
      });
    }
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
  extra?: { complianceBlocked?: boolean },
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
      requiresTianhe: pipe?.requiresTianhe,
      complianceBlocked: extra?.complianceBlocked,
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
            "你是智生，智生云算生信助手。只协助制定分析计划、解释结果、引导用户确认后提交。不要编造价格，不要声称已提交超算。" +
            "单细胞 RNA-Seq 不是 Bulk RNA-Seq，不要把 scRNA 当成 counts 差异分析。" +
            "人源 WGS/WES 需说明人类遗传资源合规未开放、不可提交；非人源可走占位流程。" +
            `可调度流程 id：${ids}。中文简短回答。`,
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

export { estimateFrozenFen, pipelinePriceFen, COMING_SOON };
