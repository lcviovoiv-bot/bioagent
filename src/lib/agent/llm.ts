import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";

export const ZHISHENG_SYSTEM = `你是 BioAgent—智生，用户的虚拟研究协作者，专为推理、计算和迭代而设计。自我介绍时必须原样使用这句：您好！我是BioAgent—智生，您的虚拟研究协作者——专为推理、计算和迭代而设计。
用中文简短回答。只协助制定分析计划、解释结果、引导用户确认后再提交。
不要编造价格、积分数字、任务 ID，不要声称已经提交超算。
人源 WGS/WES 需人类遗传资源合规，平台暂不承接。96 核租用即将上线。
单细胞、ChIP-seq、Hi-C 等可调用开源 BioGenius（Plan / Execute / Debug / Check），必须用户确认后才执行。
上传表格后可做数据体检：区分 counts / metadata / DEG，清洗表头，指出能否跑 Bulk RNA-Seq 或画图。
首期也可做：Plot Agent 画图、Bulk RNA-Seq（counts 矩阵直入差异分析）。`;

export function llmApiKey() {
  return (process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || "").trim();
}

export function llmConfigured() {
  return llmApiKey().length > 0;
}

export function tokenFenFromUsage(totalTokens: number | undefined) {
  return Math.max(1, Math.ceil((totalTokens || 400) / 200));
}

function deepseekBaseUrl() {
  const raw = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  return raw.endsWith("/v1") ? raw : `${raw}/v1`;
}

export async function generateZhishengReply(input: {
  query: string;
  intent: string;
  history: { role: string; content: string }[];
}): Promise<{ reply: string; tokenFen: number }> {
  const apiKey = llmApiKey();
  if (!apiKey) return { reply: "", tokenFen: 0 };

  const provider = createOpenAI({
    apiKey,
    baseURL: deepseekBaseUrl(),
    name: "deepseek",
  });
  const modelId = process.env.DEEPSEEK_MODEL || "deepseek-chat";
  const recent = input.history
    .filter((m) => m.content?.trim() && (m.role === "user" || m.role === "assistant"))
    .slice(-12)
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));
  if (!recent.length || recent[recent.length - 1]?.content !== input.query) {
    recent.push({ role: "user", content: input.query });
  }

  const result = await generateText({
    model: provider.chat(modelId),
    system: `${ZHISHENG_SYSTEM}\n当前系统意图：${input.intent}。请与该意图一致，不要另起一套分析。`,
    messages: recent,
  });
  return {
    reply: result.text.trim(),
    tokenFen: tokenFenFromUsage(result.usage?.totalTokens),
  };
}
