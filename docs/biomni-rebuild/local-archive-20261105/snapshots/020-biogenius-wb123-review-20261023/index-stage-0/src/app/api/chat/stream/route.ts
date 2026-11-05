import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { runZhisheng } from "@/lib/agent/engine";
import { parseWorkbenchMode } from "@/lib/workbench/mode";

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
        send("stage", { phase: "accepted", label: "已接收请求" });

        const result = await runZhisheng({
          query,
          userId,
          conversationId: body.conversationId,
          mode,
          planId: body.planId,
          billingRequest: req,
          signal: req.signal,
          onProgress: (event) => send("stage", event),
        });

        send("reply", { reply: result.reply });
        send("cards", { cards: result.cards });
        send("stage", { phase: "done", label: "本轮回复已完成" });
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

