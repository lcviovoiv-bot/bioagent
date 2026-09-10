import { prisma } from "@/lib/db";
import { DEMO_USER_ID } from "@/lib/format";
import type { AgentResult, ChatCard } from "@/lib/agent/engine";
import { compareReply, shouldShowPackSpecCards } from "@/lib/agent/engine";
import { executeAgentTool, loadSystemPrompt, OPENAI_TOOLS } from "@/lib/agent/openai-tools";
import { formatKnowledgeForPrompt } from "@/lib/knowledge";

type DSMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  tool_call_id?: string;
};

function deepseekConfig() {
  const key = process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || "";
  const base = (process.env.DEEPSEEK_BASE_URL || process.env.OPENAI_BASE_URL || "https://api.deepseek.com").replace(
    /\/$/,
    "",
  );
  const model = process.env.DEEPSEEK_MODEL || process.env.OPENAI_MODEL || "deepseek-chat";
  return { key, base, model };
}

export function hasDeepseek() {
  return Boolean(process.env.DEEPSEEK_API_KEY || (process.env.OPENAI_API_KEY && process.env.AGENT_PROVIDER === "deepseek"));
}

export async function runDeepseekAgent(input: {
  query: string;
  conversationId?: string;
  userId?: string;
}): Promise<AgentResult> {
  const userId = input.userId ?? DEMO_USER_ID;
  const { key, base, model } = deepseekConfig();
  if (!key) throw new Error("missing deepseek key");

  let conv = input.conversationId
    ? await prisma.conversation.findFirst({ where: { id: input.conversationId, userId } })
    : null;
  if (!conv) conv = await prisma.conversation.create({ data: { userId, context: "{}" } });

  const history = await prisma.message.findMany({
    where: { conversationId: conv.id },
    orderBy: { createdAt: "asc" },
    take: 16,
  });

  const kb = formatKnowledgeForPrompt(input.query);
  const system = `${loadSystemPrompt()}

## 知识库摘录（已按当前问题检索）
${kb}`;

  const messages: DSMessage[] = [
    { role: "system", content: system },
    ...history.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    })),
    { role: "user", content: input.query.trim() },
  ];

  const cards: ChatCard[] = [];
  let reply = "";

  for (let i = 0; i < 8; i++) {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        tools: OPENAI_TOOLS,
        tool_choice: "auto",
        temperature: 0.3,
      }),
    });
    const data = (await res.json()) as {
      error?: { message?: string };
      choices?: {
        message?: DSMessage;
        finish_reason?: string;
      }[];
    };
    if (!res.ok) {
      throw new Error(data.error?.message || `DeepSeek HTTP ${res.status}`);
    }
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new Error("DeepSeek 无返回");

    if (msg.tool_calls?.length) {
      messages.push({
        role: "assistant",
        content: msg.content || "",
        tool_calls: msg.tool_calls,
      });
      for (const call of msg.tool_calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          args = {};
        }
        const out = await executeAgentTool(call.function.name, args, userId);
        cards.push(...out.cards);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(out.json).slice(0, 8000),
        });
      }
      continue;
    }

    reply = (msg.content || "").trim();
    break;
  }

  const hasIntakeCard = cards.some((c) => c.kind === "intake");
  if (hasIntakeCard && (/已打开.*委托|委托卡片|提交并报价|预约须知与仪器详情/.test(reply) || !reply)) {
    reply = "";
  } else if (!reply) {
    reply = cards.length ? "已为你准备好结果，请查看卡片。" : "我这边暂时没有生成文字回复，请再问一次。";
  }

  const filledCompare = cards.filter(
    (c) =>
      c.kind === "compare" &&
      c.compare.groups.some((g) => g.options.length || (g.packGroups?.length || 0) > 0),
  );
  const merged: ChatCard[] = filledCompare.length
    ? [...filledCompare, ...cards.filter((c) => c.kind !== "compare" && c.kind !== "products")]
    : cards.filter((c) => c.kind !== "compare" || c.compare.groups.some((g) => g.options.length));

  // DeepSeek often writes a 4L brand markdown table because full compare JSON was truncated;
  // when 规格价格卡 apply, force the deterministic pack-card reply so UI + copy stay aligned.
  const packCompare = merged.find((c) => c.kind === "compare" && shouldShowPackSpecCards(c.compare));
  if (packCompare && packCompare.kind === "compare") {
    reply = compareReply(packCompare.compare).reply;
  }

  await prisma.message.create({
    data: { conversationId: conv.id, role: "user", content: input.query.trim() },
  });
  await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: "assistant",
      content: reply,
      payload: JSON.stringify(merged),
    },
  });

  return { reply, cards: merged, conversationId: conv.id, context: {} };
}
