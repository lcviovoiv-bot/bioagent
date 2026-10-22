import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const run = await prisma.agentRun.findFirst({ where: { id, userId }, select: { id: true, status: true } });
  if (!run) return Response.json({ error: "run_not_found" }, { status: 404 });
  const url = new URL(req.url);
  const lastEventId = req.headers.get("last-event-id");
  const parsed = Number(lastEventId ?? url.searchParams.get("after") ?? 0);
  let cursor = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  const encoder = new TextEncoder();
  let clientCancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let stopped = false;
      const close = () => { if (!stopped) { stopped = true; try { controller.close(); } catch { /* client disconnected */ } } };
      const abort = () => close();
      req.signal.addEventListener("abort", abort, { once: true });
      const send = (line: string) => { if (!stopped) controller.enqueue(encoder.encode(line)); };
      send("retry: 2000\n\n");
      const started = Date.now();
      let lastHeartbeat = started;
      try {
        while (!stopped && !clientCancelled && Date.now() - started < 25_000) {
          const events = await prisma.agentRunEvent.findMany({ where: { runId: id, seq: { gt: cursor } }, orderBy: { seq: "asc" }, take: 100 });
          for (const event of events) {
            cursor = event.seq;
            send(`id: ${event.seq}\nevent: ${event.type}\ndata: ${event.payloadJson}\n\n`);
          }
          const current = await prisma.agentRun.findFirst({ where: { id, userId }, select: { status: true } });
          if (!current) break;
          if (RUN_TERMINAL.has(current.status) && events.length < 100) break;
          if (Date.now() - lastHeartbeat > 10_000) {
            send(`: keepalive ${cursor}\n\n`);
            lastHeartbeat = Date.now();
          }
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      } catch {
        // Reconnect with Last-Event-ID resumes from the last persisted sequence.
      } finally {
        req.signal.removeEventListener("abort", abort);
        close();
      }
    },
    cancel() { clientCancelled = true; },
  });
  return new Response(stream, { headers: {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  } });
}
