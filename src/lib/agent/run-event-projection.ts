import { prisma } from "@/lib/db";
import {
  runEventContent,
  runEventMessageId,
  runIdsInMessage,
  type ProjectedRunEvent,
} from "@/lib/agent/run-event-format";

/** Bounded per-run projection: a chat line is a summary, not the full ledger. */
const MAX_EVENTS_PER_RUN = 200;

/**
 * Read the durable events of the runs this thread started, shaped as chat lines.
 *
 * Ownership is enforced twice: runs must belong to this user *and* this
 * conversation, and only run ids referenced by a `run` card in the transcript
 * are considered. A run started from the task card has no chat anchor and keeps
 * its log in the research pane.
 */
export async function projectConversationRunEvents(input: {
  conversationId: string;
  userId: string;
  messages: Array<{ cards?: unknown[] }>;
}): Promise<Map<string, ProjectedRunEvent[]>> {
  const wanted = new Set<string>();
  for (const message of input.messages) {
    for (const runId of runIdsInMessage(message)) wanted.add(runId);
  }
  if (wanted.size === 0) return new Map();

  const runs = await prisma.agentRun.findMany({
    where: { id: { in: [...wanted] }, conversationId: input.conversationId, userId: input.userId },
    select: { id: true },
  });
  if (runs.length === 0) return new Map();

  const events = await prisma.agentRunEvent.findMany({
    where: { runId: { in: runs.map((run) => run.id) } },
    orderBy: [{ runId: "asc" }, { seq: "asc" }],
    take: MAX_EVENTS_PER_RUN * runs.length,
  });

  const byRun = new Map<string, ProjectedRunEvent[]>();
  const counts = new Map<string, number>();
  for (const event of events) {
    const count = counts.get(event.runId) ?? 0;
    if (count >= MAX_EVENTS_PER_RUN) continue;
    counts.set(event.runId, count + 1);
    let payload: unknown = {};
    try {
      payload = JSON.parse(event.payloadJson || "{}");
    } catch {
      payload = {};
    }
    const list = byRun.get(event.runId) ?? [];
    list.push({
      id: runEventMessageId(event.runId, event.seq),
      role: "run_event",
      content: runEventContent(event.seq, event.type, payload),
      createdAt: event.createdAt.toISOString(),
      cards: [],
      type: event.type,
    });
    byRun.set(event.runId, list);
  }
  return byRun;
}
