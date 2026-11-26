import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `GET /api/agent-runs/[id]/swarm/[swarmId]/report`
 *
 * The finished report, as text, plus the published file id and the coverage line.
 * Ownership is filtered in the query, so another user's swarm is a 404 rather
 * than a 403 — the id space is not enumerable, same rule as the sibling GET.
 *
 * **Not generated yet is 409 `report_pending`, not an empty body.** A client that
 * polls this endpoint must be able to tell "synthesis has not run" from "the
 * report exists and is empty"; the latter would be a bug, and an empty 200 would
 * render a blank results pane that looks like a successful run.
 *
 * `reportText` comes from `consumedJson` because S4 may not add a schema column
 * and the report is only written once, after the run is terminal. `summaryFileId`
 * remains the canonical pointer to the downloadable artifact; `null` means the
 * text is available but publication failed (the pump records that separately).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; swarmId: string }> }) {
  const { id, swarmId } = await ctx.params;
  if (!ID.test(id) || !ID.test(swarmId)) return fail({ error: "invalid_id" }, 400);

  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  try {
    assertSameOrigin(req);
    const swarm = await prisma.swarmRun.findFirst({
      where: { id: swarmId, parentRunId: id, userId },
      select: { summaryFileId: true, consumedJson: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);

    let consumed: Record<string, unknown> = {};
    try {
      consumed = JSON.parse(swarm.consumedJson || "{}") as Record<string, unknown>;
    } catch {
      consumed = {};
    }
    const reportText = typeof consumed.reportText === "string" ? consumed.reportText : "";
    if (!reportText) return fail({ error: "report_pending" }, 409);

    return NextResponse.json(
      {
        reportText,
        summaryFileId: swarm.summaryFileId,
        coverage: typeof consumed.coverage === "string" ? consumed.coverage : "",
      },
      { headers },
    );
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
