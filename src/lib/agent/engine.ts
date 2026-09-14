import { prisma } from "@/lib/db";
import { addTokenFen } from "@/lib/billing/wallet";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { classifyZhishengQuery } from "@/lib/agent/classify";
import { generateZhishengReply, llmConfigured } from "@/lib/agent/llm";
import { biogeniusPlan, planSteps } from "@/lib/biogenius/client";
import { datasetFileSpecs } from "@/lib/datasets";
import { projectDataReport, profileTableFile } from "@/lib/data/profile";
import { summarizeDataReport } from "@/lib/data/summarize";
import { COMING_SOON, PIPELINES, pipelinePriceFen } from "@/lib/pipelines/catalog";
import { creditsFromFen, estimateFrozenFen } from "@/lib/money";
import { readFile } from "fs/promises";
import { join } from "path";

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
}): Promise<{ reply: string; cards: ChatCard[]; conversationId: string }> {
  const project = await ensureProject(input.userId);
  let conv = input.conversationId
    ? await prisma.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId } })
    : null;
  if (!conv) conv = await prisma.conversation.create({ data: { userId: input.userId, projectId: project.id } });

  await prisma.message.create({ data: { conversationId: conv.id, role: "user", content: input.query } });

  const cards: ChatCard[] = [];
  const q = input.query.trim();
  const intent = classifyZhishengQuery(q);
  let reply = "";
  let tokenFen = 0;

  if (llmConfigured()) {
    try {
      const history = await prisma.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "asc" },
        take: 20,
      });
      const llm = await generateZhishengReply({
        query: q,
        intent,
        history: history.map((m) => ({ role: m.role, content: m.content })),
      });
      reply = llm.reply;
      tokenFen = llm.tokenFen;
    } catch {
      reply = "";
      tokenFen = 0;
    }
  }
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
  } else if (intent === "biogenius") {
    try {
      const files = await prisma.projectFile.findMany({
        where: { projectId: project.id },
        orderBy: { createdAt: "asc" },
        take: 20,
      });
      const registered = await datasetFileSpecs(input.userId, project.id);
      const webSpecs = files.map((f) => `./blobs/${f.relPath}: ${f.name}`);
      const fileSpecs =
        registered.length || webSpecs.length
          ? [...registered, ...webSpecs]
          : ["./data/demo-counts.tsv: gene-by-sample count matrix (demo)"];
      const bm = await biogeniusPlan({ goal: q, files: fileSpecs });
      const plan = await createDraftPlan({
        userId: input.userId,
        projectId: project.id,
        pipelineId: "biogenius-v1",
        params: { goal: q, taskId: bm.taskId, plan: bm.plan, files: fileSpecs },
        sampleCount: 1,
      });
      const steps = planSteps(bm.plan);
      cards.push(toPlanCard(plan, steps.length ? steps : ["Plan Agent 已生成步骤", "确认后 Execute / Debug / Check"]));
      reply ||= `已调用 BioGenius Plan Agent，生成 ${(bm.plan.plan || []).length} 步分析（已纳入 ${registered.length} 条登记数据 URI）。确认后才会 Execute / Debug / Check。未确认不扣费。`;
    } catch (e) {
      reply ||= `BioGenius 网关暂不可用（${e instanceof Error ? e.message : "error"}）。请先运行 npm run biogenius:gateway`;
      cards.push({
        kind: "pipelines",
        items: PIPELINES.map((p) => ({ id: p.id, name: p.name, description: p.description })),
      });
    }
  } else if (intent === "data_qa") {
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
  } else if (intent === "coming_soon") {
    cards.push({
      kind: "pipelines",
      items: COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
    });
    reply ||=
      "96 核交互沙箱即将上线。人源 WGS/WES 需人类遗传资源合规，BioGenius 暂不承接人源重测序。可用开源 BioGenius 规划非人源组学流程，或走 Bulk RNA-Seq counts 直入。";
  } else if (intent === "catalog") {
    cards.push({
      kind: "pipelines",
      items: [
        ...PIPELINES.map((p) => ({ id: p.id, name: p.name, description: p.description })),
        ...COMING_SOON.map((p) => ({ id: p.id, name: p.name, description: p.price, comingSoon: true })),
      ],
    });
    reply ||=
      "首期开放 Plot Agent、Bulk RNA-Seq（counts 直入），以及开源 BioGenius（Plan / Execute / Debug / Check）规划单细胞 / ChIP-seq / Hi-C。人源 WGS/WES 与 96 核租用仍未开放。";
  } else {
    reply ||=
      "我是智生，BioGenius 智生云算的分析助手。你可以：1）上传数据；2）让我起草 Plot / Bulk RNA-Seq / BioGenius 多智能体计划；3）确认后才会预冻结积分并调度计算。";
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

export { estimateFrozenFen, pipelinePriceFen };
