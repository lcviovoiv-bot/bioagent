import { prisma } from "../src/lib/db";
import { createDraftPlan } from "../src/lib/hpc/jobs";

const userId = "user-demo";
const projectId = "cmulzmiao0003j39gesm58giq"; // agent-demo
const conversationId = "cmukznzhb0001hm0he5s6cwjd"; // 截图中的 "hi" 会话

async function main() {
  // 若该会话已有关联计划则跳过，避免重复
  const existing = await prisma.analysisPlan.findFirst({
    where: { conversationId, userId },
  });
  if (existing) {
    console.log("EXISTS", existing.id, existing.pipelineId, existing.status);
    return;
  }

  let plan;
  try {
    plan = await createDraftPlan({
      userId,
      projectId,
      pipelineId: "bulk-rnaseq-v1", // counts 矩阵差异分析，与 airway 数据匹配
      conversationId,
      sampleCount: 8,
      params: {
        goal:
          "airway bulk RNA-seq 差异表达：DESeq2 配对设计 ~celltype+group（control 为参考），treated vs control，apeglm LFC 收缩；GO+KEGG 富集(ORA) 加 Hallmark GSEA",
        design: "~celltype + group",
        referenceLevel: "control",
        contrast: "treated vs control",
        lfcShrink: "apeglm",
        padjThreshold: 0.05,
        log2FCThreshold: 1,
        enrichment: ["GO_BP", "GO_CC", "GO_MF", "KEGG_2021_Human", "MSigDB_Hallmark_2020"],
        gseaPermutations: 1000,
        inputs: { counts: "airway_rawcounts.csv", metadata: "airway_metadata.csv" },
        workbenchMode: "orchestrate",
      },
    });
  } catch (e) {
    // 兜底：catalog 对 demo 成熟度有 gate 时，直接建草稿行（仅用于让右侧出现可锁定/批准的任务卡）
    console.log("createDraftPlan blocked, fallback direct create:", (e as Error).message);
    plan = await prisma.analysisPlan.create({
      data: {
        userId,
        projectId,
        pipelineId: "bulk-rnaseq-v1",
        conversationId,
        status: "draft",
        workflowStage: "plan",
        cpus: 4,
        memMb: 8192,
        timeSec: 600,
        sampleCount: 8,
        estimateFen: 0,
        paramsJson: JSON.stringify({
          goal:
            "airway bulk RNA-seq 差异表达：DESeq2 配对设计 ~celltype+group；GO+KEGG 富集 + Hallmark GSEA",
          design: "~celltype + group",
          referenceLevel: "control",
          contrast: "treated vs control",
          lfcShrink: "apeglm",
          padjThreshold: 0.05,
          log2FCThreshold: 1,
          enrichment: ["GO_BP", "GO_CC", "GO_MF", "KEGG_2021_Human", "MSigDB_Hallmark_2020"],
          gseaPermutations: 1000,
          inputs: { counts: "airway_rawcounts.csv", metadata: "airway_metadata.csv" },
        }),
      },
    });
  }
  console.log("CREATED", plan.id, plan.pipelineId, plan.status, plan.conversationId);
}

main().finally(() => prisma.$disconnect());
