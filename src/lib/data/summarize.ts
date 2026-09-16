import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import type { DataIssue, FileProfile } from "@/lib/data/profile";

function llmApiKey() {
  return process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || "";
}

function llmConfigured() {
  return Boolean(llmApiKey());
}

function tokenFenFromUsage(tokens?: number) {
  return Math.max(1, Math.ceil((tokens || 400) / 200));
}

function deepseekBaseUrl() {
  const raw = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  return raw.endsWith("/v1") ? raw : `${raw}/v1`;
}

export async function summarizeDataReport(input: {
  headline: string;
  profiles: FileProfile[];
  crossIssues: DataIssue[];
  readyFor: string[];
}): Promise<{ reply: string; tokenFen: number }> {
  const facts = {
    headline: input.headline,
    readyFor: input.readyFor,
    files: input.profiles.map((p) => ({
      name: p.name,
      detectedKind: p.detectedKind,
      declaredKind: p.declaredKind,
      rows: p.rows,
      cols: p.cols,
      samples: p.samples?.slice(0, 12),
      groups: p.groups,
      issues: p.issues,
      suggestedPipeline: p.suggestedPipeline,
    })),
    crossIssues: input.crossIssues,
  };

  const fallback = [
    input.headline,
    ...input.profiles.map((p) => `· ${p.summary}`),
    ...input.crossIssues.map((i) => `· [${i.level}] ${i.message}`),
    input.readyFor.length
      ? `可继续：${input.readyFor.map((x) => (x === "bulk-rnaseq-v1" ? "Bulk RNA-Seq" : x === "plot-agent-v1" ? "画火山图" : x)).join("、")}`
      : "请按问题清单修正后再提交。",
  ].join("\n");

  if (!llmConfigured()) return { reply: fallback, tokenFen: 0 };

  try {
    const provider = createOpenAI({
      apiKey: llmApiKey(),
      baseURL: deepseekBaseUrl(),
      name: "deepseek",
    });
    const result = await generateText({
      model: provider.chat(process.env.DEEPSEEK_MODEL || "deepseek-chat"),
      system: `你是智生，BioGenius 数据质控助手。用中文简短说明上传数据体检结果。
只基于给定 JSON 事实，不要编造样本数或统计结果。
若文件是 DEG 却被当成 counts，要明确提醒：DEG 用于画图，counts+metadata 才用于 Bulk RNA-Seq。
给出下一步：补文件 / 换流程 / 可以确认提交。`,
      messages: [{ role: "user", content: JSON.stringify(facts) }],
    });
    return {
      reply: result.text.trim() || fallback,
      tokenFen: tokenFenFromUsage(result.usage?.totalTokens),
    };
  } catch {
    return { reply: fallback, tokenFen: 0 };
  }
}
