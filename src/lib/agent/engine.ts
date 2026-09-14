import { prisma } from "@/lib/db";
import { addTokenFen } from "@/lib/billing/wallet";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { classifyZhishengQuery } from "@/lib/agent/classify";
import { COMING_SOON, PIPELINES, pipelinePriceFen } from "@/lib/pipelines/catalog";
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
      };
    }
  | { kind: "pipelines"; items: { id: string; name: string; description: string; comingSoon?: boolean }[] }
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

  const intent = classifyZhishengQuery(q);
  if (intent === "wallet") {
    const w = await prisma.userWallet.findUnique({ where: { userId: input.userId } });
    cards.push({ kind: "wallet", availableFen: w?.availableFen ?? 0, frozenFen: w?.frozenFen ?? 0 });
    reply ||= `当前可用 ${creditsFromFen(w?.availableFen ?? 0)} 积分，冻结 ${creditsFromFen(w?.frozenFen ?? 0)} 积分。1 积分 = ¥1。`;
  } else if (intent === "plot") {
    const plan = await createDraftPlan({
      userId: input.userId,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
      params: { kind: /pca/i.test(q) ? "pca" : /柱|bar/i.test(q) ? "bar" : "volcano" },
      sampleCount: 1,
    });
    cards.push(toPlanCard(plan, ["读取表格", "禁网沙箱出图", "回传 SVG"]));
    reply ||= "已起草 Plot Agent 计划。请在中间栏核对后点击「确认并提交」。未确认不会扣费。";
  } else if (intent === "rnaseq") {
    const plan = await createDraftPlan({
      userId: input.userId,
      projectId: project.id,
      pipelineId: "bulk-rnaseq-v1",
      params: { species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" },
      sampleCount: 6,
    });
    cards.push(
      toPlanCard(plan, [
        "质控（演示跳过 FASTQ）",
        "比对（演示跳过，天河模板已预留）",
        "counts → 差异分析",
        "火山图与报告回传",
      ]),
    );
    reply ||=
      "已根据对话起草 Bulk RNA-Seq 计划（counts 矩阵直入 DESeq 风格分析）。人源 WGS 暂不开放。请确认计划后再提交超算/本地任务。";
  } else if (intent === "coming_soon") {
    cards.push({
      kind: "pipelines",
      items: COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
    });
    reply ||=
      "单细胞、人源 WGS/WES、96 核交互沙箱即将上线。人源重测序需人类遗传资源合规，BioMaster 暂不承接。首期请用 Plot Agent 或 Bulk RNA-Seq（counts 直入）。";
  } else if (intent === "catalog") {
    cards.push({
      kind: "pipelines",
      items: [
        ...PIPELINES.map((p) => ({ id: p.id, name: p.name, description: p.description })),
        ...COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
      ],
    });
    reply ||= "首期开放 Plot Agent 与 Bulk RNA-Seq。单细胞、WGS、96 核租用即将上线。";
  } else {
    reply ||=
      "我是智生，BioMaster 智生云算的分析助手。你可以：1）上传 counts/metadata；2）让我起草 RNA-Seq 或画图计划；3）确认后才会预冻结积分并调度计算。";
    cards.push({
      kind: "pipelines",
      items: [
        ...PIPELINES.map((p) => ({ id: p.id, name: p.name, description: p.description })),
        ...COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
      ],
    });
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
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content:
            "你是智生，BioMaster 智生云算生信助手。只协助制定分析计划、解释结果、引导用户确认后提交。不要编造价格，不要声称已提交超算。人源 WGS 与单细胞需说明即将上线/合规未开放。中文简短回答。",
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
