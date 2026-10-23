import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { getOwnedRun, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import {
  abortableDelay,
  buildEventFrame,
  EVENT_HEARTBEAT_MS,
  EVENT_PAGE_SIZE,
  EVENT_POLL_MS,
  parseResumeCursor,
} from "@/lib/agent/runtime/event-stream";

export const dynamic = "force-dynamic";

/**
 * Stream a run's durable events as Server-Sent Events.
 *
 * Reconnect contract: the frame `id` equals the persistent `AgentRunEvent.seq`.
 * Clients resume by sending `Last-Event-ID` (preferred) or `?after=` with the
 * last id they acknowledged; only events with `seq > cursor` are emitted, so a
 * reconnect never replays an entire run.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;

  const { id } = await ctx.params;
  const run = await getOwnedRun(userId, id);
  if (!run) return Response.json({ error: "run_not_found" }, { status: 404 });

  const url = new URL(req.url);
  const cursorResolution = parseResumeCursor(req.headers.get("last-event-id"), url.searchParams.get("after"));
  if (!cursorResolution.ok) {
    return Response.json({ error: cursorResolution.error }, { status: 400 });
  }
  let cursor = cursorResolution.cursor;

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  req.signal.addEventListener("abort", abort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const signal = abortController.signal;
      let lastHeartbeat = Date.now();

      const send = (line: string) => {
        if (signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(line));
        } catch {
          // The client disconnected while we were writing.
        }
      };

      try {
        send("retry: 2000\n\n");

        while (!signal.aborted) {
          // Re-check ownership before every page so a run deleted or transferred
          // after the connection opened never leaks its old events to anyone.
          const owned = await getOwnedRun(userId, id);
          if (!owned) break;

          const events = await prisma.agentRunEvent.findMany({
            where: { runId: id, seq: { gt: cursor } },
            orderBy: { seq: "asc" },
            take: EVENT_PAGE_SIZE,
          });

          for (const event of events) {
            if (signal.aborted) break;
            cursor = event.seq;
            send(buildEventFrame(event.seq, event.type, event.payloadJson));
          }
          if (signal.aborted) break;

          // Terminal runs drain fully (including the >100 boundary): only close
          // once a page came back short, proving there are no more events.
          if (events.length < EVENT_PAGE_SIZE && RUN_TERMINAL.has(owned.status)) break;

          if (Date.now() - lastHeartbeat > EVENT_HEARTBEAT_MS) {
            // Comment frame: keeps the connection alive without advancing cursor.
            send(`: keepalive ${cursor}\n\n`);
            lastHeartbeat = Date.now();
          }

          await abortableDelay(EVENT_POLL_MS, signal);
        }
      } catch {
        // A transient DB failure must not forge a terminal `done`. Closing the
        // stream cleanly lets the client resume from Last-Event-ID / after.
      } finally {
        try {
          controller.close();
        } catch {
          // Already cancelled by the client.
        }
      }
    },
    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
