import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { getOwnedRun, RUN_TERMINAL } from "@/lib/agent/runtime/store";
import {
  abortableDelay,
  BoundedFrameBuffer,
  buildEventFrame,
  parseResumeCursor,
  readEventTuning,
} from "@/lib/agent/runtime/event-stream";

export const dynamic = "force-dynamic";

/**
 * Stream a run's durable events as Server-Sent Events.
 *
 * Reconnect contract: the frame `id` equals the persistent `AgentRunEvent.seq`.
 * Clients resume by sending `Last-Event-ID` (preferred) or `?after=` with the
 * last id they acknowledged; only events with `seq > cursor` are emitted, so a
 * reconnect never replays an entire run.
 *
 * Lifecycle guarantees:
 * - auth + ownership are checked before any frame is produced, and ownership is
 *   re-checked before every page (a run deleted or transferred mid-stream stops
 *   leaking its old events);
 * - the connection is bounded in time (deadline), buffered bytes/events
 *   (BoundedFrameBuffer), and page size — a slow consumer applies backpressure
 *   instead of triggering unbounded enqueue/query/busy-loop;
 * - the resume cursor only advances after a frame is accepted into the buffer,
 *   and the client resumes from its own Last-Event-ID, so a disconnect never
 *   marks an undelivered event as acknowledged;
 * - every abort/timeout/terminal/permission path clears timers, listeners, and
 *   wakes the buffered producer/consumer.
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

  const tuning = readEventTuning();
  const encoder = new TextEncoder();
  const buffer = new BoundedFrameBuffer(tuning.bufferMaxEvents, tuning.bufferMaxBytes, tuning.frameMaxBytes);
  const abortController = new AbortController();
  const signal = abortController.signal;

  const onAbort = () => {
    abortController.abort();
    buffer.abort();
  };
  req.signal.addEventListener("abort", onAbort, { once: true });

  // The connection lifetime is bounded by a deadline, but the producer can be
  // blocked inside `buffer.push` (a full buffer) or `abortableDelay` while the
  // client is not reading. A timer aborts the signal at the deadline so those
  // blocked awaits are actively woken instead of waiting for the next loop
  // entry to notice `Date.now() >= deadline`.
  const deadline = Date.now() + tuning.connectionMaxMs;
  const deadlineTimer = setTimeout(() => abortController.abort(), tuning.connectionMaxMs);
  const clearDeadlineTimer = () => clearTimeout(deadlineTimer);

  const producer = async () => {
    let lastHeartbeat = Date.now();
    try {
      if (!(await buffer.push("retry: 2000\n\n", signal))) return;

      while (!signal.aborted && Date.now() < deadline) {
        // Re-check ownership before every page so a run deleted or transferred
        // after the connection opened never leaks its old events to anyone.
        const owned = await getOwnedRun(userId, id);
        if (!owned) break;

        const events = await prisma.agentRunEvent.findMany({
          where: { runId: id, seq: { gt: cursor } },
          orderBy: { seq: "asc" },
          take: tuning.pageSize,
        });

        for (const event of events) {
          if (signal.aborted) break;
          const accepted = await buffer.push(
            buildEventFrame(event.seq, event.type, event.payloadJson),
            signal,
          );
          if (!accepted) break;
          // Advance only after the frame was accepted into the bounded buffer.
          // The client's Last-Event-ID remains the source of truth on reconnect.
          // An oversized frame returns `false` and is never advanced past, so a
          // reconnect re-encounters it from the same cursor rather than silently
          // dropping a durable event.
          cursor = event.seq;
        }
        if (signal.aborted) break;

        // Terminal runs drain fully (including the >page boundary): only close
        // once a page came back short, proving there are no more events.
        if (events.length < tuning.pageSize && RUN_TERMINAL.has(owned.status)) break;

        if (Date.now() - lastHeartbeat > tuning.heartbeatMs) {
          // Comment frame: keeps the connection alive without advancing cursor.
          const kept = await buffer.push(`: keepalive ${cursor}\n\n`, signal);
          if (!kept) break;
          lastHeartbeat = Date.now();
        }

        await abortableDelay(tuning.pollMs, signal);
      }
    } catch {
      // A transient DB failure must not forge a terminal `done`. Closing the
      // stream cleanly lets the client resume from Last-Event-ID / after.
    } finally {
      clearDeadlineTimer();
      buffer.close();
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start() {
      // Kick off the producer without blocking `pull`. Backpressure comes from
      // the bounded buffer, not from start()'s returned promise.
      void producer();
    },
    async pull(controller) {
      const frame = await buffer.take();
      if (frame === null) {
        try {
          controller.close();
        } catch {
          // Already cancelled by the client.
        }
        return;
      }
      controller.enqueue(encoder.encode(frame));
    },
    cancel() {
      abortController.abort();
      buffer.abort();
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
