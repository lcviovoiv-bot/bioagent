import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { runZhisheng } from "@/lib/agent/engine";
import { parseWorkbenchMode } from "@/lib/workbench/mode";
import { classifyZhishengQuery } from "@/lib/agent/classify";
import { isPlanApproveUtterance, isPlanLockUtterance } from "@/lib/agent/plan-intent";
import { isReviseIntent } from "@/lib/agent/revise";

/**
 * SSE progress stream (BioMaster "thinking process" parity).
 *
 * BioMaster shows worker calls + status cards as the four-agent pipeline runs.
 * BioGenius previously returned a single synchronous `cards` payload, so the
 * user saw nothing until the whole turn finished. This endpoint emits the same
 * work as an ordered event stream so the chat can render the thinking process:
 *
 *   stage  → coarse phase transition (e.g. 解析意图 → 起草计划 → 完成)
 *   reply  → the final assistant text (may arrive before cards)
 *   cards  → the structured cards payload
 *   done   → terminal event with conversationId
 *   error  → failure of the turn
 *
 * The heavy lifting still happens in runZhisheng; this route only narrates it.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StageEvent = { phase: string; label: string; detail?: string };

/** Coarse phases inferred from the query, then the real work. */
function prefaceStages(query: string, mode?: string): StageEvent[] {
  const q = query.trim();
  const stages: StageEvent[] = [{ phase: "understand", label: "理解课题", detail: q.slice(0, 60) }];

  if (isPlanLockUtterance(q)) {
    stages.push({ phase: "lock", label: "锁定计划", detail: "不会预冻结，也不会提交天河" });
    return stages;
  }
  if (isPlanApproveUtterance(q)) {
    stages.push({ phase: "approve", label: "请到右侧任务卡批准", detail: "对话不会预冻结，也不会提交计算" });
    return stages;
  }

  if (/积分|钱包|余额/.test(q)) {
    stages.push({ phase: "wallet", label: "读取钱包余额" });
  } else if (/检查.*数据|数据.*(质控|体检|清洗) |体检|清洗数据/.test(q)) {
    stages.push({ phase: "data_qa", label: "数据体检" });
  } else if (isReviseIntent(q)) {
    stages.push({ phase: "revise", label: "阅读失败日志" });
    stages.push({ phase: "revise", label: "改写分析参数", detail: "智生将据日志重写计划参数" });
  } else if (classifyZhishengQuery(q) === "coming_soon") {
    stages.push({ phase: "compliance", label: "合规检查", detail: "人源 WGS/WES 默认不可提交" });
  } else if (mode === "catalog" || /流程|pipeline|能做什么|服务|价目|目录/.test(q)) {
    stages.push({ phase: "catalog", label: "检索分析目录" });
  } else {
    stages.push({ phase: "retrieve", label: "检索流程与知识" });
    stages.push({ phase: "plan", label: "起草分析计划", detail: "仍未预冻结积分" });
  }
  return stages;
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: { query?: string; conversationId?: string; mode?: string; planId?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new Response(JSON.stringify({ error: "invalid json" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (!body.query?.trim()) {
    return new Response(JSON.stringify({ error: "query required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const mode = parseWorkbenchMode(body.mode) ?? undefined;
  const query = body.query;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        // Narrate the coarse phases up front so the UI has something to show
        // while the (synchronous) engine works.
        const stages = prefaceStages(query, mode);
        for (const s of stages) send("stage", s);

        send("stage", { phase: "generate", label: "生成回复", detail: "整理结构化结果" });

        const result = await runZhisheng({
          query,
          userId,
          conversationId: body.conversationId,
          mode,
          planId: body.planId,
          billingRequest: req,
        });

        send("reply", { reply: result.reply });
        send("cards", { cards: result.cards });
        send("stage", { phase: "done", label: "完成" });
        send("done", { conversationId: result.conversationId, mode: result.mode });
      } catch (e) {
        send("error", { message: e instanceof Error ? e.message : "对话失败" });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
