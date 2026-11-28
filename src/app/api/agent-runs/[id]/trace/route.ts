import { NextResponse } from "next/server";
import { runReadWhere } from "@/lib/agent/runtime/run-access";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Hard cap so one pathological run cannot stream a 200 MB JSON at the browser. */
const MAX_EVENTS = 5_000;

/**
 * Read-only trace snapshot for the 「导出轨迹」 action (P1).
 *
 * The SSE route next door is a live tail with a resume cursor; exporting needs
 * one finite document instead. Same authorization as every other run route
 * (`requireLinkedUser` + ownership filter), same leak-free error code, and the
 * payload mirrors the export contract: `{ runId, engine, startedAt, events[] }`.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id } = await ctx.params;

  const run = await prisma.agentRun.findFirst({
    where: { id, ...runReadWhere(userId) },
    select: { id: true, status: true, startedAt: true, endedAt: true, manifestJson: true },
  });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });

  const events = await prisma.agentRunEvent.findMany({
    where: { runId: id },
    orderBy: { seq: "asc" },
    take: MAX_EVENTS,
  });

  return NextResponse.json({
    runId: run.id,
    status: run.status,
    ...engineOf(run.manifestJson),
    startedAt: run.startedAt ? run.startedAt.toISOString() : null,
    endedAt: run.endedAt ? run.endedAt.toISOString() : null,
    events: events.map((event) => ({
      seq: event.seq,
      type: event.type,
      payload: parsePayload(event.payloadJson),
      createdAt: event.createdAt.toISOString(),
    })),
  });
}

/** `manifestJson.engine{name,version}`, or null — a broken manifest is not a 500. */
function engineOf(manifestJson: string | null): { engine: { name: string; version: string } | null } {
  if (!manifestJson) return { engine: null };
  try {
    const parsed = JSON.parse(manifestJson) as { engine?: { name?: unknown; version?: unknown } };
    const name = typeof parsed?.engine?.name === "string" ? parsed.engine.name.trim() : "";
    const version = typeof parsed?.engine?.version === "string" ? parsed.engine.version.trim() : "";
    return { engine: name && version ? { name, version } : null };
  } catch {
    return { engine: null };
  }
}

function parsePayload(payloadJson: string): unknown {
  try {
    return JSON.parse(payloadJson);
  } catch {
    return payloadJson;
  }
}
