import { runLocalAgent, type AgentResult } from "@/lib/agent/engine";
import { hasDeepseek, runDeepseekAgent } from "@/lib/agent/deepseek";
import { DEMO_USER_ID } from "@/lib/format";
import { resolveIntakeByQuery } from "@/lib/intake/schema";
import { extractCas } from "@/lib/catalog-search";
import { wantsReagentCompare } from "@/lib/compare";

/** Prefer local agent for single-reagent catalog → 规格价格卡 (DeepSeek tool JSON truncates packGroups). */
function preferLocalPackSpecPath(q: string) {
  if (
    /委托|订单|购物车|开票|转人工|地址|发票|售后|支付|转账|怎么|如何|为什么|是什么|预约须知|仪器详情|COA|SDS/i.test(
      q,
    )
  ) {
    return false;
  }
  if (wantsReagentCompare(q) || extractCas(q)) return true;
  // Short bare product names: 乙腈 / 乙腈 HPLC / 甲醇 AR
  if (/^[\u4e00-\u9fffA-Za-z0-9\s\-·.%/]{1,28}$/.test(q.trim()) && !/[?？]/.test(q)) return true;
  return false;
}

export async function runChat(input: {
  query: string;
  conversationId?: string;
  userId?: string;
}): Promise<AgentResult> {
  const provider = (process.env.AGENT_PROVIDER || "local").toLowerCase();
  const userId = input.userId ?? DEMO_USER_ID;
  const q = input.query.trim();

  // Prefer deterministic local intake wizard for configured tests (SEM / ICP-OES/MS etc.)
  const intake = resolveIntakeByQuery(q);
  const intakeIntent =
    Boolean(intake) &&
    (/填写.*委托|开始.*委托|委托填写|委托要求/i.test(q) ||
      (intake?.aliases || []).some((a) => a.toLowerCase() === q.toLowerCase()) ||
      /^(SEM|扫描电镜|扫描电子显微镜|材料\s*SEM|TS-SEM|ICP|ICP-OES|ICP-MS|ICP-OES\/MS|TS-ICP-OES-MS|拉曼|拉曼光谱|Raman|TS-RAMAN)$/i.test(
        q,
      ));
  if (intakeIntent) {
    return runLocalAgent({ ...input, userId });
  }
  // Cart add / settle / compare: keep local so 检测与试剂加购可靠落库
  if (
    /加入购物车|加购|报价加入购物车|把报价加入购物车|最优组合加入购物车|把最优组合加入|结算购物车|购物车比价|^购物车$/.test(
      q,
    )
  ) {
    return runLocalAgent({ ...input, userId });
  }
  // Knowledge buttons from intake cards: keep local RAG for stable Chinese excerpts
  if (/预约须知|仪器详情/.test(q) && /SEM|扫描电镜|电镜|ICP|OES|质谱|等离子体|拉曼|Raman/i.test(q)) {
    return runLocalAgent({ ...input, userId });
  }
  // Single-reagent search / 比价 → local pack-spec cards (SEM/ops DeepSeek path unchanged elsewhere)
  if (preferLocalPackSpecPath(q)) {
    return runLocalAgent({ ...input, userId });
  }

  if ((provider === "deepseek" || provider === "openai") && hasDeepseek()) {
    try {
      return await runDeepseekAgent({ ...input, userId });
    } catch (e) {
      const fallback = await runLocalAgent({ ...input, userId });
      fallback.reply = `${fallback.reply}\n\n（大模型暂时不可用：${e instanceof Error ? e.message : "error"}，已改用本地规则回复）`;
      return fallback;
    }
  }

  if (provider === "dify" && process.env.DIFY_API_KEY) {
    return proxyDify(input.query, input.conversationId, userId);
  }
  if (provider === "fastgpt" && process.env.FASTGPT_API_KEY) {
    return proxyFastgpt(input.query, input.conversationId, userId);
  }

  try {
    return await runLocalAgent(input);
  } catch (e) {
    return {
      reply: e instanceof Error ? e.message : "处理失败，请换一种说法或转人工。",
      cards: [],
      conversationId: input.conversationId || "",
      context: {},
    };
  }
}

async function proxyDify(query: string, conversationId: string | undefined, user: string): Promise<AgentResult> {
  const base = (process.env.DIFY_BASE_URL || "https://api.dify.ai/v1").replace(/\/$/, "");
  const res = await fetch(`${base}/chat-messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.DIFY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      inputs: {},
      query,
      response_mode: "blocking",
      user,
      conversation_id: conversationId || "",
    }),
  });
  const data = (await res.json()) as {
    answer?: string;
    conversation_id?: string;
    message?: string;
  };
  if (!res.ok) {
    return runLocalAgent({ query, conversationId, userId: user });
  }
  return {
    reply: data.answer || data.message || "（Dify 无文本返回）",
    cards: [],
    conversationId: data.conversation_id || conversationId || "",
    context: {},
  };
}

async function proxyFastgpt(query: string, conversationId: string | undefined, user: string): Promise<AgentResult> {
  const base = (process.env.FASTGPT_BASE_URL || "").replace(/\/$/, "");
  if (!base) return runLocalAgent({ query, conversationId, userId: user });
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.FASTGPT_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      chatId: conversationId,
      stream: false,
      detail: false,
      messages: [{ role: "user", content: query }],
      variables: { userId: user },
    }),
  });
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    chatId?: string;
  };
  if (!res.ok) return runLocalAgent({ query, conversationId, userId: user });
  return {
    reply: data.choices?.[0]?.message?.content || "（FastGPT 无文本返回）",
    cards: [],
    conversationId: data.chatId || conversationId || "",
    context: {},
  };
}
