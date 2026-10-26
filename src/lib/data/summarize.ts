import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { AgentModelHttpError } from "@/lib/agent/model-http";
import type { DataIssue, FileProfile } from "@/lib/data/profile";
import { factsFromDataReport, guard, type Fact } from "@/lib/agent/grounding";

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

const SYSTEM_PROMPT = `你是智生，智生云算数据质控助手。用中文简短说明上传数据体检结果。
只基于给定 JSON 事实作答；不要编造样本数或统计结果。
硬性要求：回复中出现的每一个数字都必须能在给定 JSON 里找到，或是它们的算术组合（和/差/比/百分比）。
不要引用你记忆中任何公开数据集的规模（例如某个数据集"通常有多少基因"）——用户文件的实际行列数以 JSON 为准，二者不一致时以 JSON 为准。
若文件是 DEG 却被当成 counts，要明确提醒：DEG 用于画图，counts+metadata 才用于 Bulk RNA-Seq。
给出下一步：补文件 / 换流程 / 可以确认提交。`;

export type DataSummary = {
  reply: string;
  tokenFen: number;
  /** False when the model was rejected and the deterministic text was used. */
  grounded: boolean;
  /** Populated when a reply was rejected for ungrounded numbers. */
  violations?: string[];
};

export async function summarizeDataReport(input: {
  headline: string;
  profiles: FileProfile[];
  crossIssues: DataIssue[];
  readyFor: string[];
}, signal?: AbortSignal): Promise<DataSummary> {
  if (signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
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

  if (!llmConfigured()) return { reply: fallback, tokenFen: 0, grounded: true };

  // The allowance is built from what the deterministic profiler counted — the
  // only numbers this reply is allowed to contain.
  const allowedFacts: Fact[] = factsFromDataReport({
    profiles: input.profiles,
    crossIssues: input.crossIssues,
    readyFor: input.readyFor,
  });

  // Completed attempts remain billable even if the grounding repair fails.
  let tokens = 0;
  const violations: string[] = [];
  try {
    const provider = createOpenAI({
      apiKey: llmApiKey(),
      baseURL: deepseekBaseUrl(),
      name: "deepseek",
    });
    const model = provider.chat(process.env.DEEPSEEK_MODEL || "deepseek-chat");

    let repairHint: string | undefined;

    // One repair attempt, then fall back. Two chances for the model to comply,
    // and a deterministic answer if it will not.
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await generateText({
        model,
        maxRetries: 0,
        abortSignal: signal,
        system: SYSTEM_PROMPT,
        messages: [
          { role: "user", content: JSON.stringify(facts) },
          ...(repairHint ? [{ role: "user" as const, content: repairHint }] : []),
        ],
      });
      tokens += result.usage?.totalTokens || 0;

      const text = result.text.trim();
      if (!text) return { reply: fallback, tokenFen: tokenFenFromUsage(tokens), grounded: true };

      const verdict = guard(text, allowedFacts, { query: facts.headline });
      if (verdict.ok) return { reply: text, tokenFen: tokenFenFromUsage(tokens), grounded: true };

      violations.push(verdict.reason);
      console.warn(`[grounding] rejected 数据体检 summary (attempt ${attempt + 1}): ${verdict.reason}`);
      repairHint =
        `上一版回复被系统拒绝：${verdict.reason}` +
        `请重写，只使用上面 JSON 中出现的数字（或其算术组合），不要引用任何记忆中的数据集规模。`;
    }

    return { reply: fallback, tokenFen: tokenFenFromUsage(tokens), grounded: false, violations };
  } catch {
    if (signal?.aborted) throw new AgentModelHttpError("agent_model_request_aborted");
    return {
      reply: fallback,
      // A failed request provides no additional usage; retain only usage from
      // completed attempts, without applying the estimate to an unknown send.
      tokenFen: tokens > 0 ? tokenFenFromUsage(tokens) : 0,
      grounded: violations.length === 0,
      ...(violations.length ? { violations } : {}),
    };
  }
}
